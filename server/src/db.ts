import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import type { BackupManifest, StorageConfig } from './ps5/types.js';

const DATA_DIR = path.resolve(process.cwd(), '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'ps5savecloud.db');
const DEFAULT_BACKUP_DIR = path.join(DATA_DIR, 'backups');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(DEFAULT_BACKUP_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);

const DEFAULT_STORAGE_CONFIG = (): StorageConfig => ({
  localBackupDir: DEFAULT_BACKUP_DIR,
  nas: {
    enabled: false,
    protocol: 'smb',
    host: '',
    port: 445,
    username: '',
    password: '',
    shareName: 'PS5Backups',
    ps5Folder: 'PS5',
    ps4Folder: 'PS4',
  },
  cloudEnabled: false,
  cloudProvider: 'none',
  gdrive: { clientId: '', clientSecret: '' },
  onedrive: { clientId: '', clientSecret: '' },
  rcloneRemote: '',
  autoSyncAfterBackup: false,
  autoSync: {
    enabled: false,
    intervalMinutes: 5,
    ps5Ip: '192.168.1.20',
    ps5Port: 8089,
    targets: { nas: true, gdrive: false, onedrive: false },
  },
});

export function initDb(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS consoles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      ip TEXT NOT NULL UNIQUE,
      port INTEGER NOT NULL DEFAULT 8082,
      elf_port INTEGER NOT NULL DEFAULT 9021,
      last_scanned_at TEXT
    );

    CREATE TABLE IF NOT EXISTS backups (
      id TEXT PRIMARY KEY,
      source_console_ip TEXT NOT NULL,
      account_id TEXT NOT NULL,
      account_name TEXT NOT NULL,
      platform TEXT NOT NULL,
      title_id TEXT NOT NULL,
      game_title TEXT NOT NULL,
      save_dir TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      file_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      backup_path TEXT NOT NULL,
      has_icon INTEGER NOT NULL DEFAULT 0,
      cloud_synced INTEGER NOT NULL DEFAULT 0,
      cloud_remote TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_backups_account ON backups(account_id, platform, title_id);

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS title_cache (
      title_id TEXT PRIMARY KEY,
      game_title TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  const existingStorage = getSetting('storage_config');
  if (!existingStorage) {
    setSetting('storage_config', JSON.stringify(DEFAULT_STORAGE_CONFIG()));
  }
}

export function getSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? row.value : null;
}

export function setSetting(key: string, value: string): void {
  db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, value);
}

export function getStorageConfig(): StorageConfig {
  const def = DEFAULT_STORAGE_CONFIG();
  const raw = getSetting('storage_config');
  if (!raw) return def;
  const parsed = JSON.parse(raw) as Partial<StorageConfig>;
  return {
    ...def,
    ...parsed,
    nas: { ...def.nas, ...(parsed.nas ?? {}) },
    gdrive: { ...def.gdrive, ...(parsed.gdrive ?? {}) },
    onedrive: { ...def.onedrive, ...(parsed.onedrive ?? {}) },
    autoSync: {
      ...def.autoSync,
      ...(parsed.autoSync ?? {}),
      targets: { ...def.autoSync.targets, ...(parsed.autoSync?.targets ?? {}) },
    },
  };
}

export function saveStorageConfig(config: StorageConfig): void {
  fs.mkdirSync(config.localBackupDir, { recursive: true });
  setSetting('storage_config', JSON.stringify(config));
}

export function upsertConsole(name: string, ip: string, port = 8082, elfPort = 9021): void {
  db.prepare(`
    INSERT INTO consoles (name, ip, port, elf_port, last_scanned_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(ip) DO UPDATE SET
      name = excluded.name,
      port = excluded.port,
      elf_port = excluded.elf_port,
      last_scanned_at = excluded.last_scanned_at
  `).run(name, ip, port, elfPort, new Date().toISOString());
}

export function listConsoles(): Array<{ id: number; name: string; ip: string; port: number; elf_port: number; last_scanned_at: string | null }> {
  return db.prepare('SELECT * FROM consoles ORDER BY last_scanned_at DESC').all() as Array<{
    id: number; name: string; ip: string; port: number; elf_port: number; last_scanned_at: string | null;
  }>;
}

