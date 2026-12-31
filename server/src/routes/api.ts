import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import {
  deleteBackupRecord,
  getBackupById,
  getStorageConfig,
  listBackups,
  listConsoles,
  saveStorageConfig,
  upsertConsole,
} from '../db.js';
import { GarlicHttpClient, pushElfPayload, type Ps5Client } from '../ps5/garlicClient.js';
import { MockPs5Client } from '../ps5/mockClient.js';
import { resolveMissingTitles } from '../ps5/titleLookup.js';
import type { BackupTargets, NasConfig, Ps5SaveEntry, StorageConfig } from '../ps5/types.js';
import { backupSavesFromConsole, getJob, listJobs } from '../storage/backupEngine.js';
import {
  createGoogleFolder,
  createOneDriveFolder,
  exchangeGoogleCode,
  exchangeOneDriveCode,
  getGoogleAuthUrl,
  getOneDriveAuthUrl,
  listGoogleFolders,
  listOneDriveFolders,
  uploadBackupToGoogleDrive,
  uploadBackupToOneDrive,
  scanGoogleDriveBackups,
  scanOneDriveBackups,
} from '../storage/cloudOAuth.js';
import { checkRcloneInstalled, syncAllBackupsToCloud, syncBackupToCloud } from '../storage/cloudSync.js';
import { createNasFolder, listNasFolders, scanNasBackups, testNasConnection } from '../storage/nasClient.js';
import { getAutoSyncStatus, restartAutoSyncWatcher, runAutoSyncOnce } from '../storage/autoSyncWatcher.js';
import { restoreBackupsToConsole, type RestoreRequestItem } from '../storage/restoreEngine.js';

function createClient(ip: string, port = 8089, isMock = false): Ps5Client {
  if (isMock || ip.trim().toLowerCase() === 'mock') {
    return new MockPs5Client('mock-ps5', port);
  }
  return new GarlicHttpClient(ip.trim(), port);
}

