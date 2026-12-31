import fs from 'node:fs';
import path from 'node:path';
import { getStorageConfig, markBackupCloudSynced, saveStorageConfig } from '../db.js';
import type { BackupManifest } from '../ps5/types.js';
import { sanitizeSegment } from './cloudSync.js';

export interface CloudFolderItem {
  id: string;
  name: string;
}

function getGoogleCreds() {
  const cfg = getStorageConfig();
  return {
    clientId: cfg.gdrive.clientId || process.env.GOOGLE_CLIENT_ID || '',
    clientSecret: cfg.gdrive.clientSecret || process.env.GOOGLE_CLIENT_SECRET || '',
  };
}

function getOneDriveCreds() {
  const cfg = getStorageConfig();
  return {
    clientId: cfg.onedrive.clientId || process.env.ONEDRIVE_CLIENT_ID || '',
    clientSecret: cfg.onedrive.clientSecret || process.env.ONEDRIVE_CLIENT_SECRET || '',
  };
}

/* ───────────────────────── GOOGLE DRIVE OAUTH2 & API ───────────────────────── */

export function getGoogleAuthUrl(redirectUri: string): string {
  const { clientId } = getGoogleCreds();
  if (!clientId) {
    throw new Error('Chưa có Google OAuth Client ID. Hãy mở mục "Cấu hình OAuth App (chỉ làm 1 lần)" để dán Client ID.');
  }
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/userinfo.email',
    access_type: 'offline',
    prompt: 'consent select_account',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export async function exchangeGoogleCode(code: string, redirectUri: string): Promise<void> {
  const cfg = getStorageConfig();
  const { clientId, clientSecret } = getGoogleCreds();
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(`Google OAuth error: ${JSON.stringify(data)}`);
  }

  let email = cfg.gdrive.accountEmail;
  try {
    const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${data.access_token}` },
    });
    if (userRes.ok) {
      const user = (await userRes.json()) as { email?: string };
      email = user.email;
    }
  } catch {
    // ignore
  }

  cfg.gdrive = {
    ...cfg.gdrive,
    accessToken: String(data.access_token),
    refreshToken: data.refresh_token ? String(data.refresh_token) : cfg.gdrive.refreshToken,
    expiresAt: Date.now() + Number(data.expires_in ?? 3600) * 1000 - 60_000,
    accountEmail: email,
  };
  cfg.cloudEnabled = true;
  cfg.cloudProvider = 'gdrive';
  saveStorageConfig(cfg);
}

async function getValidGoogleToken(): Promise<string> {
  const cfg = getStorageConfig();
  if (!cfg.gdrive.accessToken && !cfg.gdrive.refreshToken) {
    throw new Error('Google Drive chưa được xác thực');
  }
  if (cfg.gdrive.accessToken && cfg.gdrive.expiresAt && Date.now() < cfg.gdrive.expiresAt) {
    return cfg.gdrive.accessToken;
  }
  if (!cfg.gdrive.refreshToken) {
    return cfg.gdrive.accessToken!;
  }
  const { clientId, clientSecret } = getGoogleCreds();
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: cfg.gdrive.refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) throw new Error(`Google token refresh failed: ${JSON.stringify(data)}`);
  cfg.gdrive.accessToken = String(data.access_token);
  cfg.gdrive.expiresAt = Date.now() + Number(data.expires_in ?? 3600) * 1000 - 60_000;
  saveStorageConfig(cfg);
  return cfg.gdrive.accessToken;
}

export async function listGoogleFolders(parentId = 'root'): Promise<CloudFolderItem[]> {
  const token = await getValidGoogleToken();
  const q = `'${parentId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const params = new URLSearchParams({
    q,
    fields: 'files(id,name)',
    orderBy: 'name',
    pageSize: '100',
  });
  const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await res.json()) as { files?: CloudFolderItem[]; error?: unknown };
  if (!res.ok) throw new Error(`Google Drive list failed: ${JSON.stringify(data)}`);
  return data.files ?? [];
}

