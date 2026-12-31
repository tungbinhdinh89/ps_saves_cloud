import { execFile } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';
import type { BackupManifest, NasConfig } from '../ps5/types.js';
import { sanitizeSegment } from './cloudSync.js';

const execFileAsync = promisify(execFile);

export interface NasFolderItem {
  name: string;
  path: string;
}

function buildWebDavUrl(cfg: NasConfig, relPath = ''): string {
  const scheme = cfg.port === 5006 || cfg.port === 443 ? 'https' : 'http';
  const base = cfg.shareName.replace(/^\/+|\/+$/g, '');
  const cleanRel = relPath.replace(/^\/+|\/+$/g, '');
  const parts = [base, cleanRel].filter(Boolean).map((p) =>
    p.split('/').map(encodeURIComponent).join('/')
  );
  return `${scheme}://${cfg.host}:${cfg.port}/${parts.join('/')}`;
}

function webdavHeaders(cfg: NasConfig, extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  if (cfg.username) {
    const token = Buffer.from(`${cfg.username}:${cfg.password}`).toString('base64');
    headers.Authorization = `Basic ${token}`;
  }
  return headers;
}

async function checkTcpPort(host: string, port: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const sock = new net.Socket();
    sock.setTimeout(4_000);
    sock.connect(port, host, () => {
      sock.destroy();
      resolve();
    });
    sock.on('timeout', () => {
      sock.destroy();
      reject(new Error(`Timeout connecting to ${host}:${port}`));
    });
    sock.on('error', (err) => {
      sock.destroy();
      reject(err);
    });
  });
}

function getSmbUncRoot(cfg: NasConfig): string {
  const share = cfg.shareName.replace(/^[/\\]+|[/\\]+$/g, '');
  return `\\\\${cfg.host}\\${share}`;
}

async function ensureSmbMapped(cfg: NasConfig): Promise<string> {
  if (process.env.NAS_LOCAL_MOUNT && fs.existsSync(process.env.NAS_LOCAL_MOUNT)) {
    return process.env.NAS_LOCAL_MOUNT;
  }
  const unc = getSmbUncRoot(cfg);
  if (process.platform === 'win32') {
    const args = ['use', unc];
    if (cfg.password) args.push(cfg.password);
    if (cfg.username) args.push(`/user:${cfg.username}`);
    args.push('/persistent:no');
    try {
      await execFileAsync('net', args, { timeout: 8_000 });
    } catch {
      // If already connected with different credentials, delete and reconnect
      await execFileAsync('net', ['use', unc, '/delete', '/y'], { timeout: 5_000 }).catch(() => {});
      await execFileAsync('net', args, { timeout: 8_000 });
    }
  }
  return unc;
}

export async function testNasConnection(cfg: NasConfig): Promise<{ ok: boolean; message: string }> {
  if (!cfg.host.trim()) {
    return { ok: false, message: 'Vui lòng nhập IP / Host của NAS' };
  }

  try {
    if (cfg.protocol === 'smb' && process.env.NAS_LOCAL_MOUNT && fs.existsSync(process.env.NAS_LOCAL_MOUNT)) {
      fs.readdirSync(process.env.NAS_LOCAL_MOUNT);
      return { ok: true, message: `Kết nối NAS Share trực tiếp thành công (${process.env.NAS_LOCAL_MOUNT})` };
    }
    await checkTcpPort(cfg.host.trim(), cfg.port);

    if (cfg.protocol === 'webdav') {
      const url = buildWebDavUrl(cfg, '');
      const res = await fetch(url, {
        method: 'PROPFIND',
        headers: webdavHeaders(cfg, { Depth: '1' }),
        signal: AbortSignal.timeout(6_000),
      });
      if (res.status === 401 || res.status === 403) {
        return { ok: false, message: `Sai Username hoặc Password WebDAV (HTTP ${res.status})` };
      }
      if (!res.ok && res.status !== 207) {
        return { ok: false, message: `WebDAV trả về HTTP ${res.status} tại ${url}` };
      }
      return { ok: true, message: `Kết nối WebDAV thành công tới ${cfg.host}:${cfg.port}` };
    }

    // SMB
    const unc = await ensureSmbMapped(cfg);
    fs.readdirSync(unc);
    return { ok: true, message: `Kết nối SMB thành công tới ${unc}` };
  } catch (err) {
    let msg = err instanceof Error ? err.message : String(err);
    if (cfg.password) {
      msg = msg.split(cfg.password).join('***');
    }
    return {
      ok: false,
      message: msg,
    };
  }
}

