import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Cloud,
  CloudUpload,
  Download,
  File as FileIcon,
  FolderOpen,
  Gamepad2,
  Loader2,
  MoreVertical,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  Terminal,
  Trash2,
} from 'lucide-react';
import StorageSettings from './StorageSettings';
import DualPaneSync from './DualPaneSync';
import type {
  BackupManifest,
  JobProgress,
  Ps5SaveEntry,
  SavePlatform,
  ScanResult,
  StorageConfig,
} from './types';
import RestoreCenter, { type RemoteBackupEntry } from './RestoreCenter';

interface MountedFile {
  name: string;
  size: number;
}

type NavTab = 'browse' | 'decrypt' | 'encrypt' | 'resign' | 'import' | 'backups' | 'restore' | 'settings';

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
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('browse');

  // PS5 Connection
  const [ps5Ip, setPs5Ip] = useState('192.168.1.20');
  const [ps5Port, setPs5Port] = useState(8089);
  const [isMock, setIsMock] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);

  // Account & Sidebar Filters
  const [selectedAccount, setSelectedAccount] = useState<string>('ALL');
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [platformFilter, setPlatformFilter] = useState<SavePlatform | 'ALL'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedTitles, setExpandedTitles] = useState<Set<string>>(new Set());
  const [selectedSaveIdxs, setSelectedSaveIdxs] = useState<Set<number>>(new Set());

  // Mounted Save Browser (Right Pane)
  const [mountedSave, setMountedSave] = useState<Ps5SaveEntry | null>(null);
  const [mountMeta, setMountMeta] = useState<{ mountPoint?: string; accountIdHex?: string; mountedAt: number }>({
    mountedAt: 0,
  });
  const [mountedFiles, setMountedFiles] = useState<MountedFile[]>([]);
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set());
  const [mounting, setMounting] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  // Backups & Restore
  const [backups, setBackups] = useState<BackupManifest[]>([]);
  const [backupAccountFilter, setBackupAccountFilter] = useState<string>('ALL');
  const [selectedBackupIds, setSelectedBackupIds] = useState<Set<string>>(new Set());
  const [targetAccountId, setTargetAccountId] = useState<string>('');

  // Settings
  const [storageConfig, setStorageConfig] = useState<StorageConfig>({
    localBackupDir: '',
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

  // Terminal Logs & Active Job
  const [terminalLogs, setTerminalLogs] = useState<Array<{ ts: string; text: string; isError?: boolean }>>([
    { ts: new Date().toTimeString().slice(0, 8), text: 'Ready. Enter PS5 IP and click Scan (or Demo).' },
  ]);
  const [terminalExpanded, setTerminalExpanded] = useState(true);
  const [terminalHeight, setTerminalHeight] = useState(120);
  const terminalEndRef = React.useRef<HTMLDivElement | null>(null);
  const [activeJob, setActiveJob] = useState<JobProgress | null>(null);
  const [jobPopupOpen, setJobPopupOpen] = useState(false);
  const [jobHistoryLines, setJobHistoryLines] = useState<string[]>([]);

  useEffect(() => {
    terminalEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [terminalLogs]);

  const startResizeTerminal = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = terminalHeight;
    const onMove = (ev: MouseEvent) => {
      const next = Math.min(480, Math.max(64, startH + (startY - ev.clientY)));
      setTerminalHeight(next);
      setTerminalExpanded(true);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };
  const [nowTick, setNowTick] = useState<number>(Date.now());

  // Backup Target Selection Modal
  const [backupModalSaves, setBackupModalSaves] = useState<Ps5SaveEntry[] | null>(null);
  const [targetNas, setTargetNas] = useState(true);
  const [targetGdrive, setTargetGdrive] = useState(false);
  const [targetOnedrive, setTargetOnedrive] = useState(false);
  const [skipUnchanged, setSkipUnchanged] = useState(true);

  const pushLog = (text: string, isError = false) => {
    const ts = new Date().toTimeString().slice(0, 8);
    setTerminalLogs((prev) => [...prev.slice(-40), { ts, text, isError }]);
  };
  const setTerminalMsg = (text: string) => pushLog(text, text.startsWith('Error') || text.includes('failed'));

  const loadBackups = async () => {
    const res = await fetch('/api/backups');
    if (res.ok) {
      const data = await res.json();
      setBackups(data.backups ?? []);
    }
  };

  const loadSettings = async () => {
    const res = await fetch('/api/settings/storage');
    if (res.ok) {
      const data = await res.json();
      if (data.config) setStorageConfig(data.config);
    }
  };

  useEffect(() => {
    loadBackups();
    loadSettings();
    // Auto-scan PS5 on web load
    handleScan(false, true);
  }, []);

  useEffect(() => {
    if (!activeJob || activeJob.status !== 'running') return;
    const tickTimer = setInterval(() => setNowTick(Date.now()), 1000);
    const timer = setInterval(async () => {
      const res = await fetch(`/api/jobs/${activeJob.id}`);
      if (res.ok) {
        const data = await res.json();
        setActiveJob(data.job);
        setTerminalMsg(data.job.message);
        const line = data.job.currentFile ? `${data.job.message} [${data.job.currentFile}]` : data.job.message;
        setJobHistoryLines((prev) => (prev[prev.length - 1] === line ? prev : [...prev.slice(-60), line]));
        if (data.job.status !== 'running') {
          if (data.job.errors?.length > 0) {
            pushLog(`Error: ${data.job.errors[0]}`, true);
          }
          loadBackups();
        }
      }
    }, 700);
    return () => {
      clearInterval(timer);
      clearInterval(tickTimer);
    };
  }, [activeJob]);

  const handleScan = async (useMockMode = isMock, silentError = false) => {
    setScanning(true);
    setScanError(null);
    setTerminalMsg(`Scanning ${useMockMode ? 'Mock PS5' : `${ps5Ip}:${ps5Port}`}...`);
    try {
      const res = await fetch('/api/ps5/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ip: ps5Ip, port: ps5Port, isMock: useMockMode }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Scan failed');
      setScanResult(data);
      setIsMock(Boolean(data.isMock));
      setMountedSave(null);
      setMountedFiles([]);
      setSelectedSaveIdxs(new Set());
      if (data.users?.length > 0) {
        const savedDefault = localStorage.getItem('ps5_default_user_id');
        const defUser = savedDefault && data.users.find((u: { id: string }) => u.id === savedDefault);
        const chosenId = defUser ? defUser.id : data.users[0].id;
        setSelectedAccount(chosenId);
        setTargetAccountId(chosenId);
      } else {
        setSelectedAccount('ALL');
      }
      setTerminalMsg(`Loaded ${data.saves?.length ?? 0} saves across ${data.users?.length ?? 0} accounts`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!silentError) setScanError(msg);
      setTerminalMsg(`Error: ${msg}`);
    } finally {
      setScanning(false);
    }
  };

  const filteredSaves = useMemo(() => {
    if (!scanResult) return [];
    return scanResult.saves.filter((s) => {
      if (selectedAccount !== 'ALL' && s.accountId !== selectedAccount) return false;
      if (platformFilter !== 'ALL' && s.platform !== platformFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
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
  }, [scanResult, selectedAccount, platformFilter, searchQuery]);

  // Group saves by titleId (like GarlicSaveMgr left sidebar)
  const groupedSaves = useMemo(() => {
    const groups = new Map<string, { titleId: string; gameTitle: string; latestMtime?: string; items: Ps5SaveEntry[] }>();
    for (const s of filteredSaves) {
      const existing = groups.get(s.titleId);
      if (!existing) {
        groups.set(s.titleId, {
          titleId: s.titleId,
          gameTitle: s.gameTitle,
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
    return Array.from(groups.values());
  }, [filteredSaves]);

  const recentlyModified = useMemo(() => {
    return [...filteredSaves]
      .sort((a, b) => (b.mtime ?? '').localeCompare(a.mtime ?? ''))
      .slice(0, 6);
  }, [filteredSaves]);

  const backedUpKeys = useMemo(() => {
    const set = new Set<string>();
    for (const b of backups) {
      set.add(`${b.accountId}:${b.titleId}:${b.saveDir}`);
    }
    return set;
  }, [backups]);

  const mountAndBrowse = async (save: Ps5SaveEntry) => {
    setMounting(true);
    pushLog(`Mounting ${save.titleId}/${save.saveDir} ...`);
    try {
      const res = await fetch('/api/ps5/mount', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ip: scanResult?.consoleIp ?? ps5Ip,
          port: scanResult?.consolePort ?? ps5Port,
          isMock: scanResult?.isMock ?? isMock,
          idx: save.idx,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Mount failed');
      setMountedSave(save);
      setMountMeta({
        mountPoint: data.mountPoint ?? '/data/mount_sd',
        accountIdHex: data.accountIdHex ?? save.accountId,
        mountedAt: Date.now(),
      });
      setMountedFiles(data.files ?? []);
      setExpandedFolders(new Set());
      pushLog(
        `Mounted ${save.titleId} ${save.gameTitle} [${data.accountIdHex ?? save.accountId}]`
      );
    } catch (err) {
      pushLog(`Mount error: ${err instanceof Error ? err.message : String(err)}`, true);
    } finally {
      setMounting(false);
    }
  };

  const unmountCurrent = async () => {
    setMountedSave(null);
    setMountedFiles([]);
    try {
      await fetch('/api/ps5/unmount', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ip: scanResult?.consoleIp ?? ps5Ip,
          port: scanResult?.consolePort ?? ps5Port,
          isMock: scanResult?.isMock ?? isMock,
        }),
      });
      setTerminalMsg('Unmounted save');
    } catch {
      setTerminalMsg('Closed mounted save view');
    }
  };

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || !mountedSave) return;
    for (const file of Array.from(fileList)) {
      setTerminalMsg(`Uploading ${file.name} into ${mountedSave.titleId}...`);
      const buf = await file.arrayBuffer();
      const params = new URLSearchParams({
        ip: scanResult?.consoleIp ?? ps5Ip,
        port: String(scanResult?.consolePort ?? ps5Port),
        isMock: String(scanResult?.isMock ?? isMock),
        name: file.name,
      });
      const res = await fetch(`/api/ps5/upload-file?${params.toString()}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: buf,
      });
      if (!res.ok) {
        setTerminalMsg(`Upload failed for ${file.name}`);
      } else {
        setTerminalMsg(`Uploaded ${file.name} (${formatBytes(file.size)})`);
      }
    }
    await mountAndBrowse(mountedSave);
  };

  const deletePs5Saves = async (saves: Ps5SaveEntry[]) => {
    if (saves.length === 0) return;
    pushLog(`Deleting ${saves.length} save slots on PS5...`);
    const res = await fetch('/api/ps5/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ip: scanResult?.consoleIp ?? ps5Ip,
        port: scanResult?.consolePort ?? ps5Port,
        isMock: scanResult?.isMock ?? isMock,
        idxs: saves.map((s) => s.idx),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      pushLog(`Delete failed: ${data.error || 'Unknown error'}`, true);
      return;
    }
    pushLog(`Deleted ${data.deleted} save slots on PS5. Re-scanning...`);
    await handleScan(scanResult?.isMock ?? isMock);
  };

  const runDirectBackup = async (
    saves: Ps5SaveEntry[],
    explicitTargets?: { nas?: boolean; gdrive?: boolean; onedrive?: boolean }
  ) => {
    if (saves.length === 0) return;
    const defaultTargets = storageConfig.autoSync?.targets;
    const useNas = explicitTargets
      ? Boolean(explicitTargets.nas)
      : defaultTargets
        ? Boolean(defaultTargets.nas)
        : Boolean(storageConfig.nas.host && storageConfig.nas.enabled);
    const useGdrive = explicitTargets
      ? Boolean(explicitTargets.gdrive)
      : Boolean(defaultTargets?.gdrive) &&
        Boolean(storageConfig.gdrive.accessToken || storageConfig.gdrive.refreshToken);
    const useOnedrive = explicitTargets
      ? Boolean(explicitTargets.onedrive)
      : Boolean(defaultTargets?.onedrive) &&
        Boolean(storageConfig.onedrive.accessToken || storageConfig.onedrive.refreshToken);

    const res = await fetch('/api/backups/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ip: scanResult?.consoleIp ?? ps5Ip,
        port: scanResult?.consolePort ?? ps5Port,
        isMock: scanResult?.isMock ?? isMock,
        saves,
        skipUnchanged: true,
        targets: {
          nas: useNas,
          gdrive: useGdrive,
          onedrive: useOnedrive,
        },
      }),
    });
    const data = await res.json();
    if (res.ok && data.job) {
      setNowTick(Date.now());
      setActiveJob(data.job);
      setJobHistoryLines([data.job.message]);
      setJobPopupOpen(true);
    }
  };

  const startBackup = (saves: Ps5SaveEntry[]) => {
    if (saves.length === 0) return;
    setTargetNas(Boolean(storageConfig.nas.host));
    setTargetGdrive(Boolean(storageConfig.gdrive.accessToken || storageConfig.gdrive.refreshToken));
    setTargetOnedrive(Boolean(storageConfig.onedrive.accessToken || storageConfig.onedrive.refreshToken));
    setBackupModalSaves(saves);
  };

  const confirmStartBackup = async () => {
    if (!backupModalSaves || backupModalSaves.length === 0) return;
    const saves = backupModalSaves;
    setBackupModalSaves(null);
    const res = await fetch('/api/backups/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ip: scanResult?.consoleIp ?? ps5Ip,
        port: scanResult?.consolePort ?? ps5Port,
        isMock: scanResult?.isMock ?? isMock,
        saves,
        skipUnchanged,
        targets: {
          nas: targetNas,
          gdrive: targetGdrive,
          onedrive: targetOnedrive,
        },
      }),
    });
    const data = await res.json();
    if (res.ok && data.job) {
      setNowTick(Date.now());
      setActiveJob(data.job);
      setJobHistoryLines([data.job.message]);
      setJobPopupOpen(true);
    }
  };

  const startRestore = async (itemsToRestore: BackupManifest[], destAccId?: string) => {
    if (itemsToRestore.length === 0) return;
    const destAccount = destAccId || targetAccountId || scanResult?.users[0]?.id;
    if (!destAccount) {
      setTerminalMsg('Please scan target PS5 first to select destination account');
      return;
    }
    const res = await fetch('/api/restore/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ip: scanResult?.consoleIp ?? ps5Ip,
        port: scanResult?.consolePort ?? ps5Port,
        isMock: scanResult?.isMock ?? isMock,
        items: itemsToRestore.map((b) => ({
          backupId: b.id,
          targetAccountId: destAccount,
        })),
      }),
    });
    const data = await res.json();
    if (res.ok && data.job) {
      setActiveJob(data.job);
    }
  };

  const startRemoteRestore = async (entries: RemoteBackupEntry[], destAccId: string) => {
    if (entries.length === 0) return;
    const res = await fetch('/api/restore/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ip: scanResult?.consoleIp ?? ps5Ip,
        port: scanResult?.consolePort ?? ps5Port,
        isMock: scanResult?.isMock ?? isMock,
        items: entries.map((e) => ({
          backupId: e.manifest.id,
          targetAccountId: destAccId,
          source: e.source,
          remoteDir: e.remoteDir,
          zipFileId: e.zipFileId,
          manifest: e.manifest,
        })),
      }),
    });
    const data = await res.json();
    if (res.ok && data.job) {
      setNowTick(Date.now());
      setActiveJob(data.job);
      setJobHistoryLines([data.job.message]);
      setJobPopupOpen(true);
    }
  };

  const toggleAllSelect = () => {
    if (selectedSaveIdxs.size === filteredSaves.length && filteredSaves.length > 0) {
      setSelectedSaveIdxs(new Set());
    } else {
      setSelectedSaveIdxs(new Set(filteredSaves.map((s) => s.idx)));
    }
  };

  const toggleGroupExpand = (titleId: string) => {
    setExpandedTitles((prev) => {
      const next = new Set(prev);
      if (next.has(titleId)) next.delete(titleId);
      else next.add(titleId);
      return next;
    });
  };

  const backupAccounts = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of backups) map.set(b.accountId, b.accountName);
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [backups]);

  const filteredBackups = useMemo(() => {
    return backups.filter((b) => backupAccountFilter === 'ALL' || b.accountId === backupAccountFilter);
  }, [backups, backupAccountFilter]);

  return (
    <div className="h-screen flex flex-col bg-[#08080e] text-slate-100 overflow-hidden select-none">
      {/* TOP BAR (GarlicSaveMgr style) */}
      <header className="h-13 shrink-0 border-b border-white/10 bg-[#0d0d16] px-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="w-7 h-7 rounded-lg bg-indigo-500/20 border border-indigo-400/40 flex items-center justify-center text-indigo-300">
              <Gamepad2 className="w-4 h-4" />
            </div>
            <span className="font-mono font-bold tracking-wider text-sm text-white">PS5SAVECLOUD</span>
          </div>

          {/* Account Dropdown with User Avatar */}
          <div className="relative">
            {(() => {
              const activeUser = scanResult?.users.find((u) => u.id === selectedAccount);
              const displayName = activeUser ? activeUser.name : `All Accounts (${scanResult?.users.length ?? 0})`;
              const initials = displayName.slice(0, 2).toUpperCase();
              return (
                <>
                  <button
                    type="button"
                    onClick={() => setAccountMenuOpen((v) => !v)}
                    className="bg-[#151524] border border-white/15 hover:border-indigo-500/60 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-200 flex items-center gap-2 cursor-pointer"
                  >
                    <span className="relative w-6 h-6 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-[10px] font-bold text-white overflow-hidden shrink-0">
                      <span>{initials}</span>
                      {activeUser && scanResult && !scanResult.isMock ? (
                        <img
                          src={`/api/ps5/user-avatar?ip=${encodeURIComponent(scanResult.consoleIp)}&port=${scanResult.consolePort}&uid=${encodeURIComponent(activeUser.id)}`}
                          alt={activeUser.name}
                          className="absolute inset-0 w-full h-full object-cover"
                          onError={(e) => {
                            e.currentTarget.style.display = 'none';
                          }}
                        />
                      ) : null}
                    </span>
                    <span>{displayName}</span>
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                  </button>

                  {accountMenuOpen && (
                    <div className="absolute left-0 mt-1.5 w-56 bg-[#151524] border border-white/15 rounded-xl shadow-2xl py-1 z-40">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedAccount('ALL');
                          setAccountMenuOpen(false);
                        }}
                        className={`w-full px-3 py-2 text-left text-xs font-mono flex items-center gap-2.5 hover:bg-white/10 cursor-pointer ${
                          selectedAccount === 'ALL' ? 'text-indigo-300 bg-indigo-500/10' : 'text-slate-200'
                        }`}
                      >
                        <span className="w-5 h-5 rounded-full bg-slate-700 flex items-center justify-center text-[10px] font-bold text-white shrink-0">
                          ★
                        </span>
                        <span>All Accounts ({scanResult?.users.length ?? 0})</span>
                      </button>

                      {scanResult?.users.map((u) => (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => {
                            setSelectedAccount(u.id);
                            setAccountMenuOpen(false);
                          }}
                          className={`w-full px-3 py-2 text-left text-xs font-mono flex items-center gap-2.5 hover:bg-white/10 cursor-pointer ${
                            selectedAccount === u.id ? 'text-indigo-300 bg-indigo-500/10' : 'text-slate-200'
                          }`}
                        >
                          <span className="relative w-6 h-6 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-[10px] font-bold text-white overflow-hidden shrink-0">
                            <span>{u.name.slice(0, 2).toUpperCase()}</span>
                            {!scanResult.isMock ? (
                              <img
                                src={`/api/ps5/user-avatar?ip=${encodeURIComponent(scanResult.consoleIp)}&port=${scanResult.consolePort}&uid=${encodeURIComponent(u.id)}`}
                                alt={u.name}
                                className="absolute inset-0 w-full h-full object-cover"
                                onError={(e) => {
                                  e.currentTarget.style.display = 'none';
                                }}
                              />
                            ) : null}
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

          {/* Navigation Tabs */}
          <nav className="hidden md:flex items-center gap-1">
            {(
              [
                ['browse', 'Browse'],
                ['decrypt', 'Decrypt'],
                ['encrypt', 'Encrypt'],
                ['resign', 'Resign'],
                ['import', 'Import'],
                ['backups', `Cloud & Backups (${backups.length})`],
                ['restore', 'Restore'],
                ['settings', 'Settings'],
              ] as Array<[NavTab, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
                  activeTab === id
                    ? 'bg-indigo-600/80 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>
        </div>

        {/* Right Quick Connect Controls */}
        <div className="flex items-center gap-2 shrink-0">
          <select
            value={platformFilter}
            onChange={(e) => setPlatformFilter(e.target.value as 'ALL' | SavePlatform)}
            className="bg-[#141422] border border-white/10 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-indigo-300 focus:outline-none focus:border-indigo-500"
            title="Chọn hệ máy PS5 / PS4"
          >
            <option value="PS5">PS5</option>
            <option value="PS4">PS4</option>
            <option value="ALL">PS5 &amp; PS4</option>
          </select>

          <div className="flex items-center bg-[#141422] border border-white/10 rounded-lg overflow-hidden">
            <input
              type="text"
              value={ps5Ip}
              onChange={(e) => {
                setPs5Ip(e.target.value);
                setIsMock(false);
              }}
              className="w-28 bg-transparent px-2.5 py-1 text-xs font-mono text-slate-200 focus:outline-none"
              placeholder="192.168.1.20"
            />
            <span className="text-slate-600 text-xs">:</span>
            <input
              type="number"
              value={ps5Port}
              onChange={(e) => setPs5Port(Number(e.target.value))}
              className="w-14 bg-transparent px-2 py-1 text-xs font-mono text-slate-300 focus:outline-none"
            />
          </div>

          <button
            onClick={() => handleScan(false)}
            disabled={scanning}
            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
            {scanning ? 'Scanning...' : 'Scan'}
          </button>

          <a
            href="/api/agent/download"
            className="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-xs text-emerald-300 flex items-center gap-1"
            title="Download ps5savecloud-agent.elf (port 8089)"
          >
            <Download className="w-3.5 h-3.5" /> .ELF
          </a>

          <span className="text-[11px] font-mono text-slate-500 hidden xl:inline">v1.0.0</span>
          {storageConfig.autoSync?.enabled && (
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 cursor-pointer"
              title="Auto-Sync đang bật"
            >
              AUTO-SYNC ON
            </button>
          )}
        </div>
      </header>

      {/* Active Job Progress Bar (with file, bytes, elapsed time & ETA) */}
      {activeJob && (() => {
        const startMs = new Date(activeJob.startedAt).getTime();
        const endMs = activeJob.finishedAt ? new Date(activeJob.finishedAt).getTime() : nowTick;
        const elapsedMs = Math.max(0, endMs - startMs);
        const pct = activeJob.total > 0 ? Math.round((activeJob.completed / activeJob.total) * 100) : 0;
        const etaMs =
          activeJob.status === 'running' && activeJob.completed > 0
            ? (elapsedMs / activeJob.completed) * (activeJob.total - activeJob.completed)
            : 0;

        return (
          <div className="bg-[#121220] border-b border-indigo-500/30 px-4 py-2.5 shrink-0 space-y-1.5">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3 flex-1 min-w-0">
                {activeJob.status === 'running' ? (
                  <Loader2 className="w-4 h-4 text-indigo-400 animate-spin shrink-0" />
                ) : activeJob.status === 'completed' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-white truncate">
                    {activeJob.message}
                    {activeJob.currentFile && (
                      <span className="ml-2 font-mono text-indigo-300">[{activeJob.currentFile}]</span>
                    )}
                  </div>
                  {activeJob.errors.length > 0 && (
                    <div className="text-[11px] text-rose-300 truncate mt-0.5">{activeJob.errors[0]}</div>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-3 text-xs font-mono text-slate-300 shrink-0">
                <span>{pct}% ({activeJob.completed}/{activeJob.total})</span>
                {Boolean(activeJob.bytesTransferred) && (
                  <span className="text-slate-400">{formatBytes(activeJob.bytesTransferred ?? 0)}</span>
                )}
                <span className="text-emerald-300">⏱ {formatDuration(elapsedMs)}</span>
                {activeJob.status === 'running' && activeJob.completed > 0 && (
                  <span className="text-amber-300">ETA ~{formatDuration(etaMs)}</span>
                )}
                {activeJob.status !== 'running' && (
                  <button onClick={() => setActiveJob(null)} className="text-slate-400 hover:text-white ml-1">
                    Dismiss
                  </button>
                )}
              </div>
            </div>
            <div className="w-full h-1.5 bg-white/10 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  activeJob.status === 'failed'
                    ? 'bg-rose-500'
                    : activeJob.status === 'completed'
                      ? 'bg-emerald-500'
                      : 'bg-indigo-500'
                }`}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
      })()}

      {/* MAIN WORKSPACE */}
      <div className="flex-1 flex min-h-0">
        {/* LEFT SIDEBAR (Decrypt / Encrypt / Resign / Import) */}
        {activeTab !== 'browse' && activeTab !== 'backups' && activeTab !== 'restore' && activeTab !== 'settings' && (
          <aside className="w-80 lg:w-96 shrink-0 border-r border-white/10 bg-[#0b0b12] flex flex-col min-h-0">
            {/* Saves count + PS5 / PS4 pills */}
            <div className="p-3.5 border-b border-white/10 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-white">
                  Saves <span className="text-slate-400 font-normal">({filteredSaves.length})</span>
                </span>
                <div className="flex items-center gap-1 bg-[#141422] p-0.5 rounded-lg border border-white/10">
                  {(['PS5', 'PS4', 'ALL'] as const).map((pf) => (
                    <button
                      key={pf}
                      onClick={() => setPlatformFilter(pf)}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold transition cursor-pointer ${
                        platformFilter === pf ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {pf}
                    </button>
                  ))}
                </div>
              </div>

              {/* Search */}
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search games, IDs or slots"
                  className="w-full bg-[#131320] border border-white/10 rounded-lg pl-8 pr-3 py-2 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
                />
              </div>

              {/* ALL checkbox + Backup All button (like Dump All USB) */}
              <div className="flex items-center justify-between pt-0.5">
                <label className="flex items-center gap-2 text-xs font-mono text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={filteredSaves.length > 0 && selectedSaveIdxs.size === filteredSaves.length}
                    onChange={toggleAllSelect}
                    className="w-3.5 h-3.5 accent-indigo-500 rounded"
                  />
                  ALL
                </label>

                <button
                  onClick={() =>
                    startBackup(
                      selectedSaveIdxs.size > 0
                        ? filteredSaves.filter((s) => selectedSaveIdxs.has(s.idx))
                        : filteredSaves
                    )
                  }
                  disabled={filteredSaves.length === 0}
                  className="px-2.5 py-1 rounded-md border border-amber-500/50 bg-amber-500/10 hover:bg-amber-500/20 disabled:opacity-40 text-amber-300 text-xs font-semibold cursor-pointer"
                >
                  {selectedSaveIdxs.size > 0
                    ? `Backup Selected (${selectedSaveIdxs.size})`
                    : 'Backup All Cloud/NAS'}
                </button>
              </div>
            </div>

            {/* Grouped Saves List */}
            <div className="flex-1 overflow-y-auto divide-y divide-white/5">
              {!scanResult ? (
                <div className="p-6 text-center text-xs text-slate-500 space-y-2">
                  <p>Not connected to PS5 yet.</p>
                  <p>Click <strong>Scan</strong> (or <strong>Demo</strong>) on the top bar.</p>
                </div>
              ) : groupedSaves.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">No saves match current filter.</div>
              ) : (
                groupedSaves.map((group) => {
                  const isExpanded = expandedTitles.has(group.titleId);
                  const allChecked = group.items.every((i) => selectedSaveIdxs.has(i.idx));
                  return (
                    <div key={group.titleId} className="bg-transparent">
                      <div
                        onClick={() => toggleGroupExpand(group.titleId)}
                        className="px-3.5 py-2.5 hover:bg-white/5 cursor-pointer flex items-start justify-between gap-2"
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={allChecked}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => {
                              setSelectedSaveIdxs((prev) => {
                                const next = new Set(prev);
                                for (const item of group.items) {
                                  if (allChecked) next.delete(item.idx);
                                  else next.add(item.idx);
                                }
                                return next;
                              });
                            }}
                            className="w-3.5 h-3.5 accent-indigo-500 mt-1 shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-slate-100 truncate">
                              {group.gameTitle !== group.titleId ? `${group.titleId} • ${group.gameTitle}` : group.titleId}
                            </div>
                            <div className="flex items-center gap-1.5 text-[11px] text-slate-400 mt-0.5">
                              {isExpanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                              <span>{group.items.length} saves</span>
                            </div>
                            <div className="flex items-center gap-1 text-[11px] text-slate-500 mt-0.5">
                              <Clock className="w-3 h-3" />
                              <span>{formatDate(group.latestMtime)}</span>
                            </div>
                          </div>
                        </div>
                        <MoreVertical className="w-4 h-4 text-slate-500 shrink-0 mt-1" />
                      </div>

                      {isExpanded && (
                        <div className="bg-[#08080f] border-t border-white/5 divide-y divide-white/5">
                          {group.items.map((save) => {
                            const isActive = mountedSave?.idx === save.idx;
                            const isBackedUp = backedUpKeys.has(`${save.accountId}:${save.titleId}:${save.saveDir}`);
                            return (
                              <div
                                key={save.idx}
                                onClick={() => mountAndBrowse(save)}
                                className={`pl-9 pr-3 py-2 text-xs cursor-pointer flex items-center justify-between gap-2 transition ${
                                  isActive ? 'bg-indigo-600/20 text-indigo-200' : 'hover:bg-white/5 text-slate-300'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="font-mono truncate">{save.saveDir}</div>
                                  <div className="text-[10px] text-slate-500">{formatDate(save.mtime)}</div>
                                </div>
                                {isBackedUp && (
                                  <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 shrink-0">
                                    BACKUP
                                  </span>
                                )}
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
          </aside>
        )}

        {/* DUAL-PANE MAIN VIEW (PS5 Left + NAS/Cloud Backups Right) */}
        {activeTab === 'browse' ? (
          <DualPaneSync
            scanResult={scanResult}
            selectedAccount={selectedAccount}
            globalPlatform={platformFilter}
            storageConfig={storageConfig}
            ps5Users={scanResult?.users ?? []}
            targetAccountId={targetAccountId}
            onChangeTargetAccount={setTargetAccountId}
            onMountSave={mountAndBrowse}
            onRefreshScan={() => handleScan(scanResult?.isMock ?? isMock, true)}
            onDeletePs5Saves={deletePs5Saves}
            onRunBackup={runDirectBackup}
            onRunRestore={startRemoteRestore}
            onOpenSettings={() => setActiveTab('settings')}
            onLog={pushLog}
          />
        ) : (
        <main className="flex-1 bg-garlic-grid overflow-y-auto p-6 min-w-0">
          {scanError && (
            <div className="max-w-2xl mx-auto mb-6 p-3.5 rounded-xl bg-rose-950/60 border border-rose-700/50 text-rose-200 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{scanError}</span>
            </div>
          )}

          {/* DECRYPT / ENCRYPT / RESIGN / IMPORT */}
          {(activeTab === 'decrypt' || activeTab === 'encrypt' || activeTab === 'resign' || activeTab === 'import') && (
            <>
              {mounting ? (
                <div className="h-full flex flex-col items-center justify-center text-slate-400 gap-3">
                  <Loader2 className="w-7 h-7 animate-spin text-indigo-400" />
                  <p className="text-sm">Mounting save on PS5...</p>
                </div>
              ) : !mountedSave ? (
                <div className="max-w-2xl mx-auto pt-16 space-y-8">
                  <div className="text-center space-y-2">
                    <h2 className="text-2xl font-bold text-white">Select a save to browse</h2>
                    <p className="text-xs font-mono text-slate-400">
                      Tip: Drag &amp; drop files onto a mounted save to add or replace them
                    </p>
                  </div>

                  {recentlyModified.length > 0 && (
                    <div className="space-y-3">
                      <h3 className="text-xs font-medium text-slate-400">Recently modified</h3>
                      <div className="space-y-2.5">
                        {recentlyModified.map((s) => {
                          const isBackedUp = backedUpKeys.has(`${s.accountId}:${s.titleId}:${s.saveDir}`);
                          return (
                            <div
                              key={s.idx}
                              onClick={() => mountAndBrowse(s)}
                              className="bg-[#0e0e18]/90 hover:bg-[#141424] border border-white/10 rounded-xl px-4 py-3.5 flex items-center justify-between gap-4 cursor-pointer transition"
                            >
                              <div className="min-w-0">
                                <div className="font-mono text-sm font-semibold text-white truncate">
                                  {s.titleId} {s.gameTitle !== s.titleId ? `• ${s.gameTitle}` : ''}
                                </div>
                                <div className="text-xs font-mono text-slate-400 mt-0.5">{s.saveDir}</div>
                              </div>
                              <div className="flex items-center gap-3 shrink-0">
                                {isBackedUp && (
                                  <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-500 text-black">
                                    BACKUP
                                  </span>
                                )}
                                <span className="text-xs font-mono text-slate-400">{formatDate(s.mtime)}</span>
                                <ChevronRight className="w-4 h-4 text-slate-500" />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                /* MOUNTED SAVE VIEW (GarlicSaveMgr exact layout) */
                <div className="max-w-5xl mx-auto space-y-5">
                  <div className="bg-[#0e0e18]/95 border border-white/10 rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="flex items-center gap-4 min-w-0">
                      <div className="w-28 h-16 rounded-lg bg-[#141422] border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                        <img
                          src={`/api/ps5/icon?ip=${encodeURIComponent(scanResult?.consoleIp ?? ps5Ip)}&port=${scanResult?.consolePort ?? ps5Port}&isMock=${scanResult?.isMock ?? isMock}&t=${mountMeta.mountedAt}`}
                          alt={mountedSave.gameTitle}
                          className="w-full h-full object-cover"
                          onError={(e) => {
                            e.currentTarget.style.display = 'none';
                          }}
                        />
                      </div>
                      <div className="min-w-0">
                        <h2 className="text-lg font-bold text-white truncate">{mountedSave.gameTitle}</h2>
                        <p className="text-xs font-mono text-slate-300 mt-0.5">
                          Title ID: <span className="text-white font-semibold">{mountedSave.titleId}</span>{' '}
                          <span className="ml-2">
                            Account ID:{' '}
                            <span className="text-white font-semibold">
                              {mountMeta.accountIdHex ?? mountedSave.accountId}
                            </span>
                          </span>
                        </p>
                        <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                          FTP: {mountMeta.mountPoint ?? '/data/mount_sd'} • {mountedSave.accountName} ({mountedSave.platform})
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <a
                        href={`/api/ps5/download-zip?ip=${encodeURIComponent(scanResult?.consoleIp ?? ps5Ip)}&port=${scanResult?.consolePort ?? ps5Port}&isMock=${scanResult?.isMock ?? isMock}&idx=${mountedSave.idx}&titleId=${encodeURIComponent(mountedSave.titleId)}`}
                        className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white cursor-pointer"
                      >
                        Download Decrypted Zip
                      </a>
                      <button
                        onClick={() => startBackup([mountedSave])}
                        className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                      >
                        <CloudUpload className="w-3.5 h-3.5" /> Cloud Backup
                      </button>
                      <button
                        onClick={unmountCurrent}
                        className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white cursor-pointer"
                      >
                        Unmount
                      </button>
                    </div>
                  </div>

                  {/* File Tree (Folders like sce_sys + root files) */}
                  <div className="bg-[#0e0e18]/90 border border-white/10 rounded-2xl overflow-hidden">
                    <div className="divide-y divide-white/5">
                      {(() => {
                        const folders = new Map<string, MountedFile[]>();
                        const rootFiles: MountedFile[] = [];
                        for (const f of mountedFiles) {
                          const clean = f.name.replace(/^\/+/, '');
                          const slash = clean.indexOf('/');
                          if (slash > 0) {
                            const dir = clean.slice(0, slash);
                            if (!folders.has(dir)) folders.set(dir, []);
                            folders.get(dir)!.push(f);
                          } else {
                            rootFiles.push(f);
                          }
                        }

                        return (
                          <>
                            {Array.from(folders.entries()).map(([dir, items]) => {
                              const open = expandedFolders.has(dir);
                              return (
                                <div key={dir}>
                                  <div
                                    onClick={() =>
                                      setExpandedFolders((prev) => {
                                        const next = new Set(prev);
                                        if (next.has(dir)) next.delete(dir);
                                        else next.add(dir);
                                        return next;
                                      })
                                    }
                                    className="px-4 py-2.5 flex items-center justify-between text-xs hover:bg-white/5 cursor-pointer"
                                  >
                                    <div className="flex items-center gap-2 font-mono font-semibold text-amber-300">
                                      {open ? <ChevronDown className="w-3.5 h-3.5 text-slate-400" /> : <ChevronRight className="w-3.5 h-3.5 text-slate-400" />}
                                      <FolderOpen className="w-4 h-4 text-amber-400" />
                                      <span>{dir}</span>
                                    </div>
                                    <span className="text-[11px] font-mono text-slate-500">{items.length} files</span>
                                  </div>
                                  {open && (
                                    <div className="bg-[#090910] divide-y divide-white/5">
                                      {items.map((f) => {
                                        const dlParams = new URLSearchParams({
                                          ip: scanResult?.consoleIp ?? ps5Ip,
                                          port: String(scanResult?.consolePort ?? ps5Port),
                                          isMock: String(scanResult?.isMock ?? isMock),
                                          name: f.name,
                                        });
                                        return (
                                          <div key={f.name} className="pl-11 pr-4 py-2 flex items-center justify-between text-xs hover:bg-white/5">
                                            <span className="font-mono text-slate-300 truncate">{f.name}</span>
                                            <div className="flex items-center gap-4 shrink-0">
                                              <span className="text-slate-400 font-mono">{formatBytes(f.size)}</span>
                                              <a
                                                href={`/api/ps5/download-file?${dlParams.toString()}`}
                                                className="text-indigo-400 hover:text-indigo-300 flex items-center gap-1"
                                              >
                                                <Download className="w-3.5 h-3.5" />
                                              </a>
                                            </div>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>
                              );
                            })}

                            {rootFiles.map((f) => {
                              const dlParams = new URLSearchParams({
                                ip: scanResult?.consoleIp ?? ps5Ip,
                                port: String(scanResult?.consolePort ?? ps5Port),
                                isMock: String(scanResult?.isMock ?? isMock),
                                name: f.name,
                              });
                              return (
                                <div key={f.name} className="px-4 py-2.5 flex items-center justify-between text-xs hover:bg-white/5">
                                  <div className="flex items-center gap-2.5 font-mono text-slate-200 min-w-0">
                                    <FileIcon className="w-4 h-4 text-slate-400 shrink-0" />
                                    <span className="truncate">{f.name}</span>
                                  </div>
                                  <div className="flex items-center gap-4 shrink-0">
                                    <span className="text-slate-400 font-mono">{formatBytes(f.size)}</span>
                                    <a
                                      href={`/api/ps5/download-file?${dlParams.toString()}`}
                                      className="text-indigo-400 hover:text-indigo-300 flex items-center gap-1"
                                    >
                                      <Download className="w-3.5 h-3.5" /> Download
                                    </a>
                                  </div>
                                </div>
                              );
                            })}
                          </>
                        );
                      })()}
                    </div>
                  </div>

                  {/* Drag & Drop Upload Zone */}
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOver(true);
                    }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragOver(false);
                      handleUploadFiles(e.dataTransfer.files);
                    }}
                    className={`border border-dashed rounded-2xl p-4 text-center transition ${
                      dragOver ? 'border-indigo-400 bg-indigo-500/10' : 'border-white/10 bg-transparent'
                    }`}
                  >
                    <p className="text-xs font-mono text-slate-400">
                      Tip: Drag &amp; drop files here to add or replace them, or{' '}
                      <label className="text-indigo-400 hover:underline cursor-pointer">
                        browse files
                        <input
                          type="file"
                          multiple
                          className="hidden"
                          onChange={(e) => handleUploadFiles(e.target.files)}
                        />
                      </label>
                    </p>
                  </div>
                </div>
              )}
            </>
          )}

          {/* CLOUD & BACKUPS TAB */}
          {activeTab === 'backups' && (
            <div className="max-w-6xl mx-auto space-y-5">
              <div className="bg-[#0e0e18]/95 border border-white/10 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => setBackupAccountFilter('ALL')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                      backupAccountFilter === 'ALL'
                        ? 'bg-indigo-600/20 border-indigo-500 text-indigo-300'
                        : 'bg-[#141422] border-white/10 text-slate-400'
                    }`}
                  >
                    All Accounts ({backups.length})
                  </button>
                  {backupAccounts.map((acc) => (
                    <button
                      key={acc.id}
                      onClick={() => setBackupAccountFilter(acc.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                        backupAccountFilter === acc.id
                          ? 'bg-indigo-600/20 border-indigo-500 text-indigo-300'
                          : 'bg-[#141422] border-white/10 text-slate-400'
                      }`}
                    >
                      {acc.name}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-2 bg-[#141422] border border-white/10 rounded-lg px-2.5 py-1.5 text-xs">
                    <span className="text-slate-400">Target Account:</span>
                    {scanResult && scanResult.users.length > 0 ? (
                      <select
                        value={targetAccountId}
                        onChange={(e) => setTargetAccountId(e.target.value)}
                        className="bg-transparent text-white focus:outline-none"
                      >
                        {scanResult.users.map((u) => (
                          <option key={u.id} value={u.id} className="bg-[#0e0e18]">
                            {u.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="text-amber-400">Scan PS5 first</span>
                    )}
                  </div>

                  {selectedBackupIds.size > 0 && (
                    <button
                      onClick={() => startRestore(filteredBackups.filter((b) => selectedBackupIds.has(b.id)))}
                      className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Restore Selected ({selectedBackupIds.size})
                    </button>
                  )}

                  <button
                    onClick={() => startRestore(filteredBackups)}
                    disabled={filteredBackups.length === 0}
                    className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Restore All ({filteredBackups.length})
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredBackups.map((b) => {
                  const checked = selectedBackupIds.has(b.id);
                  return (
                    <div
                      key={b.id}
                      onClick={() =>
                        setSelectedBackupIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(b.id)) next.delete(b.id);
                          else next.add(b.id);
                          return next;
                        })
                      }
                      className={`p-4 rounded-2xl border transition cursor-pointer flex flex-col justify-between gap-3 ${
                        checked
                          ? 'bg-emerald-950/30 border-emerald-500'
                          : 'bg-[#0e0e18]/90 border-white/10 hover:border-white/20'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 mb-1">
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300">
                              {b.platform}
                            </span>
                            <span className="text-xs font-mono text-slate-400">{b.titleId}</span>
                            {b.cloudSynced && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 flex items-center gap-1">
                                <Cloud className="w-3 h-3" /> Cloud
                              </span>
                            )}
                          </div>
                          <h3 className="font-semibold text-sm text-white truncate">{b.gameTitle}</h3>
                          <p className="text-xs text-slate-400 mt-0.5">
                            {b.accountName} • {b.saveDir} • {formatBytes(b.sizeBytes)}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5">{formatDate(b.createdAt)}</p>
                        </div>
                        <input type="checkbox" checked={checked} onChange={() => {}} className="w-4 h-4 accent-emerald-500 mt-1" />
                      </div>

                      <div className="flex items-center justify-between pt-2 border-t border-white/5 text-xs">
                        <div className="flex items-center gap-3">
                          <a
                            href={`/api/backups/${b.id}/download`}
                            onClick={(e) => e.stopPropagation()}
                            className="text-slate-300 hover:text-white flex items-center gap-1"
                          >
                            <Download className="w-3.5 h-3.5" /> ZIP
                          </a>
                          <button
                            onClick={async (e) => {
                              e.stopPropagation();
                              await fetch(`/api/backups/${b.id}`, { method: 'DELETE' });
                              loadBackups();
                            }}
                            className="text-rose-400 hover:text-rose-300 flex items-center gap-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> Delete
                          </button>
                        </div>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            startRestore([b]);
                          }}
                          className="text-emerald-400 hover:text-emerald-300 font-medium flex items-center gap-1"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> Restore
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* RESTORE CENTER TAB */}
          {activeTab === 'restore' && (
            <RestoreCenter
              storageConfig={storageConfig}
              ps5Users={scanResult?.users ?? []}
              targetAccountId={targetAccountId}
              onChangeTargetAccount={setTargetAccountId}
              onStartRestore={startRemoteRestore}
              onLog={pushLog}
            />
          )}

          {/* SETTINGS TAB */}
          {activeTab === 'settings' && (
            <StorageSettings
              config={storageConfig}
              onChange={setStorageConfig}
              onSaved={loadSettings}
              onLog={pushLog}
              onJobStarted={(job) => {
                setNowTick(Date.now());
                setActiveJob(job);
                setJobHistoryLines([job.message]);
                setJobPopupOpen(true);
              }}
            />
          )}
        </main>
        )}
      </div>

      {/* MOUNTED SAVE BROWSER MODAL (when browsing files in Dual-Pane mode) */}
      {activeTab === 'browse' && mountedSave && (
        <div
          onClick={unmountCurrent}
          className="fixed inset-0 z-40 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl max-h-[85vh] overflow-y-auto bg-[#0e0e18] border border-white/15 rounded-2xl p-5 space-y-4 shadow-2xl"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/10 pb-4">
              <div className="flex items-center gap-4 min-w-0">
                <div className="w-24 h-14 rounded-lg bg-[#141422] border border-white/10 overflow-hidden shrink-0">
                  <img
                    src={`/api/ps5/icon?ip=${encodeURIComponent(scanResult?.consoleIp ?? ps5Ip)}&port=${scanResult?.consolePort ?? ps5Port}&isMock=${scanResult?.isMock ?? isMock}&t=${mountMeta.mountedAt}`}
                    alt={mountedSave.gameTitle}
                    className="w-full h-full object-cover"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-bold text-white truncate">{mountedSave.gameTitle}</h2>
                  <p className="text-xs font-mono text-slate-300">
                    Title ID: {mountedSave.titleId} • Account ID: {mountMeta.accountIdHex ?? mountedSave.accountId}
                  </p>
                  <p className="text-[11px] font-mono text-slate-500">
                    {mountedSave.saveDir} ({mountedFiles.length} files)
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 shrink-0">
                <a
                  href={`/api/ps5/download-zip?ip=${encodeURIComponent(scanResult?.consoleIp ?? ps5Ip)}&port=${scanResult?.consolePort ?? ps5Port}&isMock=${scanResult?.isMock ?? isMock}&idx=${mountedSave.idx}&titleId=${encodeURIComponent(mountedSave.titleId)}`}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
                >
                  Download Decrypted Zip
                </a>
                <button
                  onClick={unmountCurrent}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white cursor-pointer"
                >
                  Unmount &amp; Đóng
                </button>
              </div>
            </div>

            <div className="divide-y divide-white/5 bg-[#090910] rounded-xl border border-white/10 max-h-72 overflow-y-auto">
              {mountedFiles.map((f) => {
                const dlParams = new URLSearchParams({
                  ip: scanResult?.consoleIp ?? ps5Ip,
                  port: String(scanResult?.consolePort ?? ps5Port),
                  isMock: String(scanResult?.isMock ?? isMock),
                  name: f.name,
                });
                return (
                  <div key={f.name} className="px-4 py-2 flex items-center justify-between text-xs hover:bg-white/5">
                    <span className="font-mono text-slate-200 truncate">{f.name}</span>
                    <div className="flex items-center gap-4 shrink-0">
                      <span className="text-slate-400 font-mono">{formatBytes(f.size)}</span>
                      <a
                        href={`/api/ps5/download-file?${dlParams.toString()}`}
                        className="text-indigo-400 hover:text-indigo-300 flex items-center gap-1"
                      >
                        <Download className="w-3.5 h-3.5" /> Download
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* BACKUP DESTINATION MODAL (NAS / Google Drive / OneDrive / Both) */}
      {backupModalSaves && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#0e0e18] border border-white/15 rounded-2xl p-6 space-y-5 shadow-2xl">
            <div>
              <h3 className="text-base font-bold text-white">Chọn nơi lưu Backup</h3>
              <p className="text-xs text-slate-400 mt-1">
                Đang chọn <strong className="text-indigo-300">{backupModalSaves.length}</strong> save slot (luôn lưu 1 bản giải mã trên máy chủ + đẩy lên nơi bạn chọn bên dưới).
              </p>
            </div>

            <div className="space-y-2.5">
              <label className="flex items-center justify-between p-3 rounded-xl bg-[#141422] border border-white/10 cursor-pointer hover:border-indigo-500/50">
                <div className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    checked={targetNas}
                    onChange={(e) => setTargetNas(e.target.checked)}
                    disabled={!storageConfig.nas.host}
                    className="w-4 h-4 accent-indigo-500"
                  />
                  <div>
                    <div className="text-sm font-semibold text-white">NAS ({storageConfig.nas.protocol.toUpperCase()})</div>
                    <div className="text-[11px] font-mono text-slate-400">
                      {storageConfig.nas.host
                        ? `${storageConfig.nas.host}/${storageConfig.nas.shareName} (PS5: ${storageConfig.nas.ps5Folder}, PS4: ${storageConfig.nas.ps4Folder})`
                        : 'Chưa cấu hình NAS trong Settings'}
                    </div>
                  </div>
                </div>
              </label>

              <label className="flex items-center justify-between p-3 rounded-xl bg-[#141422] border border-white/10 cursor-pointer hover:border-emerald-500/50">
                <div className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    checked={targetGdrive}
                    onChange={(e) => setTargetGdrive(e.target.checked)}
                    disabled={!storageConfig.gdrive.accessToken && !storageConfig.gdrive.refreshToken}
                    className="w-4 h-4 accent-emerald-500"
                  />
                  <div>
                    <div className="text-sm font-semibold text-white">Google Drive</div>
                    <div className="text-[11px] text-slate-400">
                      {storageConfig.gdrive.accountEmail
                        ? storageConfig.gdrive.accountEmail
                        : 'Chưa xác thực trong Settings → Cloud'}
                    </div>
                  </div>
                </div>
              </label>

              <label className="flex items-center justify-between p-3 rounded-xl bg-[#141422] border border-white/10 cursor-pointer hover:border-sky-500/50">
                <div className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    checked={targetOnedrive}
                    onChange={(e) => setTargetOnedrive(e.target.checked)}
                    disabled={!storageConfig.onedrive.accessToken && !storageConfig.onedrive.refreshToken}
                    className="w-4 h-4 accent-sky-500"
                  />
                  <div>
                    <div className="text-sm font-semibold text-white">OneDrive</div>
                    <div className="text-[11px] text-slate-400">
                      {storageConfig.onedrive.accountEmail
                        ? storageConfig.onedrive.accountEmail
                        : 'Chưa xác thực trong Settings → Cloud'}
                    </div>
                  </div>
                </div>
              </label>

              <label className="flex items-center gap-2 text-xs text-slate-300 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={skipUnchanged}
                  onChange={(e) => setSkipUnchanged(e.target.checked)}
                  className="w-3.5 h-3.5 accent-indigo-500"
                />
                Bỏ qua lưu bản mới nếu save không thay đổi (SHA-256)
              </label>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => {
                  if (storageConfig.nas.host) setTargetNas(true);
                  if (storageConfig.gdrive.accessToken || storageConfig.gdrive.refreshToken) setTargetGdrive(true);
                  if (storageConfig.onedrive.accessToken || storageConfig.onedrive.refreshToken) setTargetOnedrive(true);
                }}
                className="text-xs text-indigo-300 hover:text-indigo-200 cursor-pointer"
              >
                Chọn tất cả (NAS + Cloud)
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setBackupModalSaves(null)}
                  className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-medium cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={confirmStartBackup}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white cursor-pointer"
                >
                  Bắt đầu Backup
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SYNC / BACKUP / RESTORE PROGRESS POPUP MODAL */}
      {activeJob && jobPopupOpen && (() => {
        const startMs = new Date(activeJob.startedAt).getTime();
        const endMs = activeJob.finishedAt ? new Date(activeJob.finishedAt).getTime() : nowTick;
        const elapsedMs = Math.max(0, endMs - startMs);
        const pct = activeJob.total > 0 ? Math.round((activeJob.completed / activeJob.total) * 100) : 0;
        const remainPct = Math.max(0, 100 - pct);
        const etaMs =
          activeJob.status === 'running' && activeJob.completed > 0
            ? (elapsedMs / activeJob.completed) * (activeJob.total - activeJob.completed)
            : 0;

        return (
          <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="w-full max-w-xl bg-[#0e0e18] border border-indigo-500/40 rounded-2xl p-6 space-y-4 shadow-2xl">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  {activeJob.status === 'running' ? (
                    <Loader2 className="w-6 h-6 text-indigo-400 animate-spin shrink-0" />
                  ) : activeJob.status === 'completed' ? (
                    <CheckCircle2 className="w-6 h-6 text-emerald-400 shrink-0" />
                  ) : (
                    <AlertCircle className="w-6 h-6 text-rose-400 shrink-0" />
                  )}
                  <div>
                    <h3 className="text-base font-bold text-white">
                      {activeJob.type === 'restore' ? 'Tiến trình Restore' : 'Tiến trình Backup / Sync'}
                    </h3>
                    <p className="text-xs text-slate-400">
                      {activeJob.status === 'running'
                        ? 'Đang xử lý tuần tự từng file save...'
                        : activeJob.message}
                    </p>
                  </div>
                </div>
                <div className="text-right font-mono">
                  <div className="text-2xl font-extrabold text-indigo-300">{pct}%</div>
                  <div className="text-[11px] text-slate-400">Còn lại: {remainPct}%</div>
                </div>
              </div>

              {/* Progress Bar */}
              <div className="w-full h-3 bg-white/10 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${
                    activeJob.status === 'failed'
                      ? 'bg-rose-500'
                      : activeJob.status === 'completed'
                        ? 'bg-emerald-500'
                        : 'bg-indigo-500'
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>

              {/* Stats Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs font-mono">
                <div className="p-2.5 rounded-xl bg-[#141422] border border-white/10">
                  <div className="text-[10px] text-slate-400">Số lượng</div>
                  <div className="text-white font-bold mt-0.5">{activeJob.completed} / {activeJob.total}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-[#141422] border border-white/10">
                  <div className="text-[10px] text-slate-400">Dung lượng</div>
                  <div className="text-white font-bold mt-0.5">{formatBytes(activeJob.bytesTransferred ?? 0)}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-[#141422] border border-white/10">
                  <div className="text-[10px] text-slate-400">Đã chạy</div>
                  <div className="text-emerald-300 font-bold mt-0.5">{formatDuration(elapsedMs)}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-[#141422] border border-white/10">
                  <div className="text-[10px] text-slate-400">Còn lại (ETA)</div>
                  <div className="text-amber-300 font-bold mt-0.5">
                    {activeJob.status === 'running'
                      ? activeJob.completed > 0
                        ? `~${formatDuration(etaMs)}`
                        : 'Đang tính...'
                      : '00:00'}
                  </div>
                </div>
              </div>

              {/* Current File & Live File Log */}
              <div className="bg-[#08080f] border border-white/10 rounded-xl p-3 space-y-2">
                <div className="text-xs font-mono text-indigo-300 truncate">
                  Đang xử lý: {activeJob.currentItem || '—'} {activeJob.currentFile ? `• ${activeJob.currentFile}` : ''}
                </div>
                <div className="max-h-36 overflow-y-auto space-y-1 text-[11px] font-mono border-t border-white/5 pt-2">
                  {jobHistoryLines.map((line, idx) => (
                    <div key={idx} className="text-slate-300 truncate">
                      • {line}
                    </div>
                  ))}
                  {activeJob.errors.map((err, idx) => (
                    <div key={`err-${idx}`} className="text-rose-400 truncate">
                      ✕ {err}
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setJobPopupOpen(false)}
                  className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold cursor-pointer"
                >
                  {activeJob.status === 'running' ? 'Thu nhỏ xuống nền' : 'Đóng'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* BOTTOM TERMINAL DRAWER (Resizable drag up/down) */}
      <footer className="shrink-0 border-t border-white/10 bg-[#0b0b12] font-mono text-xs">
        <div
          onMouseDown={startResizeTerminal}
          className="h-1.5 cursor-ns-resize bg-transparent hover:bg-indigo-500/40 transition"
          title="Kéo lên / xuống để chỉnh kích thước Terminal"
        />
        <div
          onClick={() => setTerminalExpanded((v) => !v)}
          className="h-7 px-4 flex items-center justify-between cursor-pointer hover:bg-white/5"
        >
          <span className="text-slate-400 flex items-center gap-1.5 text-[11px] font-semibold tracking-wider">
            <Terminal className="w-3.5 h-3.5" /> TERMINAL
            <span className="text-[10px] text-slate-600 font-normal ml-2">(kéo viền trên để phóng to/thu nhỏ)</span>
          </span>
          <span className="text-slate-500 text-[11px]">{terminalExpanded ? '▼' : '▲'}</span>
        </div>
        {terminalExpanded && (
          <div
            style={{ height: `${terminalHeight}px` }}
            className="overflow-y-auto px-4 pb-2.5 space-y-0.5 border-t border-white/5 pt-1.5 select-text"
          >
            {terminalLogs.map((log, i) => (
              <div key={i} className={`flex gap-2.5 text-[11px] ${log.isError ? 'text-rose-400' : 'text-emerald-400'}`}>
                <span className="text-slate-500 shrink-0">{log.ts}</span>
                <span className="break-all">{log.text}</span>
              </div>
            ))}
            <div ref={terminalEndRef} />
          </div>
        )}
      </footer>
    </div>
  );
}