export async function createGoogleFolder(name: string, parentId = 'root'): Promise<CloudFolderItem> {
  const token = await getValidGoogleToken();
  const res = await fetch('https://www.googleapis.com/drive/v3/files', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentId],
    }),
  });
  const data = (await res.json()) as CloudFolderItem & { error?: unknown };
  if (!res.ok) throw new Error(`Create folder failed: ${JSON.stringify(data)}`);
  return { id: data.id, name: data.name };
}

async function ensureGoogleSubfolder(parentId: string, name: string): Promise<string> {
  const existing = await listGoogleFolders(parentId);
  const found = existing.find((f) => f.name === name);
  if (found) return found.id;
  const created = await createGoogleFolder(name, parentId);
  return created.id;
}

export async function uploadBackupToGoogleDrive(manifest: BackupManifest): Promise<string> {
  const cfg = getStorageConfig();
  const rootId = manifest.platform === 'PS5'
    ? (cfg.gdrive.ps5FolderId || 'root')
    : (cfg.gdrive.ps4FolderId || 'root');

  let folderId = rootId;
  const segments = [
    `${sanitizeSegment(manifest.accountId)}_${sanitizeSegment(manifest.accountName)}`,
    sanitizeSegment(manifest.titleId),
    sanitizeSegment(manifest.saveDir),
  ];
  for (const seg of segments) {
    folderId = await ensureGoogleSubfolder(folderId, seg);
  }

  const token = await getValidGoogleToken();
  for (const fileName of ['save_decrypted.zip', 'manifest.json', ...(manifest.hasIcon ? ['icon0.png'] : [])]) {
    const filePath = path.join(manifest.backupPath, fileName);
    if (!fs.existsSync(filePath)) continue;
    const fileBuf = fs.readFileSync(filePath);
    const boundary = `ps5savecloud_${Date.now()}`;
    const metadata = JSON.stringify({ name: fileName, parents: [folderId] });
    const header = Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`,
      'utf-8'
    );
    const footer = Buffer.from(`\r\n--${boundary}--`, 'utf-8');
    const body = Buffer.concat([header, fileBuf, footer]);

    const res = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    });
    if (!res.ok) {
      throw new Error(`Google Drive upload ${fileName} failed: HTTP ${res.status}`);
    }
  }

  const remoteLabel = `gdrive:${manifest.platform}/${segments.join('/')}`;
  markBackupCloudSynced(manifest.id, remoteLabel);
  return remoteLabel;
}

/* ───────────────────────── ONEDRIVE OAUTH2 & GRAPH API ───────────────────────── */

export function getOneDriveAuthUrl(redirectUri: string): string {
  const { clientId } = getOneDriveCreds();
  if (!clientId) {
    throw new Error('Chưa có OneDrive OAuth Client ID. Hãy mở mục "Cấu hình OAuth App (chỉ làm 1 lần)" để dán Client ID.');
  }
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'Files.ReadWrite offline_access User.Read',
    prompt: 'select_account',
  });
  return `https://login.microsoftonline.com/common/oauth2/v2/authorize?${params.toString()}`;
}

export async function exchangeOneDriveCode(code: string, redirectUri: string): Promise<void> {
  const cfg = getStorageConfig();
  const { clientId, clientSecret } = getOneDriveCreds();
  const res = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) throw new Error(`OneDrive OAuth error: ${JSON.stringify(data)}`);

  let email = cfg.onedrive.accountEmail;
  try {
    const meRes = await fetch('https://graph.microsoft.com/v1.0/me', {
      headers: { Authorization: `Bearer ${data.access_token}` },
    });
    if (meRes.ok) {
      const me = (await meRes.json()) as { userPrincipalName?: string; mail?: string };
      email = me.mail || me.userPrincipalName;
    }
  } catch {
    // ignore
  }

  cfg.onedrive = {
    ...cfg.onedrive,
    accessToken: String(data.access_token),
    refreshToken: data.refresh_token ? String(data.refresh_token) : cfg.onedrive.refreshToken,
    expiresAt: Date.now() + Number(data.expires_in ?? 3600) * 1000 - 60_000,
    accountEmail: email,
  };
  cfg.cloudEnabled = true;
  cfg.cloudProvider = 'onedrive';
  saveStorageConfig(cfg);
}

