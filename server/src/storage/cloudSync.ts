import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getStorageConfig, markBackupCloudSynced } from '../db.js';
import type { BackupManifest } from '../ps5/types.js';

const execFileAsync = promisify(execFile);

export async function checkRcloneInstalled(): Promise<{ installed: boolean; version?: string }> {
  try {
    const { stdout } = await execFileAsync('rclone', ['version'], { timeout: 5_000 });
    const firstLine = stdout.split(/\r?\n/)[0]?.trim() ?? 'rclone';
    return { installed: true, version: firstLine };
  } catch {
    return { installed: false };
  }
}

export async function syncBackupToCloud(manifest: BackupManifest): Promise<{ synced: boolean; remote?: string; error?: string }> {
  const cfg = getStorageConfig();
  if (!cfg.cloudEnabled || cfg.cloudProvider !== 'rclone' || !cfg.rcloneRemote) {
    return { synced: false, error: 'Cloud sync is not enabled or rclone remote is empty' };
  }

  const relativeRemote = `${cfg.rcloneRemote.replace(/\/+$/, '')}/${manifest.accountId}_${sanitizeSegment(manifest.accountName)}/${manifest.platform}/${manifest.titleId}/${sanitizeSegment(manifest.saveDir)}/${manifest.createdAt.replace(/[:.]/g, '-')}`;

  try {
    await execFileAsync('rclone', ['copy', manifest.backupPath, relativeRemote, '--transfers', '4'], {
      timeout: 300_000,
    });
    markBackupCloudSynced(manifest.id, relativeRemote);
    return { synced: true, remote: relativeRemote };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { synced: false, error: msg };
  }
}

export async function syncAllBackupsToCloud(): Promise<{ syncedCount: number; failedCount: number; errors: string[] }> {
  const cfg = getStorageConfig();
  if (!cfg.cloudEnabled || !cfg.rcloneRemote) {
    throw new Error('Cloud sync is not configured');
  }
  await execFileAsync('rclone', ['copy', cfg.localBackupDir, cfg.rcloneRemote, '--transfers', '4'], {
    timeout: 600_000,
  });
  return { syncedCount: 1, failedCount: 0, errors: [] };
}

export function sanitizeSegment(input: string): string {
  return input.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim() || 'unknown';
}