export function insertBackup(m: BackupManifest): void {
  db.prepare(`
    INSERT INTO backups (
      id, source_console_ip, account_id, account_name, platform,
      title_id, game_title, save_dir, size_bytes, sha256,
      file_count, created_at, backup_path, has_icon, cloud_synced, cloud_remote
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    m.id, m.sourceConsoleIp, m.accountId, m.accountName, m.platform,
    m.titleId, m.gameTitle, m.saveDir, m.sizeBytes, m.sha256,
    m.fileCount, m.createdAt, m.backupPath, m.hasIcon ? 1 : 0,
    m.cloudSynced ? 1 : 0, m.cloudRemote ?? null
  );
}

export function markBackupCloudSynced(id: string, remote: string): void {
  db.prepare('UPDATE backups SET cloud_synced = 1, cloud_remote = ? WHERE id = ?').run(remote, id);
}

export function listBackups(accountId?: string): BackupManifest[] {
  const rows = (accountId
    ? db.prepare('SELECT * FROM backups WHERE account_id = ? ORDER BY created_at DESC').all(accountId)
    : db.prepare('SELECT * FROM backups ORDER BY created_at DESC').all()) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    sourceConsoleIp: String(r.source_console_ip),
    accountId: String(r.account_id),
    accountName: String(r.account_name),
    platform: (r.platform === 'PS4' ? 'PS4' : 'PS5'),
    titleId: String(r.title_id),
    gameTitle: String(r.game_title),
    saveDir: String(r.save_dir),
    sizeBytes: Number(r.size_bytes),
    sha256: String(r.sha256),
    fileCount: Number(r.file_count),
    createdAt: String(r.created_at),
    backupPath: String(r.backup_path),
    hasIcon: Boolean(r.has_icon),
    cloudSynced: Boolean(r.cloud_synced),
    cloudRemote: r.cloud_remote ? String(r.cloud_remote) : undefined,
  }));
}

export function getLatestBackupBySave(accountId: string, titleId: string, saveDir: string): BackupManifest | null {
  const list = listBackups(accountId).filter((b) => b.titleId === titleId && b.saveDir === saveDir);
  return list.length > 0 ? list[0] : null;
}

export function getBackupById(id: string): BackupManifest | null {
  const row = db.prepare('SELECT * FROM backups WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row.id),
    sourceConsoleIp: String(row.source_console_ip),
    accountId: String(row.account_id),
    accountName: String(row.account_name),
    platform: (row.platform === 'PS4' ? 'PS4' : 'PS5'),
    titleId: String(row.title_id),
    gameTitle: String(row.game_title),
    saveDir: String(row.save_dir),
    sizeBytes: Number(row.size_bytes),
    sha256: String(row.sha256),
    fileCount: Number(row.file_count),
    createdAt: String(row.created_at),
    backupPath: String(row.backup_path),
    hasIcon: Boolean(row.has_icon),
    cloudSynced: Boolean(row.cloud_synced),
    cloudRemote: row.cloud_remote ? String(row.cloud_remote) : undefined,
  };
}

export function deleteBackupRecord(id: string): void {
  db.prepare('DELETE FROM backups WHERE id = ?').run(id);
}

export function deleteBackupsBySlot(accountId: string, titleId: string, saveDir: string): void {
  db.prepare('DELETE FROM backups WHERE account_id = ? AND title_id = ? AND save_dir = ?').run(
    accountId,
    titleId,
    saveDir
  );
}

export function getCachedTitles(titleIds: string[]): Map<string, string> {
  const map = new Map<string, string>();
  if (titleIds.length === 0) return map;
  const stmt = db.prepare('SELECT title_id, game_title FROM title_cache WHERE title_id = ?');
  for (const id of titleIds) {
    const row = stmt.get(id) as { title_id: string; game_title: string } | undefined;
    if (row) map.set(row.title_id, row.game_title);
  }
  return map;
}

export function saveCachedTitle(titleId: string, gameTitle: string): void {
  db.prepare(`
    INSERT INTO title_cache (title_id, game_title, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(title_id) DO UPDATE SET
      game_title = excluded.game_title,
      updated_at = excluded.updated_at
  `).run(titleId, gameTitle, new Date().toISOString());
}