async function getValidOneDriveToken(): Promise<string> {
  const cfg = getStorageConfig();
  if (!cfg.onedrive.accessToken && !cfg.onedrive.refreshToken) {
    throw new Error('OneDrive chưa được xác thực');
  }
  if (cfg.onedrive.accessToken && cfg.onedrive.expiresAt && Date.now() < cfg.onedrive.expiresAt) {
    return cfg.onedrive.accessToken;
  }
  if (!cfg.onedrive.refreshToken) return cfg.onedrive.accessToken!;
  const { clientId, clientSecret } = getOneDriveCreds();
  const res = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: cfg.onedrive.refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) throw new Error(`OneDrive token refresh failed: ${JSON.stringify(data)}`);
  cfg.onedrive.accessToken = String(data.access_token);
  cfg.onedrive.expiresAt = Date.now() + Number(data.expires_in ?? 3600) * 1000 - 60_000;
  saveStorageConfig(cfg);
  return cfg.onedrive.accessToken;
}

export async function listOneDriveFolders(parentId = 'root'): Promise<CloudFolderItem[]> {
  const token = await getValidOneDriveToken();
  const base = parentId === 'root'
    ? 'https://graph.microsoft.com/v1.0/me/drive/root/children'
    : `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(parentId)}/children`;
  const res = await fetch(`${base}?$filter=folder ne null&$select=id,name`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await res.json()) as { value?: CloudFolderItem[] };
  if (!res.ok) throw new Error(`OneDrive list failed: ${JSON.stringify(data)}`);
  return data.value ?? [];
}

export async function createOneDriveFolder(name: string, parentId = 'root'): Promise<CloudFolderItem> {
  const token = await getValidOneDriveToken();
  const base = parentId === 'root'
    ? 'https://graph.microsoft.com/v1.0/me/drive/root/children'
    : `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(parentId)}/children`;
  const res = await fetch(base, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name,
      folder: {},
      '@microsoft.graph.conflictBehavior': 'rename',
    }),
  });
  const data = (await res.json()) as CloudFolderItem;
  if (!res.ok) throw new Error(`OneDrive mkdir failed: ${JSON.stringify(data)}`);
  return { id: data.id, name: data.name };
}

export async function uploadBackupToOneDrive(manifest: BackupManifest): Promise<string> {
  const cfg = getStorageConfig();
  const token = await getValidOneDriveToken();
  const baseFolderId = manifest.platform === 'PS5'
    ? (cfg.onedrive.ps5FolderId || 'root')
    : (cfg.onedrive.ps4FolderId || 'root');

  const relPath = [
    `${sanitizeSegment(manifest.accountId)}_${sanitizeSegment(manifest.accountName)}`,
    sanitizeSegment(manifest.titleId),
    sanitizeSegment(manifest.saveDir),
  ].join('/');

  for (const fileName of ['save_decrypted.zip', 'manifest.json', ...(manifest.hasIcon ? ['icon0.png'] : [])]) {
    const filePath = path.join(manifest.backupPath, fileName);
    if (!fs.existsSync(filePath)) continue;
    const buf = fs.readFileSync(filePath);
    const targetUrl = baseFolderId === 'root'
      ? `https://graph.microsoft.com/v1.0/me/drive/root:/${encodeURI(`${relPath}/${fileName}`)}:/content`
      : `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(baseFolderId)}:/${encodeURI(`${relPath}/${fileName}`)}:/content`;
    const res = await fetch(targetUrl, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/octet-stream',
      },
      body: new Uint8Array(buf),
    });
    if (!res.ok) throw new Error(`OneDrive upload ${fileName} failed: HTTP ${res.status}`);
  }

  const remoteLabel = `onedrive:${manifest.platform}/${relPath}`;
  markBackupCloudSynced(manifest.id, remoteLabel);
  return remoteLabel;
}

/* ───────────────────────── SCAN & DOWNLOAD FOR RESTORE ───────────────────────── */

