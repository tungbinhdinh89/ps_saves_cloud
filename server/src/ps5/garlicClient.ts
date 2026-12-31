import net from 'node:net';
import type { Ps5SaveEntry, Ps5User, SavePlatform, ScanResult } from './types.js';

export interface SaveFileItem {
  name: string;
  size: number;
  isDir?: boolean;
}

export interface MountResult {
  mountPoint?: string;
  accountIdHex?: string;
}

export interface Ps5Client {
  isMock: boolean;
  ping(): Promise<boolean>;
  scanAll(): Promise<ScanResult>;
  mountSave(idx: number): Promise<MountResult>;
  unmountSave(): Promise<void>;
  getIcon(): Promise<Buffer | null>;
  downloadPackagedZip(idx: number): Promise<Buffer | null>;
  listMountedFiles(): Promise<SaveFileItem[]>;
  downloadFile(name: string): Promise<Buffer>;
  uploadFile(name: string, data: Buffer): Promise<void>;
  deleteSave(idx: number): Promise<void>;
  createPfs(sizeBytes: number, isPs4: boolean): Promise<void>;
  importEncrypted(data: Buffer, targetUid: string, isPs4: boolean): Promise<void>;
  importFinish(targetUid: string, titleId: string, dirName: string): Promise<void>;
}

/**
 * Push a .elf payload (like garlic-savemgr.elf) to PS5 elfldr on TCP port 9021.
 */
export async function pushElfPayload(ip: string, elfPort: number, elfBuffer: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    socket.setTimeout(10_000);
    socket.connect(elfPort, ip, () => {
      socket.write(elfBuffer, (err) => {
        if (err) {
          socket.destroy();
          reject(err);
          return;
        }
        socket.end();
      });
    });
    socket.on('close', () => resolve());
    socket.on('timeout', () => {
      socket.destroy();
      reject(new Error(`Timeout connecting to elfldr at ${ip}:${elfPort}`));
    });
    socket.on('error', (err) => {
      socket.destroy();
      reject(err);
    });
  });
}

function detectPlatform(titleId: string, rawType?: string): SavePlatform {
  if (rawType && rawType.toUpperCase() === 'PS4') return 'PS4';
  if (rawType && rawType.toUpperCase() === 'PS5') return 'PS5';
  return titleId.toUpperCase().startsWith('CUSA') ? 'PS4' : 'PS5';
}

/**
 * HTTP client compatible with garlic-savemgr (default port 8082) on jailbroken PS5.
 */
export class GarlicHttpClient implements Ps5Client {
  public readonly isMock = false;
  private readonly baseUrl: string;

  constructor(private readonly ip: string, private readonly port = 8082) {
    this.baseUrl = `http://${ip}:${port}`;
  }

