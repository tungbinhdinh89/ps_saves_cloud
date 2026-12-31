import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Clock,
  Cloud,
  CloudUpload,
  FolderOpen,
  HardDrive,
  Loader2,
  MoreVertical,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Trash2,
} from 'lucide-react';
import type { Ps5SaveEntry, Ps5User, SavePlatform, ScanResult, StorageConfig } from './types';
import type { RemoteBackupEntry } from './RestoreCenter';

interface Props {
  scanResult: ScanResult | null;
  selectedAccount: string;
  globalPlatform?: 'ALL' | SavePlatform;
  storageConfig: StorageConfig;
  ps5Users: Ps5User[];
  targetAccountId: string;
  onChangeTargetAccount: (id: string) => void;
  onMountSave: (save: Ps5SaveEntry) => void;
  onRefreshScan: () => Promise<void>;
  onDeletePs5Saves: (saves: Ps5SaveEntry[]) => Promise<void>;
  onRunBackup: (saves: Ps5SaveEntry[], targets?: { nas?: boolean; gdrive?: boolean; onedrive?: boolean }) => void;
  onRunRestore: (entries: RemoteBackupEntry[], targetAccountId: string) => void;
  onOpenSettings: () => void;
  onLog: (msg: string, isError?: boolean) => void;
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(i === 0 ? 0 : 1)} ${sizes[i]}`;
}

function formatDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function remoteKey(e: RemoteBackupEntry): string {
  return `${e.manifest.accountId}:${e.manifest.titleId}:${e.manifest.saveDir}:${e.manifest.createdAt}:${e.remoteDir || e.zipFileId || e.manifest.id}`;
}

function classifySaveSlot(saveDir: string): { label: string; className: string } {
  const s = saveDir.toLowerCase();
  if (/(auto|snapshot|checkpoint|quicksave|quick_save)/.test(s)) {
    return {
      label: 'AUTOSAVE',
      className: 'bg-amber-500/20 text-amber-300 border-amber-500/30',
    };
  }
  if (/(sce_sdmemory|sce_bu|savesmeta|setting|option|pref|profile|config|system)/.test(s)) {
    return {
      label: 'USER / SETTINGS',
      className: 'bg-slate-500/20 text-slate-300 border-slate-500/30',
    };
  }
  if (/(manual|user\d+|slot\d+|save\d+|savedata|archive|er\d+)/.test(s)) {
    return {
      label: 'MANUAL SAVE',
      className: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30',
    };
  }
  return {
    label: 'SAVE DATA',
    className: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30',
  };
}

export default function DualPaneSync({
  scanResult,
  selectedAccount,
  globalPlatform,
  storageConfig,
  ps5Users,
  targetAccountId,
  onChangeTargetAccount,
  onMountSave,
  onRefreshScan,
  onDeletePs5Saves,
  onRunBackup,
  onRunRestore,
  onOpenSettings,
  onLog,
}: Props) {
  // ── Left Panel State (PS5 Console Saves) ──
  const [leftAccount, setLeftAccount] = useState<string>(selectedAccount);
  const [leftUserMenuOpen, setLeftUserMenuOpen] = useState(false);
  const [defaultUserId, setDefaultUserId] = useState<string>(() => localStorage.getItem('ps5_default_user_id') ?? '');
  const [leftPlatform, setLeftPlatform] = useState<'ALL' | SavePlatform>(globalPlatform ?? 'ALL');
  const [rightPlatform, setRightPlatform] = useState<'ALL' | SavePlatform>(globalPlatform ?? 'ALL');

  useEffect(() => {
    if (globalPlatform) {
      setLeftPlatform(globalPlatform);
      setRightPlatform(globalPlatform);
    }
  }, [globalPlatform]);
  const [leftSearch, setLeftSearch] = useState('');
  const [leftExpanded, setLeftExpanded] = useState<Set<string>>(new Set());
  const [leftSelectedIdxs, setLeftSelectedIdxs] = useState<Set<number>>(new Set());
  const [leftMenuOpen, setLeftMenuOpen] = useState<string | null>(null);

  // Initialize leftAccount only if not already set to a valid user or 'ALL'
  const initializedLeftRef = React.useRef(false);
  useEffect(() => {
    if (!scanResult || scanResult.users.length === 0) return;
    if (initializedLeftRef.current) return;
    initializedLeftRef.current = true;
    const savedDef = localStorage.getItem('ps5_default_user_id');
    if (savedDef && scanResult.users.some((u) => u.id === savedDef)) {
      setLeftAccount(savedDef);
    } else if (selectedAccount !== 'ALL' && scanResult.users.some((u) => u.id === selectedAccount)) {
      setLeftAccount(selectedAccount);
    } else {
      setLeftAccount(scanResult.users[0].id);
    }
  }, [scanResult]);

  // ── Right Panel State (NAS / Cloud Backups) ──
  const defaultStore: 'nas' | 'gdrive' | 'onedrive' | 'local' = storageConfig.nas.host
    ? 'nas'
    : storageConfig.cloudProvider === 'gdrive'
      ? 'gdrive'
      : storageConfig.cloudProvider === 'onedrive'
        ? 'onedrive'
        : 'local';
  const [rightStore, setRightStore] = useState<'nas' | 'gdrive' | 'onedrive' | 'local'>(defaultStore);
  const [rightSourceAccount, setRightSourceAccount] = useState<string>('');
  const [rightSourceMenuOpen, setRightSourceMenuOpen] = useState(false);
  const [rightSearch, setRightSearch] = useState('');
  const [rightScanning, setRightScanning] = useState(false);
  const [rightError, setRightError] = useState<string | null>(null);
  const [remoteEntries, setRemoteEntries] = useState<RemoteBackupEntry[]>([]);
  const [rightExpanded, setRightExpanded] = useState<Set<string>>(new Set());
  const [rightSelectedKeys, setRightSelectedKeys] = useState<Set<string>>(new Set());
  const [rightMenuOpen, setRightMenuOpen] = useState<string | null>(null);
  const [targetMenuOpen, setTargetMenuOpen] = useState(false);

  // Config warning & Overwrite conflict modals
  const [configWarning, setConfigWarning] = useState<string | null>(null);
  const [confirmDeleteSaves, setConfirmDeleteSaves] = useState<{ title: string; saves: Ps5SaveEntry[] } | null>(null);
  const [deletingPs5, setDeletingPs5] = useState(false);
  const [overwriteConflict, setOverwriteConflict] = useState<{
    mode: 'backup' | 'restore';
    conflicts: Array<{ name: string; existingInfo: string; incomingInfo: string }>;
    onConfirm: () => void;
  } | null>(null);

  const hasConfiguredStore =
    Boolean(storageConfig.nas.host && storageConfig.nas.enabled) ||
    Boolean(storageConfig.nas.host) ||
    Boolean(storageConfig.gdrive.accessToken || storageConfig.gdrive.refreshToken) ||
    Boolean(storageConfig.onedrive.accessToken || storageConfig.onedrive.refreshToken);

  const scanRightStore = async (store = rightStore) => {
    setRightScanning(true);
    setRightError(null);
    onLog(`Scanning backups from ${store.toUpperCase()}...`);
    try {
      const res = await fetch('/api/restore/scan-source', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: store }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Cannot scan ${store}`);
      const list = (data.entries ?? []) as RemoteBackupEntry[];
      setRemoteEntries(list);
      setRightSelectedKeys(new Set(list.map(remoteKey)));
      if (list.length > 0) {
        const ids = Array.from(new Set(list.map((e) => e.manifest.accountId)));
        if (!rightSourceAccount || !ids.includes(rightSourceAccount)) {
          const savedDef = localStorage.getItem('ps5_default_user_id');
          setRightSourceAccount(savedDef && ids.includes(savedDef) ? savedDef : ids[0]);
        }
      } else {
        setRightSourceAccount('');
      }
      onLog(`Loaded ${list.length} backups from ${store.toUpperCase()}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setRightError(msg);
      setRemoteEntries([]);
      onLog(`Backup scan error (${store}): ${msg}`, true);
    } finally {
      setRightScanning(false);
    }
  };

  useEffect(() => {
    if (hasConfiguredStore || rightStore === 'local') {
      scanRightStore(rightStore);
    }
  }, [rightStore]);

  // Close dropdown menus on outside click
  useEffect(() => {
    const close = () => {
      setLeftMenuOpen(null);
      setRightMenuOpen(null);
      setTargetMenuOpen(false);
      setLeftUserMenuOpen(false);
      setRightSourceMenuOpen(false);
    };
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, []);

  // ── Left Panel Grouping (filtered by independent leftAccount) ──
  const leftFiltered = useMemo(() => {
    if (!scanResult) return [];
    return scanResult.saves.filter((s) => {
      if (leftAccount !== 'ALL' && s.accountId !== leftAccount) return false;
      if (leftPlatform !== 'ALL' && s.platform !== leftPlatform) return false;
      if (leftSearch.trim()) {
        const q = leftSearch.toLowerCase();
        if (
          !s.gameTitle.toLowerCase().includes(q) &&
          !s.titleId.toLowerCase().includes(q) &&
          !s.saveDir.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [scanResult, selectedAccount, leftPlatform, leftSearch]);

  const leftGroups = useMemo(() => {
    const map = new Map<
      string,
      { key: string; titleId: string; gameTitle: string; platform: SavePlatform; accountName: string; latestMtime?: string; items: Ps5SaveEntry[] }
    >();
    for (const s of leftFiltered) {
      const key = `${s.accountId}:${s.platform}:${s.titleId}`;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          key,
          titleId: s.titleId,
          gameTitle: s.gameTitle,
          platform: s.platform,
          accountName: s.accountName,
          latestMtime: s.mtime,
          items: [s],
        });
      } else {
        existing.items.push(s);
        if (s.mtime && (!existing.latestMtime || s.mtime > existing.latestMtime)) {
          existing.latestMtime = s.mtime;
        }
      }
    }
    return Array.from(map.values());
  }, [leftFiltered]);

  // Unique source accounts found in remoteEntries (for Right Panel independent filter)
  const rightSourceAccounts = useMemo(() => {
    const map = new Map<string, string>();
    for (const e of remoteEntries) {
      map.set(e.manifest.accountId, e.manifest.accountName);
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [remoteEntries]);

  // ── Right Panel Grouping (filtered by independent rightSourceAccount) ──
  const rightFiltered = useMemo(() => {
    return remoteEntries.filter((e) => {
      if (rightSourceAccount && e.manifest.accountId !== rightSourceAccount) return false;
      if (rightPlatform !== 'ALL' && e.manifest.platform !== rightPlatform) return false;
      if (rightSearch.trim()) {
        const q = rightSearch.toLowerCase();
        if (
          !e.manifest.gameTitle.toLowerCase().includes(q) &&
          !e.manifest.titleId.toLowerCase().includes(q) &&
          !e.manifest.saveDir.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [remoteEntries, selectedAccount, rightPlatform, rightSearch]);

  const rightGroups = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        titleId: string;
        gameTitle: string;
        platform: SavePlatform;
        accountName: string;
        totalBytes: number;
        latestAt: string;
        items: RemoteBackupEntry[];
      }
    >();
    for (const item of rightFiltered) {
      const m = item.manifest;
      const key = `${m.accountId}:${m.platform}:${m.titleId}`;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          key,
          titleId: m.titleId,
          gameTitle: m.gameTitle,
          platform: m.platform,
          accountName: m.accountName,
          totalBytes: m.sizeBytes,
          latestAt: m.createdAt,
          items: [item],
        });
      } else {
        existing.items.push(item);
        existing.totalBytes += m.sizeBytes;
        if (m.createdAt > existing.latestAt) existing.latestAt = m.createdAt;
      }
    }
    return Array.from(map.values());
  }, [rightFiltered]);

  const backedUpTitleIds = useMemo(() => {
    const set = new Set<string>();
    for (const e of remoteEntries) set.add(e.manifest.titleId);
    return set;
  }, [remoteEntries]);

  const handleBackupAction = (
    saves: Ps5SaveEntry[],
    explicitTargets?: { nas?: boolean; gdrive?: boolean; onedrive?: boolean }
  ) => {
    if (explicitTargets?.nas && !storageConfig.nas.host) {
      setConfigWarning('Bạn chưa cấu hình NAS trong phần Settings. Vui lòng cấu hình NAS trước khi Backup lên NAS!');
      return;
    }
    if (explicitTargets?.gdrive && !storageConfig.gdrive.accessToken && !storageConfig.gdrive.refreshToken) {
      setConfigWarning('Bạn chưa xác thực Google Drive trong phần Settings → Cloud. Vui lòng đăng nhập Google Drive trước!');
      return;
    }
    if (explicitTargets?.onedrive && !storageConfig.onedrive.accessToken && !storageConfig.onedrive.refreshToken) {
      setConfigWarning('Bạn chưa xác thực OneDrive trong phần Settings → Cloud. Vui lòng đăng nhập OneDrive trước!');
      return;
    }
    if (!explicitTargets && !hasConfiguredStore) {
      setConfigWarning('Bạn chưa cấu hình NAS hoặc Cloud (Google Drive / OneDrive) trong phần Settings. Vui lòng cấu hình nơi lưu trước khi Backup!');
      return;
    }
    if (saves.length === 0) return;

    // Check for duplicate slot names with different modified time
    const conflicts: Array<{ name: string; existingInfo: string; incomingInfo: string }> = [];
    for (const s of saves) {
      const existing = remoteEntries.find(
        (e) =>
          e.manifest.accountId === s.accountId &&
          e.manifest.titleId.toUpperCase() === s.titleId.toUpperCase() &&
          e.manifest.saveDir === s.saveDir
      );
      if (existing) {
        const ps5Time = s.mtime ? new Date(s.mtime).getTime() : 0;
        const bakTime = existing.manifest.createdAt ? new Date(existing.manifest.createdAt).getTime() : 0;
        if (Math.abs(ps5Time - bakTime) > 5000) {
          conflicts.push({
            name: `${s.titleId} / ${s.saveDir}`,
            existingInfo: `Store: ${formatDate(existing.manifest.createdAt)} (${formatBytes(existing.manifest.sizeBytes)})`,
            incomingInfo: `PS5: ${formatDate(s.mtime)}`,
          });
        }
      }
    }

    if (conflicts.length > 0) {
      setOverwriteConflict({
        mode: 'backup',
        conflicts,
        onConfirm: () => {
          setOverwriteConflict(null);
          onRunBackup(saves, explicitTargets);
        },
      });
      return;
    }

    onRunBackup(saves, explicitTargets);
  };

  const handleRestoreAction = (entries: RemoteBackupEntry[]) => {
    if (!hasConfiguredStore && rightStore !== 'local') {
      setConfigWarning('Bạn chưa cấu hình NAS hoặc Cloud trong phần Settings. Vui lòng cấu hình trước khi Restore!');
      return;
    }
    const dest = targetAccountId || ps5Users[0]?.id;
    if (!dest) {
      setConfigWarning('Chưa quét thấy máy PS5 đích! Hãy bấm nút Scan ở thanh trên cùng để kết nối PS5 trước khi Restore.');
      return;
    }
    if (entries.length === 0) return;

    // Check if target PS5 already has slots with same name but different modified time
    const conflicts: Array<{ name: string; existingInfo: string; incomingInfo: string }> = [];
    const ps5Saves = scanResult?.saves ?? [];
    for (const item of entries) {
      const m = item.manifest;
      const existing = ps5Saves.find(
        (s) =>
          s.accountId === dest &&
          s.titleId.toUpperCase() === m.titleId.toUpperCase() &&
          s.saveDir === m.saveDir
      );
      if (existing) {
        const ps5Time = existing.mtime ? new Date(existing.mtime).getTime() : 0;
        const bakTime = m.createdAt ? new Date(m.createdAt).getTime() : 0;
        if (Math.abs(ps5Time - bakTime) > 5000) {
          conflicts.push({
            name: `${m.titleId} / ${m.saveDir}`,
            existingInfo: `PS5 hiện tại: ${formatDate(existing.mtime)}`,
            incomingInfo: `Backup: ${formatDate(m.createdAt)} (${formatBytes(m.sizeBytes)})`,
          });
        }
      }
    }

    if (conflicts.length > 0) {
      setOverwriteConflict({
        mode: 'restore',
        conflicts,
        onConfirm: () => {
          setOverwriteConflict(null);
          onRunRestore(entries, dest);
        },
      });
      return;
    }

    onRunRestore(entries, dest);
  };

  const selectedLeftSaves = leftFiltered.filter((s) => leftSelectedIdxs.has(s.idx));
  const selectedRightEntries = rightFiltered.filter((e) => rightSelectedKeys.has(remoteKey(e)));

  return (
    <div className="flex-1 grid grid-cols-1 lg:grid-cols-2 min-h-0 divide-y lg:divide-y-0 lg:divide-x divide-white/10">
      {/* ═══════════════ LEFT PANEL: PS5 CONSOLE SAVES ═══════════════ */}
      <section className="flex flex-col min-h-0 bg-[#0b0b12]">
        <div className="p-3.5 border-b border-white/10 space-y-2.5 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-white">PS5 Saves</span>
              {/* Independent Left Panel User Selector with Avatar & Default Pin */}
              <div className="relative" onClick={(e) => e.stopPropagation()}>
                {(() => {
                  const activeLeftUser = ps5Users.find((u) => u.id === leftAccount);
                  const label = activeLeftUser ? activeLeftUser.name : `Tất cả (${ps5Users.length})`;
                  return (
                    <>
                      <button
                        type="button"
                        onClick={() => setLeftUserMenuOpen((v) => !v)}
                        className="bg-[#141422] border border-white/15 hover:border-indigo-500/60 rounded-lg px-2 py-1 text-xs font-mono text-slate-200 flex items-center gap-1.5 cursor-pointer"
                      >
                        <span className="relative w-5 h-5 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-[9px] font-bold text-white overflow-hidden shrink-0">
                          <span>{activeLeftUser ? activeLeftUser.name.slice(0, 2).toUpperCase() : '★'}</span>
                          {activeLeftUser && (
                            <img
                              src={`/api/avatars/${encodeURIComponent(activeLeftUser.id)}`}
                              alt={activeLeftUser.name}
                              className="absolute inset-0 w-full h-full object-cover"
                              onError={(e) => {
                                e.currentTarget.style.display = 'none';
                              }}
                            />
                          )}
                        </span>
                        <span>{label}</span>
                        {activeLeftUser && defaultUserId === activeLeftUser.id && (
                          <span className="text-amber-400 text-[10px]" title="User mặc định">★</span>
                        )}
                        <ChevronDown className="w-3 h-3 text-slate-400" />
                      </button>

                      {leftUserMenuOpen && (
                        <div className="absolute left-0 mt-1 w-60 bg-[#151524] border border-white/15 rounded-xl shadow-2xl py-1 z-40">
                          <button
                            type="button"
                            onClick={() => {
                              setLeftAccount('ALL');
                              setLeftUserMenuOpen(false);
                              onRefreshScan();
                            }}
                            className={`w-full px-3 py-2 text-left text-xs font-mono flex items-center gap-2 hover:bg-white/10 cursor-pointer ${
                              leftAccount === 'ALL' ? 'text-indigo-300 bg-indigo-500/10' : 'text-slate-200'
                            }`}
                          >
                            <span className="w-5 h-5 rounded-full bg-slate-700 flex items-center justify-center text-[9px] font-bold text-white">★</span>
                            <span>Tất cả tài khoản ({ps5Users.length})</span>
                          </button>

                          {ps5Users.map((u) => (
                            <div
                              key={u.id}
                              className={`px-3 py-2 text-xs font-mono flex items-center justify-between gap-2 hover:bg-white/10 ${
                                leftAccount === u.id ? 'text-indigo-300 bg-indigo-500/10' : 'text-slate-200'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setLeftAccount(u.id);
                                  setLeftUserMenuOpen(false);
                                  onRefreshScan();
                                }}
                                className="flex items-center gap-2 flex-1 text-left min-w-0 cursor-pointer"
                              >
                                <span className="relative w-5 h-5 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-[9px] font-bold text-white overflow-hidden shrink-0">
                                  <span>{u.name.slice(0, 2).toUpperCase()}</span>
                                  <img
                                    src={`/api/avatars/${encodeURIComponent(u.id)}`}
                                    alt={u.name}
                                    className="absolute inset-0 w-full h-full object-cover"
                                    onError={(e) => {
                                      e.currentTarget.style.display = 'none';
                                    }}
                                  />
                                </span>
                                <span className="truncate">{u.name}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  localStorage.setItem('ps5_default_user_id', u.id);
                                  setDefaultUserId(u.id);
                                  setLeftAccount(u.id);
                                  onLog(`Đã đặt ${u.name} làm tài khoản mặc định`);
                                }}
                                title="Đặt làm user mặc định khi mở web"
                                className={`text-xs px-1.5 py-0.5 rounded cursor-pointer ${
                                  defaultUserId === u.id
                                    ? 'text-amber-400'
                                    : 'text-slate-500 hover:text-amber-300'
                                }`}
                              >
                                ★
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
              <span className="text-xs font-mono text-slate-400">({leftGroups.length} games)</span>
            </div>
            <div className="flex items-center gap-1 bg-[#141422] p-0.5 rounded-lg border border-white/10">
              {(['PS5', 'PS4', 'ALL'] as const).map((pf) => (
                <button
                  key={pf}
                  type="button"
                  onClick={() => setLeftPlatform(pf)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                    leftPlatform === pf ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {pf}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={leftSearch}
                onChange={(e) => setLeftSearch(e.target.value)}
                placeholder="Tìm game trên PS5..."
                className="w-full bg-[#131320] border border-white/10 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <label className="flex items-center gap-1.5 text-xs text-slate-400 px-1 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={leftFiltered.length > 0 && selectedLeftSaves.length === leftFiltered.length}
                onChange={() => {
                  if (selectedLeftSaves.length === leftFiltered.length) setLeftSelectedIdxs(new Set());
                  else setLeftSelectedIdxs(new Set(leftFiltered.map((s) => s.idx)));
                }}
                className="w-3.5 h-3.5 accent-indigo-500"
              />
              ALL
            </label>

            <button
              type="button"
              onClick={() => handleBackupAction(selectedLeftSaves.length > 0 ? selectedLeftSaves : leftFiltered)}
              disabled={leftFiltered.length === 0}
              className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 disabled:opacity-40 text-amber-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <CloudUpload className="w-3.5 h-3.5" />
              {selectedLeftSaves.length > 0 ? `Backup (${selectedLeftSaves.length})` : 'Backup All'}
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-white/5">
          {!scanResult ? (
            <div className="p-10 text-center text-xs text-slate-500">
              Chưa kết nối PS5. Hãy bấm <strong>Scan</strong> (hoặc <strong>Demo</strong>) ở thanh trên cùng.
            </div>
          ) : leftGroups.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">Không có save nào phù hợp.</div>
          ) : (
            leftGroups.map((g) => {
              const isExp = leftExpanded.has(g.key);
              const allChecked = g.items.every((i) => leftSelectedIdxs.has(i.idx));
              const hasBackupOnRemote = backedUpTitleIds.has(g.titleId);

              return (
                <div key={g.key} className="relative">
                  <div
                    onClick={() =>
                      setLeftExpanded((prev) => {
                        const next = new Set(prev);
                        if (next.has(g.key)) next.delete(g.key);
                        else next.add(g.key);
                        return next;
                      })
                    }
                    className="px-4 py-2.5 hover:bg-white/5 cursor-pointer flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={allChecked}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => {
                          setLeftSelectedIdxs((prev) => {
                            const next = new Set(prev);
                            for (const item of g.items) {
                              if (allChecked) next.delete(item.idx);
                              else next.add(item.idx);
                            }
                            return next;
                          });
                        }}
                        className="w-3.5 h-3.5 accent-indigo-500 shrink-0"
                      />
                      {isExp ? (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300">
                            {g.platform}
                          </span>
                          <span className="text-xs font-semibold text-white truncate">
                            {g.gameTitle !== g.titleId ? `${g.titleId} • ${g.gameTitle}` : g.titleId}
                          </span>
                          {hasBackupOnRemote && (
                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                              ĐÃ CÓ BACKUP
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 text-[11px] text-slate-400 mt-0.5">
                          <span className="relative w-4 h-4 rounded-full bg-slate-700 flex items-center justify-center text-[8px] font-bold text-white overflow-hidden shrink-0">
                            <span>{g.accountName.slice(0, 2).toUpperCase()}</span>
                            <img
                              src={`/api/avatars/${encodeURIComponent(g.items[0].accountId)}`}
                              alt={g.accountName}
                              className="absolute inset-0 w-full h-full object-cover"
                              onError={(e) => {
                                e.currentTarget.style.display = 'none';
                              }}
                            />
                          </span>
                          <span>{g.accountName}</span>
                          <span>• {g.items.length} saves</span>
                          <span className="flex items-center gap-1 text-slate-500">
                            <Clock className="w-3 h-3" /> {formatDate(g.latestMtime)}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* 3-dot menu button */}
                    <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => setLeftMenuOpen(leftMenuOpen === g.key ? null : g.key)}
                        className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>

                      {leftMenuOpen === g.key && (
                        <div className="absolute right-0 mt-1 w-52 bg-[#161626] border border-white/15 rounded-xl shadow-2xl py-1 z-30 text-xs">
                          <button
                            type="button"
                            onClick={() => {
                              setLeftMenuOpen(null);
                              handleBackupAction(g.items, { nas: true });
                            }}
                            className="w-full px-3 py-2 text-left hover:bg-white/10 text-amber-300 flex items-center gap-2 cursor-pointer"
                          >
                            <HardDrive className="w-3.5 h-3.5" /> Backup NAS
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setLeftMenuOpen(null);
                              handleBackupAction(g.items, { gdrive: true });
                            }}
                            className="w-full px-3 py-2 text-left hover:bg-white/10 text-emerald-300 flex items-center gap-2 cursor-pointer"
                          >
                            <Cloud className="w-3.5 h-3.5" /> Backup Google Drive
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setLeftMenuOpen(null);
                              handleBackupAction(g.items, { onedrive: true });
                            }}
                            className="w-full px-3 py-2 text-left hover:bg-white/10 text-sky-300 flex items-center gap-2 cursor-pointer"
                          >
                            <Cloud className="w-3.5 h-3.5" /> Backup OneDrive
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setLeftMenuOpen(null);
                              onMountSave(g.items[0]);
                            }}
                            className="w-full px-3 py-2 text-left hover:bg-white/10 text-slate-200 flex items-center gap-2 cursor-pointer border-t border-white/10"
                          >
                            <FolderOpen className="w-3.5 h-3.5" /> Duyệt file (Mount)
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setLeftMenuOpen(null);
                              setConfirmDeleteSaves({
                                title: `${g.titleId} • ${g.gameTitle}`,
                                saves: g.items,
                              });
                            }}
                            className="w-full px-3 py-2 text-left hover:bg-rose-500/15 text-rose-400 flex items-center gap-2 cursor-pointer border-t border-white/10"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> Xóa save trên PS5
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {isExp && (
                    <div className="bg-[#08080f] border-t border-white/5 divide-y divide-white/5">
                      {g.items.map((save) => {
                        const slotBadge = classifySaveSlot(save.saveDir);
                        return (
                          <div
                            key={save.idx}
                            onClick={() => onMountSave(save)}
                            className="pl-11 pr-4 py-2 text-xs hover:bg-white/5 cursor-pointer flex items-center justify-between gap-2 text-slate-300"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={leftSelectedIdxs.has(save.idx)}
                                onClick={(e) => e.stopPropagation()}
                                onChange={() =>
                                  setLeftSelectedIdxs((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(save.idx)) next.delete(save.idx);
                                    else next.add(save.idx);
                                    return next;
                                  })
                                }
                                className="w-3.5 h-3.5 accent-indigo-500 shrink-0"
                              />
                              <span
                                className={`text-[9px] font-bold px-1.5 py-0.5 rounded border shrink-0 ${slotBadge.className}`}
                              >
                                {slotBadge.label}
                              </span>
                              <span className="font-mono truncate">{save.saveDir}</span>
                            </div>
                            <span className="text-[11px] text-slate-500 shrink-0">{formatDate(save.mtime)}</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* ═══════════════ RIGHT PANEL: NAS / CLOUD BACKUPS ═══════════════ */}
      <section className="flex flex-col min-h-0 bg-garlic-grid">
        <div className="p-3.5 border-b border-white/10 bg-[#0d0d16]/80 space-y-2.5 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-white flex items-center gap-1.5">
                {rightStore === 'nas' ? (
                  <HardDrive className="w-4 h-4 text-indigo-400" />
                ) : (
                  <Cloud className="w-4 h-4 text-sky-400" />
                )}
                Backups ({rightGroups.length} games)
              </span>
              <select
                value={rightStore}
                onChange={(e) => setRightStore(e.target.value as 'nas' | 'gdrive' | 'onedrive' | 'local')}
                className="bg-[#141422] border border-white/10 rounded-lg px-2 py-1 text-xs font-medium text-indigo-300"
              >
                <option value="nas">NAS</option>
                <option value="gdrive">Google Drive</option>
                <option value="onedrive">OneDrive</option>
                <option value="local">Local Cache</option>
              </select>
              <button
                type="button"
                onClick={() => scanRightStore(rightStore)}
                disabled={rightScanning}
                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 cursor-pointer"
                title="Quét lại danh sách backup"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${rightScanning ? 'animate-spin' : ''}`} />
              </button>
            </div>

            <div className="flex items-center gap-1 bg-[#141422] p-0.5 rounded-lg border border-white/10">
              {(['PS5', 'PS4', 'ALL'] as const).map((pf) => (
                <button
                  key={pf}
                  type="button"
                  onClick={() => setRightPlatform(pf)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                    rightPlatform === pf ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {pf}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[120px]">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={rightSearch}
                onChange={(e) => setRightSearch(e.target.value)}
                placeholder="Tìm game đã backup..."
                className="w-full bg-[#131320] border border-white/10 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
              />
            </div>

            {/* Independent Right Panel Source Account Filter (with Avatar) */}
            <div className="relative" onClick={(e) => e.stopPropagation()}>
              {(() => {
                const srcAcc = rightSourceAccounts.find((a) => a.id === rightSourceAccount);
                return (
                  <>
                    <button
                      type="button"
                      onClick={() => setRightSourceMenuOpen((v) => !v)}
                      className="bg-[#141422] border border-white/10 hover:border-indigo-500/50 rounded-lg px-2 py-1 text-xs text-slate-200 flex items-center gap-1.5 cursor-pointer"
                      title="Lọc bản backup theo tài khoản nguồn"
                    >
                      <span className="relative w-5 h-5 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-[9px] font-bold text-white overflow-hidden shrink-0">
                        <span>{srcAcc ? srcAcc.name.slice(0, 2).toUpperCase() : '★'}</span>
                        {srcAcc && (
                          <img
                            src={`/api/avatars/${encodeURIComponent(srcAcc.id)}`}
                            alt={srcAcc.name}
                            className="absolute inset-0 w-full h-full object-cover"
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                            }}
                          />
                        )}
                      </span>
                      <span>Nguồn: {srcAcc ? srcAcc.name : 'Tất cả'}</span>
                      <ChevronDown className="w-3 h-3 text-slate-400" />
                    </button>

                    {rightSourceMenuOpen && (
                      <div className="absolute right-0 mt-1 w-48 bg-[#151524] border border-white/15 rounded-xl shadow-2xl py-1 z-40">
                        {rightSourceAccounts.length === 0 ? (
                          <div className="px-3 py-2 text-xs text-slate-500">Chưa có tài khoản nguồn</div>
                        ) : (
                          rightSourceAccounts.map((a) => (
                            <button
                              key={a.id}
                              type="button"
                              onClick={() => {
                                setRightSourceAccount(a.id);
                                setRightSourceMenuOpen(false);
                                scanRightStore(rightStore);
                              }}
                              className={`w-full px-3 py-2 text-left text-xs font-mono flex items-center gap-2 hover:bg-white/10 cursor-pointer ${
                                rightSourceAccount === a.id ? 'text-indigo-300 bg-indigo-500/10' : 'text-slate-200'
                              }`}
                            >
                              <span className="relative w-5 h-5 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-[9px] font-bold text-white overflow-hidden shrink-0">
                                <span>{a.name.slice(0, 2).toUpperCase()}</span>
                                <img
                                  src={`/api/avatars/${encodeURIComponent(a.id)}`}
                                  alt={a.name}
                                  className="absolute inset-0 w-full h-full object-cover"
                                  onError={(e) => {
                                    e.currentTarget.style.display = 'none';
                                  }}
                                />
                              </span>
                              <span className="truncate">{a.name}</span>
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </>
                );
              })()}
            </div>

            {ps5Users.length > 0 && (
              <div className="relative" onClick={(e) => e.stopPropagation()}>
                {(() => {
                  const destUser = ps5Users.find((u) => u.id === targetAccountId) ?? ps5Users[0];
                  return (
                    <>
                      <button
                        type="button"
                        onClick={() => setTargetMenuOpen((v) => !v)}
                        className="bg-[#141422] border border-white/10 hover:border-emerald-500/50 rounded-lg px-2 py-1 text-xs text-slate-200 flex items-center gap-1.5 cursor-pointer"
                        title="Account PS5 đích nhận save khi Restore"
                      >
                        <span className="relative w-5 h-5 rounded-full bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center text-[9px] font-bold text-white overflow-hidden shrink-0">
                          <span>{destUser.name.slice(0, 2).toUpperCase()}</span>
                          <img
                            src={`/api/avatars/${encodeURIComponent(destUser.id)}`}
                            alt={destUser.name}
                            className="absolute inset-0 w-full h-full object-cover"
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                            }}
                          />
                        </span>
                        <span>Đích: {destUser.name}</span>
                        <ChevronDown className="w-3 h-3 text-slate-400" />
                      </button>

                      {targetMenuOpen && (
                        <div className="absolute right-0 mt-1 w-48 bg-[#151524] border border-white/15 rounded-xl shadow-2xl py-1 z-40">
                          {ps5Users.map((u) => (
                            <button
                              key={u.id}
                              type="button"
                              onClick={() => {
                                onChangeTargetAccount(u.id);
                                setTargetMenuOpen(false);
                              }}
                              className={`w-full px-3 py-2 text-left text-xs font-mono flex items-center gap-2 hover:bg-white/10 cursor-pointer ${
                                u.id === destUser.id ? 'text-emerald-300 bg-emerald-500/10' : 'text-slate-200'
                              }`}
                            >
                              <span className="relative w-5 h-5 rounded-full bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center text-[9px] font-bold text-white overflow-hidden shrink-0">
                                <span>{u.name.slice(0, 2).toUpperCase()}</span>
                                <img
                                  src={`/api/avatars/${encodeURIComponent(u.id)}`}
                                  alt={u.name}
                                  className="absolute inset-0 w-full h-full object-cover"
                                  onError={(e) => {
                                    e.currentTarget.style.display = 'none';
                                  }}
                                />
                              </span>
                              <span className="truncate">{u.name}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
            )}

            <button
              type="button"
              onClick={() =>
                handleRestoreAction(
                  selectedRightEntries.length > 0 ? selectedRightEntries : rightFiltered
                )
              }
              disabled={rightFiltered.length === 0}
              className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 disabled:opacity-40 text-emerald-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restore All
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-white/5">
          {rightScanning ? (
            <div className="p-12 flex flex-col items-center justify-center gap-2 text-slate-400 text-xs">
              <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
              <span>Đang quét save backup trên {rightStore.toUpperCase()}...</span>
            </div>
          ) : rightError ? (
            <div className="p-6 text-center space-y-3">
              <p className="text-xs text-rose-300">{rightError}</p>
              <button
                type="button"
                onClick={onOpenSettings}
                className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white cursor-pointer"
              >
                Mở Settings để cấu hình
              </button>
            </div>
          ) : rightGroups.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              Chưa có file save backup nào trên {rightStore.toUpperCase()}.
            </div>
          ) : (
            rightGroups.map((g) => {
              const isExp = rightExpanded.has(g.key);
              const selectedInGroup = g.items.filter((e) => rightSelectedKeys.has(remoteKey(e)));
              const allChecked = selectedInGroup.length === g.items.length;

              return (
                <div key={g.key} className="relative bg-[#0a0a12]/60">
                  <div
                    onClick={() =>
                      setRightExpanded((prev) => {
                        const next = new Set(prev);
                        if (next.has(g.key)) next.delete(g.key);
                        else next.add(g.key);
                        return next;
                      })
                    }
                    className="px-4 py-2.5 hover:bg-white/5 cursor-pointer flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={allChecked}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => {
                          setRightSelectedKeys((prev) => {
                            const next = new Set(prev);
                            for (const item of g.items) {
                              if (allChecked) next.delete(remoteKey(item));
                              else next.add(remoteKey(item));
                            }
                            return next;
                          });
                        }}
                        className="w-3.5 h-3.5 accent-emerald-500 shrink-0"
                      />
                      {isExp ? (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                            {g.platform}
                          </span>
                          <span className="text-xs font-semibold text-white truncate">
                            {g.titleId} • {g.gameTitle}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-[11px] text-slate-400 mt-0.5">
                          <span className="relative w-4 h-4 rounded-full bg-slate-700 flex items-center justify-center text-[8px] font-bold text-white overflow-hidden shrink-0">
                            <span>{g.accountName.slice(0, 2).toUpperCase()}</span>
                            <img
                              src={`/api/avatars/${encodeURIComponent(g.items[0].manifest.accountId)}`}
                              alt={g.accountName}
                              className="absolute inset-0 w-full h-full object-cover"
                              onError={(e) => {
                                e.currentTarget.style.display = 'none';
                              }}
                            />
                          </span>
                          <span>{g.accountName}</span>
                          <span className="text-emerald-300">
                            • {selectedInGroup.length}/{g.items.length} saves
                          </span>
                          <span>• {formatBytes(g.totalBytes)}</span>
                          <span className="text-slate-500">• {formatDate(g.latestAt)}</span>
                        </div>
                      </div>
                    </div>

                    {/* 3-dot menu button */}
                    <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => setRightMenuOpen(rightMenuOpen === g.key ? null : g.key)}
                        className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>

                      {rightMenuOpen === g.key && (
                        <div className="absolute right-0 mt-1 w-44 bg-[#161626] border border-white/15 rounded-xl shadow-2xl py-1 z-30 text-xs">
                          <button
                            type="button"
                            onClick={() => {
                              setRightMenuOpen(null);
                              handleRestoreAction(selectedInGroup.length > 0 ? selectedInGroup : g.items);
                            }}
                            className="w-full px-3 py-2 text-left hover:bg-white/10 text-emerald-300 flex items-center gap-2 cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" /> Restore
                          </button>
                          {rightStore === 'local' && (
                            <button
                              type="button"
                              onClick={async () => {
                                setRightMenuOpen(null);
                                for (const item of g.items) {
                                  await fetch(`/api/backups/${item.manifest.id}`, { method: 'DELETE' });
                                }
                                scanRightStore('local');
                              }}
                              className="w-full px-3 py-2 text-left hover:bg-white/10 text-rose-400 flex items-center gap-2 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" /> Delete backup
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {isExp && (
                    <div className="bg-[#07070c] border-t border-white/5 divide-y divide-white/5">
                      {g.items.map((item) => {
                        const key = remoteKey(item);
                        const checked = rightSelectedKeys.has(key);
                        const m = item.manifest;
                        const slotBadge = classifySaveSlot(m.saveDir);
                        return (
                          <label
                            key={key}
                            className="pl-11 pr-4 py-2 text-xs hover:bg-white/5 cursor-pointer flex items-center justify-between gap-2 text-slate-300"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setRightSelectedKeys((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(key)) next.delete(key);
                                    else next.add(key);
                                    return next;
                                  })
                                }
                                className="w-3.5 h-3.5 accent-emerald-500 shrink-0"
                              />
                              <span
                                className={`text-[9px] font-bold px-1.5 py-0.5 rounded border shrink-0 ${slotBadge.className}`}
                              >
                                {slotBadge.label}
                              </span>
                              <span className="font-mono truncate">{m.saveDir}</span>
                            </div>
                            <span className="text-[11px] font-mono text-slate-500 shrink-0">
                              {formatBytes(m.sizeBytes)} • {formatDate(m.createdAt)}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* CONFIRM DELETE PS5 SAVE DIALOG */}
      {confirmDeleteSaves && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#0e0e18] border border-rose-500/40 rounded-2xl p-6 space-y-4 shadow-2xl">
            <div className="flex items-center gap-3 text-rose-400">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h3 className="text-base font-bold text-white">Xác nhận xóa save trên PS5?</h3>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Bạn sắp xóa vĩnh viễn <strong className="text-rose-300">{confirmDeleteSaves.saves.length}</strong> save slot của{' '}
              <strong className="text-white">{confirmDeleteSaves.title}</strong> trực tiếp trên máy PS5. Hành động này không thể hoàn tác!
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deletingPs5}
                onClick={() => setConfirmDeleteSaves(null)}
                className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-medium cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={deletingPs5}
                onClick={async () => {
                  setDeletingPs5(true);
                  try {
                    await onDeletePs5Saves(confirmDeleteSaves.saves);
                    setConfirmDeleteSaves(null);
                  } finally {
                    setDeletingPs5(false);
                  }
                }}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> {deletingPs5 ? 'Đang xóa...' : 'Xóa vĩnh viễn'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* OVERWRITE CONFLICT WARNING DIALOG */}
      {overwriteConflict && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-[#0e0e18] border border-amber-500/40 rounded-2xl p-6 space-y-4 shadow-2xl">
            <div className="flex items-center gap-3 text-amber-300">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h3 className="text-base font-bold text-white">
                Cảnh báo ghi đè file trùng ({overwriteConflict.conflicts.length} save)
              </h3>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              {overwriteConflict.mode === 'backup'
                ? 'Các save sau đã có trên nơi lưu trữ nhưng khác thời gian/dữ liệu so với PS5. Bạn có muốn ghi đè lên bản cũ không? (Các file giống hệt sẽ tự động bỏ qua).'
                : 'Các save slot sau đã tồn tại trên PS5 đích nhưng khác thời gian chỉnh sửa. Bạn có muốn ghi đè lên save hiện tại trên PS5 không?'}
            </p>
            <div className="max-h-48 overflow-y-auto bg-[#090910] border border-white/10 rounded-xl divide-y divide-white/5">
              {overwriteConflict.conflicts.map((c, idx) => (
                <div key={idx} className="px-3 py-2 text-xs">
                  <div className="font-mono font-semibold text-white truncate">{c.name}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5 flex flex-wrap gap-3">
                    <span>{c.existingInfo}</span>
                    <span className="text-amber-300">→ {c.incomingInfo}</span>
                  </div>
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setOverwriteConflict(null)}
                className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-medium cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={overwriteConflict.onConfirm}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-xs font-semibold text-white cursor-pointer"
              >
                Ghi đè tất cả
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CONFIG REQUIRED DIALOG */}
      {configWarning && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#0e0e18] border border-amber-500/40 rounded-2xl p-6 space-y-4 shadow-2xl">
            <div className="flex items-center gap-3 text-amber-300">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h3 className="text-base font-bold text-white">Yêu cầu cấu hình trước</h3>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">{configWarning}</p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfigWarning(null)}
                className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-medium cursor-pointer"
              >
                Đóng
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfigWarning(null);
                  onOpenSettings();
                }}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
              >
                <Settings className="w-3.5 h-3.5" /> Đi tới Settings
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
