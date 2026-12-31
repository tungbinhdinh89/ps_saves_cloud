import { getLatestBackupBySave, getStorageConfig } from '../db.js';
import { GarlicHttpClient } from '../ps5/garlicClient.js';
import { resolveMissingTitles } from '../ps5/titleLookup.js';
import type { Ps5SaveEntry } from '../ps5/types.js';
import { backupSavesFromConsole } from './backupEngine.js';

export interface AutoSyncStatus {
  enabled: boolean;
  isChecking: boolean;
  lastCheckAt: string | null;
  lastSyncAt: string | null;
  lastSyncedCount: number;
  lastMessage: string;
  activeJobId?: string;
}

const status: AutoSyncStatus = {
  enabled: false,
  isChecking: false,
  lastCheckAt: null,
  lastSyncAt: null,
  lastSyncedCount: 0,
  lastMessage: 'Auto-Sync chưa bật',
};

let timer: NodeJS.Timeout | null = null;

export function getAutoSyncStatus(): AutoSyncStatus {
  const cfg = getStorageConfig();
  return { ...status, enabled: cfg.autoSync.enabled };
}

export async function runAutoSyncOnce(): Promise<AutoSyncStatus> {
  if (status.isChecking) return getAutoSyncStatus();
  const cfg = getStorageConfig();
  const { ps5Ip, ps5Port, targets } = cfg.autoSync;
  if (!ps5Ip) {
    status.lastMessage = 'Chưa cấu hình IP PS5 cho Auto-Sync';
    return getAutoSyncStatus();
  }

  status.isChecking = true;
  status.lastCheckAt = new Date().toISOString();

  try {
    const client = new GarlicHttpClient(ps5Ip, ps5Port || 8089);
    const alive = await client.ping();
    if (!alive) {
      status.lastMessage = `PS5 (${ps5Ip}:${ps5Port}) đang tắt hoặc chưa mở Agent`;
      return getAutoSyncStatus();
    }

    const scan = await client.scanAll();
    await resolveMissingTitles(scan.saves);

    // Find saves that are new or have newer mtime than latest backup
    const changed: Ps5SaveEntry[] = [];
    for (const s of scan.saves) {
      const latest = getLatestBackupBySave(s.accountId, s.titleId, s.saveDir);
      if (!latest) {
        changed.push(s);
        continue;
      }
      const ps5Time = s.mtime ? new Date(s.mtime).getTime() : 0;
      const bakTime = latest.createdAt ? new Date(latest.createdAt).getTime() : 0;
      if (ps5Time > bakTime + 5000) {
        changed.push(s);
      }
    }

    if (changed.length === 0) {
      status.lastSyncedCount = 0;
      status.lastMessage = `Đã kiểm tra ${scan.saves.length} saves — không có thay đổi mới`;
      return getAutoSyncStatus();
    }

    status.lastMessage = `Phát hiện ${changed.length} save mới/thay đổi, đang tự động đồng bộ...`;
    const job = await backupSavesFromConsole(client, ps5Ip, changed, true, targets);
    status.activeJobId = job.id;
    status.lastSyncAt = new Date().toISOString();
    status.lastSyncedCount = changed.length;
    status.lastMessage = `Đã kích hoạt đồng bộ ${changed.length} save mới lên store mặc định`;
    return getAutoSyncStatus();
  } catch (err) {
    status.lastMessage = `Lỗi Auto-Sync: ${err instanceof Error ? err.message : String(err)}`;
    return getAutoSyncStatus();
  } finally {
    status.isChecking = false;
  }
}

export function restartAutoSyncWatcher(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  const cfg = getStorageConfig();
  status.enabled = cfg.autoSync.enabled;
  if (!cfg.autoSync.enabled) {
    status.lastMessage = 'Auto-Sync đang tắt';
    return;
  }
  const mins = Math.max(1, cfg.autoSync.intervalMinutes || 5);
  status.lastMessage = `Đang bật Auto-Sync (mỗi ${mins} phút tới ${cfg.autoSync.ps5Ip}:${cfg.autoSync.ps5Port})`;
  timer = setInterval(() => {
    void runAutoSyncOnce();
  }, mins * 60_000);
}