  private async fetchJson<T>(path: string, timeoutMs = 12_000): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${this.baseUrl}${path}`, { signal: controller.signal });
      if (!res.ok) {
        throw new Error(`PS5 API ${path} failed: HTTP ${res.status}`);
      }
      return (await res.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  }

  async ping(): Promise<boolean> {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3_000);
      const res = await fetch(`${this.baseUrl}/api/users`, { signal: controller.signal });
      clearTimeout(timer);
      return res.ok;
    } catch {
      return false;
    }
  }

  async scanAll(): Promise<ScanResult> {
    const rawUsersResp = await this.fetchJson<
      Array<Record<string, unknown>> | { users?: Array<Record<string, unknown>> }
    >('/api/users');
    const rawUsers = Array.isArray(rawUsersResp) ? rawUsersResp : (rawUsersResp.users ?? []);
    const users: Ps5User[] = rawUsers.map((u, i) => ({
      id: String(u.id ?? u.user_id ?? u.account_id ?? i),
      name: String(u.name ?? u.username ?? `User ${i + 1}`),
      isSignedIn: Boolean(u.signed_in ?? u.isSignedIn ?? false),
    }));

    const userMap = new Map(users.map((u) => [u.id, u.name]));

    const rawSavesResp = await this.fetchJson<
      Array<Record<string, unknown>> | { saves?: Array<Record<string, unknown>> }
    >('/api/saves', 30_000);
    const rawSaves = Array.isArray(rawSavesResp) ? rawSavesResp : (rawSavesResp.saves ?? []);

    const saves: Ps5SaveEntry[] = rawSaves
      .map((s, idx) => {
        const titleId = String(s.title_id ?? s.titleId ?? s.id ?? 'UNKNOWN');
        const accountId = String(s.uid ?? s.user_id ?? s.account_id ?? s.accountId ?? users[0]?.id ?? '0');
        const platform = detectPlatform(titleId, s.type ? String(s.type) : (s.platform ? String(s.platform) : undefined));
        const rawTitleName = s.title_name ? String(s.title_name).trim() : '';
        const gameTitle = rawTitleName || titleId;
        const mtimeVal = s.mtime ? (typeof s.mtime === 'number' ? new Date(s.mtime * 1000).toISOString() : String(s.mtime)) : undefined;

        return {
          idx: Number(s.idx ?? s.index ?? idx),
          accountId,
          accountName: String(s.user_name ?? s.accountName ?? userMap.get(accountId) ?? accountId),
          platform,
          titleId,
          gameTitle,
          saveDir: String(s.dir ?? s.save_dir ?? s.saveDir ?? '00'),
          sizeBytes: Number(s.size ?? s.size_bytes ?? 0),
          mtime: mtimeVal,
          hasIcon: s.has_icon !== undefined ? Boolean(s.has_icon) : true,
          _isBackupOrUsb: Boolean(s.backup) || Boolean(s.usb),
        };
      })
      .filter((s) => !s._isBackupOrUsb)
      .map(({ _isBackupOrUsb: _unused, ...rest }) => rest);

    return {
      consoleIp: this.ip,
      consolePort: this.port,
      isMock: false,
      scannedAt: new Date().toISOString(),
      users,
      saves,
    };
  }

  async mountSave(idx: number): Promise<MountResult> {
    const res = await fetch(`${this.baseUrl}/api/mount?idx=${encodeURIComponent(idx)}`);
    if (!res.ok) {
      throw new Error(`Failed to mount save idx=${idx}: HTTP ${res.status}`);
    }
    try {
      const data = (await res.json()) as Record<string, unknown>;
      return {
        mountPoint: data.mount_point ? String(data.mount_point) : '/data/mount_sd',
        accountIdHex: data.account_id ? String(data.account_id) : undefined,
      };
    } catch {
      return { mountPoint: '/data/mount_sd' };
    }
  }

  async unmountSave(): Promise<void> {
    const res = await fetch(`${this.baseUrl}/api/unmount`);
    if (!res.ok) {
      throw new Error(`Failed to unmount save: HTTP ${res.status}`);
    }
  }

  async getIcon(): Promise<Buffer | null> {
    try {
      const res = await fetch(`${this.baseUrl}/api/icon`);
      if (!res.ok) return null;
      return Buffer.from(await res.arrayBuffer());
    } catch {
      return null;
    }
  }

  async downloadPackagedZip(idx: number): Promise<Buffer | null> {
    try {
      const res = await fetch(`${this.baseUrl}/api/cloud/package?idx=${encodeURIComponent(idx)}`);
      if (!res.ok) return null;
      return Buffer.from(await res.arrayBuffer());
    } catch {
      return null;
    }
  }

  async listMountedFiles(): Promise<SaveFileItem[]> {
    // garlic-savemgr exposes file list via /api/files when mounted
    const raw = await this.fetchJson<Array<Record<string, unknown>> | { files?: Array<Record<string, unknown>> }>('/api/files');
    const items = Array.isArray(raw) ? raw : (raw.files ?? []);
    return items.map((f) => ({
      name: String(f.name ?? f.path ?? ''),
      size: Number(f.size ?? 0),
      isDir: Boolean(f.is_dir ?? f.isDir ?? false),
    })).filter((f) => f.name.length > 0 && !f.isDir);
  }

  async downloadFile(name: string): Promise<Buffer> {
    const res = await fetch(`${this.baseUrl}/api/download_file?name=${encodeURIComponent(name)}`);
    if (!res.ok) {
      throw new Error(`Failed to download file "${name}": HTTP ${res.status}`);
    }
    return Buffer.from(await res.arrayBuffer());
  }

  async uploadFile(name: string, data: Buffer): Promise<void> {
    const res = await fetch(`${this.baseUrl}/api/upload_file?name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: new Uint8Array(data),
    });
    if (!res.ok) {
      throw new Error(`Failed to upload file "${name}": HTTP ${res.status}`);
    }
  }

  async deleteSave(idx: number): Promise<void> {
    const res = await fetch(`${this.baseUrl}/api/delete_save?idx=${encodeURIComponent(idx)}`);
    if (!res.ok) {
      throw new Error(`Failed to delete save idx=${idx}: HTTP ${res.status}`);
    }
  }

  async createPfs(sizeBytes: number, isPs4: boolean): Promise<void> {
    const url = `${this.baseUrl}/api/create_pfs?size=${Math.max(sizeBytes, 1024 * 1024)}${isPs4 ? '&ps4=1' : ''}`;
    const res = await fetch(url);
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok || data.error) {
      throw new Error(data.error || `create_pfs failed: HTTP ${res.status}`);
    }
  }

  async importEncrypted(data: Buffer, targetUid: string, isPs4: boolean): Promise<void> {
    const url = `${this.baseUrl}/api/import_encrypted?uid=${encodeURIComponent(targetUid)}${isPs4 ? '&ps4=1' : ''}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: new Uint8Array(data),
    });
    const resp = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok || resp.error) {
      throw new Error(resp.error || `import_encrypted failed: HTTP ${res.status}`);
    }
  }

  async importFinish(targetUid: string, titleId: string, dirName: string): Promise<void> {
    const params = new URLSearchParams({
      uid: targetUid,
      force: '1',
      title_id: titleId,
      dir_name: dirName,
    });
    const res = await fetch(`${this.baseUrl}/api/import_finish?${params.toString()}`);
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok || data.error) {
      throw new Error(data.error || `import_finish failed: HTTP ${res.status}`);
    }
  }
}