import type { RemoteBackupEntry } from './nasClient.js';

export async function scanGoogleDriveBackups(): Promise<RemoteBackupEntry[]> {
  const token = await getValidGoogleToken();
  const manifests: Array<{ id: string; parentId: string }> = [];
  const zipByParent = new Map<string, string>();

  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({
      q: "(name = 'manifest.json' or name = 'save_decrypted.zip') and trashed = false",
      fields: 'nextPageToken,files(id,name,parents)',
      pageSize: '1000',
    });
    if (pageToken) params.set('pageToken', pageToken);
    const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = (await res.json()) as {
      nextPageToken?: string;
      files?: Array<{ id: string; name: string; parents?: string[] }>;
    };
    if (!res.ok) throw new Error(`Google Drive scan failed: ${JSON.stringify(data)}`);

    for (const f of data.files ?? []) {
      const parentId = f.parents?.[0];
      if (!parentId) continue;
      if (f.name === 'save_decrypted.zip') {
        zipByParent.set(parentId, f.id);
      } else if (f.name === 'manifest.json') {
        manifests.push({ id: f.id, parentId });
      }
    }
    pageToken = data.nextPageToken;
  } while (pageToken);

  const matched = manifests.filter((m) => zipByParent.has(m.parentId));
  const results: RemoteBackupEntry[] = [];
  const BATCH_SIZE = 15;
  for (let i = 0; i < matched.length; i += BATCH_SIZE) {
    const batch = matched.slice(i, i + BATCH_SIZE);
    const settled = await Promise.all(
      batch.map(async (m) => {
        try {
          const mRes = await fetch(`https://www.googleapis.com/drive/v3/files/${m.id}?alt=media`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!mRes.ok) return null;
          const manifest = (await mRes.json()) as BackupManifest;
          const zipId = zipByParent.get(m.parentId);
          if (!zipId || !manifest?.titleId) return null;
          return { source: 'gdrive' as const, manifest, zipFileId: zipId };
        } catch {
          return null;
        }
      })
    );
    for (const item of settled) {
      if (item) results.push(item);
    }
  }
  return results.sort((a, b) => (b.manifest.createdAt || '').localeCompare(a.manifest.createdAt || ''));
}

export async function downloadGoogleDriveZip(fileId: string): Promise<Buffer> {
  const token = await getValidGoogleToken();
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Google Drive download failed: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

export async function scanOneDriveBackups(): Promise<RemoteBackupEntry[]> {
  const token = await getValidOneDriveToken();
  const res = await fetch(
    `https://graph.microsoft.com/v1.0/me/drive/root/search(q='manifest.json')?$select=id,name,parentReference`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const data = (await res.json()) as {
    value?: Array<{ id: string; name: string; parentReference?: { id?: string } }>;
  };
  if (!res.ok) throw new Error(`OneDrive scan failed: ${JSON.stringify(data)}`);

  const results: RemoteBackupEntry[] = [];
  for (const f of data.value ?? []) {
    if (f.name !== 'manifest.json' || !f.parentReference?.id) continue;
    try {
      const mRes = await fetch(`https://graph.microsoft.com/v1.0/me/drive/items/${f.id}/content`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!mRes.ok) continue;
      const manifest = (await mRes.json()) as BackupManifest;

      const cRes = await fetch(
        `https://graph.microsoft.com/v1.0/me/drive/items/${f.parentReference.id}/children?$select=id,name`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const cData = (await cRes.json()) as { value?: Array<{ id: string; name: string }> };
      const zipItem = cData.value?.find((x) => x.name === 'save_decrypted.zip');
      if (zipItem) {
        results.push({ source: 'onedrive', manifest, zipFileId: zipItem.id });
      }
    } catch {
      // skip
    }
  }
  return results.sort((a, b) => b.manifest.createdAt.localeCompare(a.manifest.createdAt));
}

export async function downloadOneDriveZip(fileId: string): Promise<Buffer> {
  const token = await getValidOneDriveToken();
  const res = await fetch(`https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(fileId)}/content`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`OneDrive download failed: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}