export async function registerApiRoutes(app: FastifyInstance): Promise<void> {
  // Health check
  app.get('/api/health', async () => {
    const rclone = await checkRcloneInstalled();
    return { ok: true, rclone };
  });

  // List saved consoles
  app.get('/api/consoles', async () => {
    return { consoles: listConsoles() };
  });

  // Scan PS5 by LAN IP (or mock)
  app.post<{
    Body: { ip: string; port?: number; elfPort?: number; name?: string; isMock?: boolean };
  }>('/api/ps5/scan', async (req, reply) => {
    const { ip, port = 8089, elfPort = 9021, name, isMock = false } = req.body ?? {};
    if (!ip && !isMock) {
      return reply.code(400).send({ error: 'PS5 IP address is required' });
    }

    const effectiveIp = isMock ? 'mock' : ip.trim();
    const client = createClient(effectiveIp, port, isMock);

    try {
      const scan = await client.scanAll();
      if (!scan.isMock) {
        await resolveMissingTitles(scan.saves);
      }
      upsertConsole(name ?? (scan.isMock ? 'PS5 Demo (Mock)' : `PS5 (${effectiveIp})`), effectiveIp, port, elfPort);
      return scan;
    } catch (err) {
      return reply.code(502).send({
        error: `Cannot connect to PS5 at ${effectiveIp}:${port}. Make sure garlic-savemgr.elf is running on the PS5.`,
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // Live mount a save on PS5 and return its file list + mount metadata
  app.post<{
    Body: { ip: string; port?: number; isMock?: boolean; idx: number };
  }>('/api/ps5/mount', async (req, reply) => {
    const { ip, port = 8089, isMock = false, idx } = req.body ?? {};
    const client = createClient(ip || 'mock', port, isMock);
    try {
      const mountInfo = await client.mountSave(idx);
      const files = await client.listMountedFiles();
      return { ok: true, idx, ...mountInfo, files };
    } catch (err) {
      return reply.code(502).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Stream user avatar from PS5 agent and cache locally in data/avatars/<uid>.png
  app.get<{
    Querystring: { ip: string; port?: string; isMock?: string; uid: string };
  }>('/api/ps5/user-avatar', async (req, reply) => {
    const { ip, port = '8089', isMock = 'false', uid } = req.query;
    if (!uid) return reply.code(404).send({ error: 'No avatar' });

    const avatarDir = path.resolve(process.cwd(), '..', 'data', 'avatars');
    const cachedAvatar = path.join(avatarDir, `${uid.replace(/[^a-zA-Z0-9_-]/g, '')}.png`);

    if (isMock !== 'true' && ip && ip !== 'mock') {
      try {
        const res = await fetch(`http://${ip.trim()}:${Number(port)}/api/user_avatar?uid=${encodeURIComponent(uid)}`, {
          signal: AbortSignal.timeout(3_000),
        });
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.byteLength > 0) {
            fs.mkdirSync(avatarDir, { recursive: true });
            fs.writeFileSync(cachedAvatar, buf);
            reply.type(res.headers.get('content-type') || 'image/png');
            return buf;
          }
        }
      } catch {
        // fallback to cached avatar below
      }
    }

    if (fs.existsSync(cachedAvatar)) {
      reply.type('image/png');
      return fs.readFileSync(cachedAvatar);
    }
    return reply.code(404).send({ error: 'No avatar' });
  });

  // Serve cached user avatar by accountId (works even offline from PS5 during Restore)
  app.get<{ Params: { accountId: string } }>('/api/avatars/:accountId', async (req, reply) => {
    const cleanId = req.params.accountId.replace(/[^a-zA-Z0-9_-]/g, '');
    const cachedAvatar = path.resolve(process.cwd(), '..', 'data', 'avatars', `${cleanId}.png`);
    if (fs.existsSync(cachedAvatar)) {
      reply.type('image/png');
      return fs.readFileSync(cachedAvatar);
    }
    return reply.code(404).send({ error: 'No cached avatar' });
  });

  // Stream icon0.png from currently mounted save on PS5
  app.get<{
    Querystring: { ip: string; port?: string; isMock?: string };
  }>('/api/ps5/icon', async (req, reply) => {
    const { ip, port = '8089', isMock = 'false' } = req.query;
    const client = createClient(ip || 'mock', Number(port), isMock === 'true');
    const buf = await client.getIcon();
    if (!buf || buf.byteLength === 0) {
      return reply.code(404).send({ error: 'No icon' });
    }
    reply.type('image/png');
    return buf;
  });

  // Unmount current save on PS5
  app.post<{
    Body: { ip: string; port?: number; isMock?: boolean };
  }>('/api/ps5/unmount', async (req, reply) => {
    const { ip, port = 8089, isMock = false } = req.body ?? {};
    const client = createClient(ip || 'mock', port, isMock);
    try {
      await client.unmountSave();
      return { ok: true };
    } catch (err) {
      return reply.code(502).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Download a single file from currently mounted save
  app.get<{
    Querystring: { ip: string; port?: string; isMock?: string; name: string };
  }>('/api/ps5/download-file', async (req, reply) => {
    const { ip, port = '8089', isMock = 'false', name } = req.query;
    const client = createClient(ip || 'mock', Number(port), isMock === 'true');
    try {
      const buf = await client.downloadFile(name);
      const base = path.basename(name);
      reply.header('Content-Disposition', `attachment; filename="${base}"`);
      reply.type('application/octet-stream');
      return buf;
    } catch (err) {
      return reply.code(502).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Upload/replace a single file inside currently mounted save (raw body)
  app.post<{
    Querystring: { ip: string; port?: string; isMock?: string; name: string };
    Body: Buffer;
  }>('/api/ps5/upload-file', async (req, reply) => {
    const { ip, port = '8089', isMock = 'false', name } = req.query;
    const client = createClient(ip || 'mock', Number(port), isMock === 'true');
    try {
      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body ?? ''));
      await client.uploadFile(name, buf);
      return { ok: true, name, size: buf.byteLength };
    } catch (err) {
      return reply.code(502).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Download decrypted zip of a single save directly
  app.get<{
    Querystring: { ip: string; port?: string; isMock?: string; idx: number; titleId?: string };
  }>('/api/ps5/download-zip', async (req, reply) => {
    const { ip, port = '8089', isMock = 'false', idx, titleId = 'save' } = req.query;
    const client = createClient(ip || 'mock', Number(port), isMock === 'true');
    try {
      const packaged = await client.downloadPackagedZip(Number(idx));
      if (packaged) {
        reply.header('Content-Disposition', `attachment; filename="${titleId}_decrypted.zip"`);
        reply.type('application/zip');
        return packaged;
      }
      return reply.code(404).send({ error: 'Packaged zip not available; use Backup to archive.' });
    } catch (err) {
      return reply.code(502).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Delete save slots on PS5 console
  app.post<{
    Body: { ip: string; port?: number; isMock?: boolean; idxs: number[] };
  }>('/api/ps5/delete', async (req, reply) => {
    const { ip, port = 8089, isMock = false, idxs } = req.body ?? {};
    if (!idxs || idxs.length === 0) {
      return reply.code(400).send({ error: 'No save indices provided' });
    }
    const client = createClient(ip || 'mock', port, isMock);
    try {
      // Delete in descending idx order so PS5 agent array indices don't shift mid-loop
      const sorted = [...idxs].sort((a, b) => b - a);
      for (const idx of sorted) {
        await client.deleteSave(idx);
      }
      return { ok: true, deleted: sorted.length };
    } catch (err) {
      return reply.code(502).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Download built ps5savecloud-agent.elf
  app.get('/api/agent/download', async (_req, reply) => {
    const agentPath = path.resolve(process.cwd(), '..', 'ps5-agent', 'dist', 'ps5savecloud-agent.elf');
    if (!fs.existsSync(agentPath)) {
      return reply.code(404).send({ error: 'ps5savecloud-agent.elf not built yet' });
    }
    reply.header('Content-Disposition', 'attachment; filename="ps5savecloud-agent.elf"');
    reply.type('application/octet-stream');
    return fs.readFileSync(agentPath);
  });

  // Push .elf payload to PS5 elfldr (:9021)
  app.post<{
    Body: { ip: string; elfPort?: number; elfBase64?: string; elfPath?: string };
  }>('/api/ps5/push-payload', async (req, reply) => {
    const { ip, elfPort = 9021, elfBase64, elfPath } = req.body ?? {};
    if (!ip) return reply.code(400).send({ error: 'IP is required' });

    const defaultAgent = path.resolve(process.cwd(), '..', 'ps5-agent', 'dist', 'ps5savecloud-agent.elf');
    let buf: Buffer;
    if (elfBase64) {
      buf = Buffer.from(elfBase64, 'base64');
    } else if (elfPath && fs.existsSync(elfPath)) {
      buf = fs.readFileSync(elfPath);
    } else if (fs.existsSync(defaultAgent)) {
      buf = fs.readFileSync(defaultAgent);
    } else {
      return reply.code(400).send({ error: 'ps5savecloud-agent.elf not found' });
    }

    try {
      await pushElfPayload(ip.trim(), elfPort, buf);
      return { ok: true, message: `Payload sent to ${ip}:${elfPort}` };
    } catch (err) {
      return reply.code(502).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Start backup job
  app.post<{
    Body: {
      ip: string;
      port?: number;
      isMock?: boolean;
      saves: Ps5SaveEntry[];
      skipUnchanged?: boolean;
      targets?: BackupTargets;
    };
  }>('/api/backups/run', async (req, reply) => {
    const { ip, port = 8089, isMock = false, saves, skipUnchanged = true, targets } = req.body ?? {};
    if (!saves || saves.length === 0) {
      return reply.code(400).send({ error: 'No saves selected for backup' });
    }
    const client = createClient(ip || 'mock', port, isMock);
    const job = await backupSavesFromConsole(client, ip || 'mock', saves, skipUnchanged, targets);
    return { job };
  });

  // List backups (optionally filtered by accountId)
  app.get<{ Querystring: { accountId?: string } }>('/api/backups', async (req) => {
    return { backups: listBackups(req.query.accountId) };
  });

  // Serve backup game icon
  app.get<{ Params: { id: string } }>('/api/backups/:id/icon', async (req, reply) => {
    const backup = getBackupById(req.params.id);
    if (!backup) return reply.code(404).send({ error: 'Not found' });
    const iconPath = path.join(backup.backupPath, 'icon0.png');
    if (!fs.existsSync(iconPath)) return reply.code(404).send({ error: 'No icon' });
    reply.type('image/png');
    return fs.readFileSync(iconPath);
  });

  // Download backup zip directly from browser
  app.get<{ Params: { id: string } }>('/api/backups/:id/download', async (req, reply) => {
    const backup = getBackupById(req.params.id);
    if (!backup) return reply.code(404).send({ error: 'Not found' });
    const zipPath = path.join(backup.backupPath, 'save_decrypted.zip');
    if (!fs.existsSync(zipPath)) return reply.code(404).send({ error: 'Archive missing' });
    reply.header('Content-Disposition', `attachment; filename="${backup.titleId}_${backup.saveDir}_decrypted.zip"`);
    reply.type('application/zip');
    return fs.readFileSync(zipPath);
  });

  // Delete a backup snapshot
  app.delete<{ Params: { id: string } }>('/api/backups/:id', async (req, reply) => {
    const backup = getBackupById(req.params.id);
    if (!backup) return reply.code(404).send({ error: 'Not found' });
    if (fs.existsSync(backup.backupPath)) {
      fs.rmSync(backup.backupPath, { recursive: true, force: true });
    }
    deleteBackupRecord(backup.id);
    return { ok: true };
  });

  // Trigger Cloud sync for a single backup or all backups
  app.post<{ Body: { backupId?: string } }>('/api/backups/cloud-sync', async (req, reply) => {
    try {
      if (req.body?.backupId) {
        const b = getBackupById(req.body.backupId);
        if (!b) return reply.code(404).send({ error: 'Backup not found' });
        const result = await syncBackupToCloud(b);
        return result;
      }
      const result = await syncAllBackupsToCloud();
      return result;
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Scan backup folders from a chosen source (local | nas | gdrive | onedrive)
  app.post<{ Body: { source: 'local' | 'nas' | 'gdrive' | 'onedrive' } }>(
    '/api/restore/scan-source',
    async (req, reply) => {
      const { source } = req.body ?? {};
      const cfg = getStorageConfig();
      try {
        if (source === 'nas') {
          const entries = await scanNasBackups(cfg.nas);
          return { source, entries };
        }
        if (source === 'gdrive') {
          const entries = await scanGoogleDriveBackups();
          return { source, entries };
        }
        if (source === 'onedrive') {
          const entries = await scanOneDriveBackups();
          return { source, entries };
        }
        const entries = listBackups().map((m) => ({ source: 'local' as const, manifest: m }));
        return { source: 'local', entries };
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
      }
    }
  );

  // Restore backups to target PS5 (with account mapping)
  app.post<{
    Body: {
      ip: string;
      port?: number;
      isMock?: boolean;
      items: RestoreRequestItem[];
    };
  }>('/api/restore/run', async (req, reply) => {
    const { ip, port = 8089, isMock = false, items } = req.body ?? {};
    if (!items || items.length === 0) {
      return reply.code(400).send({ error: 'No backups selected to restore' });
    }
    const client = createClient(ip || 'mock', port, isMock);
    const job = await restoreBackupsToConsole(client, items);
    return { job };
  });

  // Job progress endpoints
  app.get('/api/jobs', async () => ({ jobs: listJobs() }));
  app.get<{ Params: { id: string } }>('/api/jobs/:id', async (req, reply) => {
    const job = getJob(req.params.id);
    if (!job) return reply.code(404).send({ error: 'Job not found' });
    return { job };
  });

  // Storage & Cloud settings
  app.get('/api/settings/storage', async () => {
    const config = getStorageConfig();
    const rclone = await checkRcloneInstalled();
    return { config, rclone };
  });

  app.put<{ Body: StorageConfig }>('/api/settings/storage', async (req) => {
    saveStorageConfig(req.body);
    restartAutoSyncWatcher();
    return { ok: true, config: getStorageConfig() };
  });

  app.get('/api/autosync/status', async () => {
    return { status: getAutoSyncStatus() };
  });

  app.post('/api/autosync/trigger', async () => {
    const status = await runAutoSyncOnce();
    const job = status.activeJobId ? getJob(status.activeJobId) : null;
    return { status, job };
  });

  // ── NAS Endpoints (SMB / WebDAV) ──
  app.post<{ Body: NasConfig }>('/api/nas/test', async (req) => {
    return testNasConnection(req.body);
  });

  app.post<{ Body: { config: NasConfig; path?: string } }>('/api/nas/folders', async (req, reply) => {
    try {
      const folders = await listNasFolders(req.body.config, req.body.path ?? '');
      return { folders };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post<{ Body: { config: NasConfig; path: string } }>('/api/nas/mkdir', async (req, reply) => {
    try {
      await createNasFolder(req.body.config, req.body.path);
      return { ok: true };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // ── Cloud OAuth (Google Drive & OneDrive) ──
  const getOAuthRedirectUri = (req: { headers: Record<string, unknown> }, provider: 'google' | 'onedrive') => {
    const rawHost = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? 'localhost:3001');
    const normalizedHost = rawHost.replace(/^127\.0\.0\.1:/, 'localhost:').replace(/^localhost:5173$/, 'localhost:3001');
    const protoHeader = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim().toLowerCase();
    const proto = protoHeader === 'https' ? 'https' : 'http';
    return `${proto}://${normalizedHost}/api/oauth/${provider}/callback`;
  };

  app.get('/api/oauth/google/url', async (req, reply) => {
    try {
      const redirectUri = getOAuthRedirectUri(req, 'google');
      return { url: getGoogleAuthUrl(redirectUri), redirectUri };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get<{ Querystring: { code?: string; error?: string } }>('/api/oauth/google/callback', async (req, reply) => {
    reply.type('text/html');
    if (req.query.error || !req.query.code) {
      return `<html><body style="background:#08080e;color:#f87171;font-family:sans-serif;padding:40px;">
        <h2>Xác thực Google Drive thất bại</h2><p>${req.query.error ?? 'Missing code'}</p>
      </body></html>`;
    }
    try {
      await exchangeGoogleCode(req.query.code, getOAuthRedirectUri(req, 'google'));
      return `<html><body style="background:#08080e;color:#34d399;font-family:sans-serif;padding:40px;">
        <h2>Xác thực Google Drive thành công!</h2>
        <p>Bạn có thể đóng cửa sổ này và quay lại PS5SaveCloud.</p>
        <script>if(window.opener){window.opener.postMessage({type:'oauth-success',provider:'gdrive'},'*');setTimeout(()=>window.close(),1200);}</script>
      </body></html>`;
    } catch (err) {
      return `<html><body style="background:#08080e;color:#f87171;font-family:sans-serif;padding:40px;">
        <h2>Lỗi trao đổi token</h2><p>${err instanceof Error ? err.message : String(err)}</p>
      </body></html>`;
    }
  });

  app.get('/api/oauth/onedrive/url', async (req, reply) => {
    try {
      const redirectUri = getOAuthRedirectUri(req, 'onedrive');
      return { url: getOneDriveAuthUrl(redirectUri), redirectUri };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get<{ Querystring: { code?: string; error?: string } }>('/api/oauth/onedrive/callback', async (req, reply) => {
    reply.type('text/html');
    if (req.query.error || !req.query.code) {
      return `<html><body style="background:#08080e;color:#f87171;font-family:sans-serif;padding:40px;">
        <h2>Xác thực OneDrive thất bại</h2><p>${req.query.error ?? 'Missing code'}</p>
      </body></html>`;
    }
    try {
      await exchangeOneDriveCode(req.query.code, getOAuthRedirectUri(req, 'onedrive'));
      return `<html><body style="background:#08080e;color:#34d399;font-family:sans-serif;padding:40px;">
        <h2>Xác thực OneDrive thành công!</h2>
        <p>Bạn có thể đóng cửa sổ này và quay lại PS5SaveCloud.</p>
        <script>if(window.opener){window.opener.postMessage({type:'oauth-success',provider:'onedrive'},'*');setTimeout(()=>window.close(),1200);}</script>
      </body></html>`;
    } catch (err) {
      return `<html><body style="background:#08080e;color:#f87171;font-family:sans-serif;padding:40px;">
        <h2>Lỗi trao đổi token</h2><p>${err instanceof Error ? err.message : String(err)}</p>
      </body></html>`;
    }
  });

  app.get<{ Querystring: { provider: 'gdrive' | 'onedrive'; parentId?: string } }>(
    '/api/cloud/folders',
    async (req, reply) => {
      try {
        const parentId = req.query.parentId || 'root';
        const folders =
          req.query.provider === 'gdrive'
            ? await listGoogleFolders(parentId)
            : await listOneDriveFolders(parentId);
        return { folders };
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
      }
    }
  );

  app.post<{ Body: { provider: 'gdrive' | 'onedrive'; name: string; parentId?: string } }>(
    '/api/cloud/mkdir',
    async (req, reply) => {
      try {
        const parentId = req.body.parentId || 'root';
        const folder =
          req.body.provider === 'gdrive'
            ? await createGoogleFolder(req.body.name, parentId)
            : await createOneDriveFolder(req.body.name, parentId);
        return { folder };
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
      }
    }
  );

  // Trigger manual cloud upload for single backup using configured provider
  app.post<{ Body: { backupId: string } }>('/api/cloud/upload-one', async (req, reply) => {
    const b = getBackupById(req.body.backupId);
    if (!b) return reply.code(404).send({ error: 'Backup not found' });
    const cfg = getStorageConfig();
    try {
      if (cfg.cloudProvider === 'gdrive') {
        const remote = await uploadBackupToGoogleDrive(b);
        return { ok: true, remote };
      }
      if (cfg.cloudProvider === 'onedrive') {
        const remote = await uploadBackupToOneDrive(b);
        return { ok: true, remote };
      }
      return await syncBackupToCloud(b);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });
}
