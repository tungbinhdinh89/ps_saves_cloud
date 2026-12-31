import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Cloud,
  Database,
  HardDrive,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
} from 'lucide-react';
import type { BackupManifest, Ps5User, SavePlatform, StorageConfig } from './types';

export interface RemoteBackupEntry {
  source: 'local' | 'nas' | 'gdrive' | 'onedrive';
  manifest: BackupManifest;
  remoteDir?: string;
  zipFileId?: string;
}

interface Props {
  storageConfig: StorageConfig;
  ps5Users: Ps5User[];
  targetAccountId: string;
  onChangeTargetAccount: (id: string) => void;
  onStartRestore: (entries: RemoteBackupEntry[], targetAccountId: string) => void;
  onLog: (msg: string, isError?: boolean) => void;
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(i === 0 ? 0 : 1)} ${sizes[i]}`;
}

function entryKey(e: RemoteBackupEntry): string {
  return `${e.manifest.accountId}:${e.manifest.titleId}:${e.manifest.saveDir}:${e.manifest.createdAt}:${e.remoteDir || e.zipFileId || e.manifest.id}`;
}

export default function RestoreCenter({
  storageConfig,
  ps5Users,
  targetAccountId,
  onChangeTargetAccount,
  onStartRestore,
  onLog,
}: Props) {
  const [selectedSource, setSelectedSource] = useState<'local' | 'nas' | 'gdrive' | 'onedrive' | null>(null);
  const [scanningSource, setScanningSource] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [entries, setEntries] = useState<RemoteBackupEntry[]>([]);

  const [accountFilter, setAccountFilter] = useState<string>('ALL');
  const [platformFilter, setPlatformFilter] = useState<'ALL' | SavePlatform>('ALL');
  const [search, setSearch] = useState('');
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [expandedGames, setExpandedGames] = useState<Set<string>>(new Set());

  const scanSource = async (src: 'local' | 'nas' | 'gdrive' | 'onedrive') => {
    setSelectedSource(src);
    setScanningSource(true);
    setScanError(null);
    setExpandedGames(new Set());
    onLog(`Scanning backups from ${src.toUpperCase()}...`);
    try {
      const res = await fetch('/api/restore/scan-source', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: src }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Failed to scan ${src}`);
      const list = (data.entries ?? []) as RemoteBackupEntry[];
      setEntries(list);
      // Select all save files of all games by default
      setSelectedKeys(new Set(list.map(entryKey)));
      setAccountFilter('ALL');
      onLog(`Found ${list.length} backups on ${src.toUpperCase()}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setScanError(msg);
      setEntries([]);
      setSelectedKeys(new Set());
      onLog(`Restore scan error (${src}): ${msg}`, true);
    } finally {
      setScanningSource(false);
    }
  };

  const accounts = useMemo(() => {
    const map = new Map<string, string>();
    for (const e of entries) map.set(e.manifest.accountId, e.manifest.accountName);
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [entries]);

  const filtered = useMemo(() => {
    return entries.filter((e) => {
      if (accountFilter !== 'ALL' && e.manifest.accountId !== accountFilter) return false;
      if (platformFilter !== 'ALL' && e.manifest.platform !== platformFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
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
  }, [entries, accountFilter, platformFilter, search]);

  // Group filtered saves by game (accountId + platform + titleId)
  const gameGroups = useMemo(() => {
    const map = new Map<
      string,
      {
        groupKey: string;
        platform: SavePlatform;
        titleId: string;
        gameTitle: string;
        accountName: string;
        totalBytes: number;
        latestAt: string;
        items: RemoteBackupEntry[];
      }
    >();

    for (const item of filtered) {
      const m = item.manifest;
      const gKey = `${m.accountId}:${m.platform}:${m.titleId}`;
      const existing = map.get(gKey);
      if (!existing) {
        map.set(gKey, {
          groupKey: gKey,
          platform: m.platform,
          titleId: m.titleId,
          gameTitle: m.gameTitle,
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
  }, [filtered]);

  const selectedFiltered = useMemo(
    () => filtered.filter((e) => selectedKeys.has(entryKey(e))),
    [filtered, selectedKeys]
  );

  const toggleAll = () => {
    if (selectedFiltered.length === filtered.length && filtered.length > 0) {
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        for (const e of filtered) next.delete(entryKey(e));
        return next;
      });
    } else {
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        for (const e of filtered) next.add(entryKey(e));
        return next;
      });
    }
  };

  const triggerRestore = (list: RemoteBackupEntry[]) => {
    const dest = targetAccountId || ps5Users[0]?.id;
    if (!dest) {
      setScanError('Vui lòng bấm Scan PS5 ở thanh trên cùng trước để chọn tài khoản PS5 đích nhận save!');
      return;
    }
    onStartRestore(list, dest);
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Step 1: Choose Restore Source */}
      <div>
        <h2 className="text-base font-bold text-white mb-1">1. Chọn nguồn Restore</h2>
        <p className="text-xs text-slate-400 mb-3">
          Chọn nơi bạn đã lưu file backup (NAS, Google Drive, OneDrive hoặc máy hiện tại) để quét danh sách game.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() => scanSource('nas')}
            className={`p-4 rounded-2xl border text-left transition flex items-center gap-3 cursor-pointer ${
              selectedSource === 'nas'
                ? 'bg-indigo-950/40 border-indigo-500'
                : 'bg-[#0e0e18]/90 border-white/10 hover:border-white/20'
            }`}
          >
            <HardDrive className="w-6 h-6 text-indigo-400 shrink-0" />
            <div className="min-w-0">
              <div className="font-semibold text-sm text-white">NAS</div>
              <div className="text-[11px] font-mono text-slate-400 truncate">
                {storageConfig.nas.host ? `${storageConfig.nas.host}/${storageConfig.nas.shareName}` : 'Chưa cấu hình'}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => scanSource('gdrive')}
            className={`p-4 rounded-2xl border text-left transition flex items-center gap-3 cursor-pointer ${
              selectedSource === 'gdrive'
                ? 'bg-emerald-950/40 border-emerald-500'
                : 'bg-[#0e0e18]/90 border-white/10 hover:border-white/20'
            }`}
          >
            <Cloud className="w-6 h-6 text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <div className="font-semibold text-sm text-white">Google Drive</div>
              <div className="text-[11px] text-slate-400 truncate">
                {storageConfig.gdrive.accountEmail || 'Chưa xác thực'}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => scanSource('onedrive')}
            className={`p-4 rounded-2xl border text-left transition flex items-center gap-3 cursor-pointer ${
              selectedSource === 'onedrive'
                ? 'bg-sky-950/40 border-sky-500'
                : 'bg-[#0e0e18]/90 border-white/10 hover:border-white/20'
            }`}
          >
            <Cloud className="w-6 h-6 text-sky-400 shrink-0" />
            <div className="min-w-0">
              <div className="font-semibold text-sm text-white">OneDrive</div>
              <div className="text-[11px] text-slate-400 truncate">
                {storageConfig.onedrive.accountEmail || 'Chưa xác thực'}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => scanSource('local')}
            className={`p-4 rounded-2xl border text-left transition flex items-center gap-3 cursor-pointer ${
              selectedSource === 'local'
                ? 'bg-amber-950/30 border-amber-500'
                : 'bg-[#0e0e18]/90 border-white/10 hover:border-white/20'
            }`}
          >
            <Database className="w-6 h-6 text-amber-400 shrink-0" />
            <div className="min-w-0">
              <div className="font-semibold text-sm text-white">Local Cache</div>
              <div className="text-[11px] text-slate-400 truncate">Lưu trên máy chủ này</div>
            </div>
          </button>
        </div>
      </div>

      {scanError && (
        <div className="p-3.5 rounded-xl bg-rose-950/50 border border-rose-700/50 text-rose-300 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{scanError}</span>
        </div>
      )}

      {scanningSource && (
        <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-400">
          <Loader2 className="w-7 h-7 animate-spin text-indigo-400" />
          <p className="text-sm">Đang quét thư mục backup trên {selectedSource?.toUpperCase()}...</p>
        </div>
      )}

      {/* Step 2: Grouped by Game */}
      {selectedSource && !scanningSource && (
        <div className="space-y-4">
          <div className="bg-[#0e0e18]/95 border border-white/10 rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => scanSource(selectedSource)}
                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 cursor-pointer"
                title="Quét lại"
              >
                <RefreshCw className="w-4 h-4" />
              </button>

              <select
                value={accountFilter}
                onChange={(e) => setAccountFilter(e.target.value)}
                className="bg-[#141422] border border-white/10 rounded-lg px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">Tất cả tài khoản ({gameGroups.length} games)</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>

              <select
                value={platformFilter}
                onChange={(e) => setPlatformFilter(e.target.value as 'ALL' | SavePlatform)}
                className="bg-[#141422] border border-white/10 rounded-lg px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">PS4 &amp; PS5</option>
                <option value="PS5">Chỉ PS5</option>
                <option value="PS4">Chỉ PS4</option>
              </select>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Tìm game / Title ID..."
                  className="bg-[#141422] border border-white/10 rounded-lg pl-8 pr-3 py-1.5 text-xs w-44"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-2 bg-[#141422] border border-white/10 rounded-lg px-2.5 py-1.5 text-xs">
                <span className="text-slate-400">Account PS5 đích:</span>
                {ps5Users.length > 0 ? (
                  <select
                    value={targetAccountId}
                    onChange={(e) => onChangeTargetAccount(e.target.value)}
                    className="bg-transparent text-white focus:outline-none"
                  >
                    {ps5Users.map((u) => (
                      <option key={u.id} value={u.id} className="bg-[#0e0e18]">
                        {u.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-amber-400">Hãy Scan PS5 trước</span>
                )}
              </div>

              <label className="flex items-center gap-1.5 text-xs text-slate-300 px-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={filtered.length > 0 && selectedFiltered.length === filtered.length}
                  onChange={toggleAll}
                  className="w-3.5 h-3.5 accent-emerald-500"
                />
                Chọn tất cả
              </label>

              <button
                type="button"
                onClick={() => triggerRestore(selectedFiltered)}
                disabled={selectedFiltered.length === 0}
                className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Restore đã chọn ({selectedFiltered.length})
              </button>

              <button
                type="button"
                onClick={() => triggerRestore(filtered)}
                disabled={filtered.length === 0}
                className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Restore Toàn Bộ ({filtered.length})
              </button>
            </div>
          </div>

          {gameGroups.length === 0 ? (
            <div className="p-10 text-center bg-[#0e0e18]/60 border border-dashed border-white/10 rounded-2xl text-xs text-slate-400">
              Không tìm thấy file save backup nào trong nguồn <strong>{selectedSource.toUpperCase()}</strong>.
            </div>
          ) : (
            <div className="space-y-3">
              {gameGroups.map((group) => {
                const isExpanded = expandedGames.has(group.groupKey);
                const selectedInGroup = group.items.filter((e) => selectedKeys.has(entryKey(e)));
                const allGroupSelected = selectedInGroup.length === group.items.length;

                return (
                  <div
                    key={group.groupKey}
                    className="bg-[#0e0e18]/95 border border-white/10 rounded-2xl overflow-hidden"
                  >
                    {/* Game Header Row */}
                    <div
                      onClick={() =>
                        setExpandedGames((prev) => {
                          const next = new Set(prev);
                          if (next.has(group.groupKey)) next.delete(group.groupKey);
                          else next.add(group.groupKey);
                          return next;
                        })
                      }
                      className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-4 hover:bg-white/5 cursor-pointer transition"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <input
                          type="checkbox"
                          checked={allGroupSelected}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => {
                            setSelectedKeys((prev) => {
                              const next = new Set(prev);
                              for (const item of group.items) {
                                if (allGroupSelected) next.delete(entryKey(item));
                                else next.add(entryKey(item));
                              }
                              return next;
                            });
                          }}
                          className="w-4 h-4 accent-emerald-500 shrink-0"
                        />
                        {isExpanded ? (
                          <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300">
                              {group.platform}
                            </span>
                            <span className="text-xs font-mono text-slate-400">{group.titleId}</span>
                            <h3 className="font-semibold text-sm text-white truncate">{group.gameTitle}</h3>
                          </div>
                          <p className="text-xs text-slate-400 mt-0.5">
                            Account: <span className="text-slate-200">{group.accountName}</span> •{' '}
                            <span className="text-emerald-300 font-medium">
                              {selectedInGroup.length}/{group.items.length} save đã chọn
                            </span>{' '}
                            • {formatBytes(group.totalBytes)} •{' '}
                            {new Date(group.latestAt).toLocaleString('vi-VN')}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <span className="text-[11px] text-slate-500 hidden sm:inline">
                          {isExpanded ? 'Thu gọn' : 'Click để chọn từng save'}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            triggerRestore(selectedInGroup.length > 0 ? selectedInGroup : group.items);
                          }}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> Restore game này ({selectedInGroup.length})
                        </button>
                      </div>
                    </div>

                    {/* Expanded Save Slots inside this Game */}
                    {isExpanded && (
                      <div className="bg-[#090910] border-t border-white/10 divide-y divide-white/5">
                        {group.items.map((item) => {
                          const key = entryKey(item);
                          const checked = selectedKeys.has(key);
                          const m = item.manifest;
                          return (
                            <label
                              key={key}
                              className="pl-12 pr-4 py-2.5 flex items-center justify-between gap-4 hover:bg-white/5 cursor-pointer text-xs"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setSelectedKeys((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(key)) next.delete(key);
                                      else next.add(key);
                                      return next;
                                    })
                                  }
                                  className="w-3.5 h-3.5 accent-emerald-500 shrink-0"
                                />
                                <span className="font-mono text-slate-200 truncate">{m.saveDir}</span>
                              </div>
                              <div className="flex items-center gap-4 text-slate-400 font-mono shrink-0">
                                <span>{formatBytes(m.sizeBytes)}</span>
                                <span>{new Date(m.createdAt).toLocaleString('vi-VN')}</span>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