export async function listNasFolders(cfg: NasConfig, relPath = ''): Promise<NasFolderItem[]> {
  if (cfg.protocol === 'webdav') {
    const url = buildWebDavUrl(cfg, relPath);
    const res = await fetch(url, {
      method: 'PROPFIND',
      headers: webdavHeaders(cfg, { Depth: '1' }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok && res.status !== 207) {
      throw new Error(`WebDAV PROPFIND failed: HTTP ${res.status}`);
    }
    const xml = await res.text();
    const responses = xml.split(/<(?:\w+:)?response\b/i).slice(1);
    const folders: NasFolderItem[] = [];
    const baseClean = `${cfg.shareName.replace(/^\/+|\/+$/g, '')}/${relPath.replace(/^\/+|\/+$/g, '')}`.replace(/^\/+|\/+$/g, '');

    for (const block of responses) {
      const hrefMatch = block.match(/<(?:\w+:)?href>([^<]+)<\/(?:\w+:)?href>/i);
      const isCol = /<(?:\w+:)?collection\s*\/?>/i.test(block);
      if (!hrefMatch || !isCol) continue;
      const decodedHref = decodeURIComponent(hrefMatch[1]).replace(/^https?:\/\/[^/]+/i, '').replace(/^\/+|\/+$/g, '');
      if (decodedHref === baseClean) continue;
      const name = path.posix.basename(decodedHref);
      if (!name) continue;
      const nextRel = relPath ? `${relPath.replace(/\/+$/g, '')}/${name}` : name;
      folders.push({ name, path: nextRel });
    }
    return folders.sort((a, b) => a.name.localeCompare(b.name));
  }

  // SMB
  const unc = await ensureSmbMapped(cfg);
  const full = relPath ? path.join(unc, relPath) : unc;
  const entries = fs.readdirSync(full, { withFileTypes: true });
  return entries
    .filter((e) => e.isDirectory())
    .map((e) => ({
      name: e.name,
      path: relPath ? `${relPath.replace(/[/\\]+$/g, '')}/${e.name}` : e.name,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function createNasFolder(cfg: NasConfig, relPath: string): Promise<void> {
  const clean = relPath.replace(/^\/+|\/+$/g, '');
  if (!clean) return;

  if (cfg.protocol === 'webdav') {
    const segments = clean.split('/').filter(Boolean);
    let acc = '';
    for (const seg of segments) {
      acc = acc ? `${acc}/${seg}` : seg;
      const url = buildWebDavUrl(cfg, acc);
      await fetch(url, {
        method: 'MKCOL',
        headers: webdavHeaders(cfg),
        signal: AbortSignal.timeout(6_000),
      });
    }
    return;
  }

  const unc = await ensureSmbMapped(cfg);
  fs.mkdirSync(path.join(unc, clean), { recursive: true });
}

export async function uploadBackupToNas(cfg: NasConfig, manifest: BackupManifest): Promise<void> {
  if (!cfg.host) return;

  let platformRoot = manifest.platform === 'PS5'
    ? (cfg.ps5Folder || 'PS5')
    : (cfg.ps4Folder || 'PS4');
  platformRoot = platformRoot.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const shareClean = cfg.shareName.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (shareClean && platformRoot.toLowerCase().startsWith(`${shareClean.toLowerCase()}/`)) {
    platformRoot = platformRoot.slice(shareClean.length + 1);
  }

  const relDir = [
    platformRoot,
    `${sanitizeSegment(manifest.accountId)}_${sanitizeSegment(manifest.accountName)}`,
    sanitizeSegment(manifest.titleId),
    sanitizeSegment(manifest.saveDir),
  ].join('/');

  await createNasFolder(cfg, relDir);

  const filesToCopy = ['save_decrypted.zip', 'manifest.json', ...(manifest.hasIcon ? ['icon0.png'] : [])];

  if (cfg.protocol === 'webdav') {
    for (const fileName of filesToCopy) {
      const localFile = path.join(manifest.backupPath, fileName);
      if (!fs.existsSync(localFile)) continue;
      const buf = fs.readFileSync(localFile);
      const url = buildWebDavUrl(cfg, `${relDir}/${fileName}`);
      const res = await fetch(url, {
        method: 'PUT',
        headers: webdavHeaders(cfg, { 'Content-Type': 'application/octet-stream' }),
        body: new Uint8Array(buf),
        signal: AbortSignal.timeout(120_000),
      });
      if (!res.ok) {
        throw new Error(`WebDAV upload ${fileName} failed: HTTP ${res.status}`);
      }
    }
    return;
  }

  // SMB
  const unc = await ensureSmbMapped(cfg);
  const destDir = path.join(unc, ...relDir.split('/'));
  fs.mkdirSync(destDir, { recursive: true });
  for (const fileName of filesToCopy) {
    const localFile = path.join(manifest.backupPath, fileName);
    if (fs.existsSync(localFile)) {
      fs.copyFileSync(localFile, path.join(destDir, fileName));
    }
  }
}

export interface RemoteBackupEntry {
  source: 'local' | 'nas' | 'gdrive' | 'onedrive';
  manifest: BackupManifest;
  remoteDir?: string;
  zipFileId?: string;
}

function normalizeNasRootFolder(cfg: NasConfig, folder: string): string {
  let root = folder.replace(/^[/\\]+|[/\\]+$/g, '');
  const shareClean = cfg.shareName.replace(/^[/\\]+|[/\\]+$/g, '');
  if (shareClean && root.toLowerCase().startsWith(`${shareClean.toLowerCase()}/`)) {
    root = root.slice(shareClean.length + 1);
  }
  return root;
}

async function scanNasWebDavDir(cfg: NasConfig, relDir: string, out: RemoteBackupEntry[]): Promise<void> {
  const url = buildWebDavUrl(cfg, relDir);
  const res = await fetch(url, {
    method: 'PROPFIND',
    headers: webdavHeaders(cfg, { Depth: '1' }),
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok && res.status !== 207) return;
  const xml = await res.text();
  const responses = xml.split(/<(?:\w+:)?response\b/i).slice(1);
  const baseClean = `${cfg.shareName.replace(/^\/+|\/+$/g, '')}/${relDir.replace(/^\/+|\/+$/g, '')}`.replace(/^\/+|\/+$/g, '');

  let hasManifest = false;
  const subDirs: string[] = [];

  for (const block of responses) {
    const hrefMatch = block.match(/<(?:\w+:)?href>([^<]+)<\/(?:\w+:)?href>/i);
    if (!hrefMatch) continue;
    const decodedHref = decodeURIComponent(hrefMatch[1]).replace(/^https?:\/\/[^/]+/i, '').replace(/^\/+|\/+$/g, '');
    if (decodedHref === baseClean) continue;
    const name = path.posix.basename(decodedHref);
    const isCol = /<(?:\w+:)?collection\s*\/?>/i.test(block);
    if (isCol) {
      subDirs.push(relDir ? `${relDir}/${name}` : name);
    } else if (name === 'manifest.json') {
      hasManifest = true;
    }
  }

  if (hasManifest) {
    const mRes = await fetch(buildWebDavUrl(cfg, `${relDir}/manifest.json`), {
      headers: webdavHeaders(cfg),
      signal: AbortSignal.timeout(8_000),
    });
    if (mRes.ok) {
      const manifest = (await mRes.json()) as BackupManifest;
      out.push({ source: 'nas', manifest, remoteDir: relDir });
    }
    return;
  }

  for (const sub of subDirs) {
    await scanNasWebDavDir(cfg, sub, out);
  }
}

function scanNasSmbDir(dirPath: string, relDir: string, out: RemoteBackupEntry[]): void {
  if (!fs.existsSync(dirPath)) return;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  const hasManifest = entries.some((e) => !e.isDirectory() && e.name === 'manifest.json');
  const hasZip = entries.some((e) => !e.isDirectory() && e.name === 'save_decrypted.zip');
  if (hasManifest && hasZip) {
    try {
      const raw = fs.readFileSync(path.join(dirPath, 'manifest.json'), 'utf-8');
      const manifest = JSON.parse(raw) as BackupManifest;
      out.push({ source: 'nas', manifest, remoteDir: relDir });
    } catch {
      // skip invalid manifest
    }
    return;
  }
  for (const e of entries) {
    if (e.isDirectory()) {
      scanNasSmbDir(path.join(dirPath, e.name), relDir ? `${relDir}/${e.name}` : e.name, out);
    }
  }
}

export async function scanNasBackups(cfg: NasConfig): Promise<RemoteBackupEntry[]> {
  if (!cfg.host) throw new Error('NAS chưa được cấu hình');
  const results: RemoteBackupEntry[] = [];
  const roots = Array.from(
    new Set([
      normalizeNasRootFolder(cfg, cfg.ps5Folder || 'PS5'),
      normalizeNasRootFolder(cfg, cfg.ps4Folder || 'PS4'),
    ].filter(Boolean))
  );

  if (cfg.protocol === 'webdav') {
    for (const r of roots) {
      await scanNasWebDavDir(cfg, r, results);
    }
  } else {
    const unc = await ensureSmbMapped(cfg);
    for (const r of roots) {
      scanNasSmbDir(path.join(unc, ...r.split('/')), r, results);
    }
  }
  return results.sort((a, b) => b.manifest.createdAt.localeCompare(a.manifest.createdAt));
}

export async function downloadNasBackupZip(cfg: NasConfig, remoteDir: string): Promise<Buffer> {
  if (cfg.protocol === 'webdav') {
    const url = buildWebDavUrl(cfg, `${remoteDir}/save_decrypted.zip`);
    const res = await fetch(url, { headers: webdavHeaders(cfg), signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`WebDAV download failed: HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }
  const unc = await ensureSmbMapped(cfg);
  const full = path.join(unc, ...remoteDir.split('/'), 'save_decrypted.zip');
  return fs.readFileSync(full);
}
