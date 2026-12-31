import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cloud,
  Folder,
  FolderPlus,
  HardDrive,
  Loader2,
  LogIn,
  RefreshCw,
  Save,
  ShieldCheck,
} from 'lucide-react';
import type { JobProgress, StorageConfig } from './types';

interface Props {
  config: StorageConfig;
  onChange: (cfg: StorageConfig) => void;
  onSaved: () => Promise<void>;
  onLog: (msg: string, isError?: boolean) => void;
  onJobStarted?: (job: JobProgress) => void;
}

interface FolderItem {
  id?: string;
  name: string;
  path?: string;
}

export default function StorageSettings({ config, onChange, onSaved, onLog, onJobStarted }: Props) {
  const [section, setSection] = useState<'nas' | 'cloud' | 'autosync'>('nas');
  const [saving, setSaving] = useState(false);
  const [syncingNow, setSyncingNow] = useState(false);
  const [autoSyncMsg, setAutoSyncMsg] = useState<string>('');

  // NAS state
  const [testingNas, setTestingNas] = useState(false);
  const [nasStatus, setNasStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [nasBrowsePath, setNasBrowsePath] = useState('');
  const [nasFolders, setNasFolders] = useState<FolderItem[]>([]);
  const [nasNewFolder, setNasNewFolder] = useState('');
  const [loadingNasFolders, setLoadingNasFolders] = useState(false);
  const [nasPickTarget, setNasPickTarget] = useState<'PS5' | 'PS4'>('PS5');

  // Cloud state
  const [cloudCard, setCloudCard] = useState<'gdrive' | 'onedrive'>(
    config.cloudProvider === 'onedrive' ? 'onedrive' : 'gdrive'
  );
  const [cloudParentStack, setCloudParentStack] = useState<Array<{ id: string; name: string }>>([
    { id: 'root', name: 'Root' },
  ]);
  const [cloudFolders, setCloudFolders] = useState<FolderItem[]>([]);
  const [cloudNewFolder, setCloudNewFolder] = useState('');
  const [loadingCloudFolders, setLoadingCloudFolders] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [showOAuthSetup, setShowOAuthSetup] = useState(false);
  const [cloudPickTarget, setCloudPickTarget] = useState<'PS5' | 'PS4'>('PS5');

  const persistConfig = async (nextCfg: StorageConfig) => {
    setSaving(true);
    try {
      const res = await fetch('/api/settings/storage', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextCfg),
      });
      if (res.ok) {
        onChange(nextCfg);
        await onSaved();
        onLog('Saved NAS & Cloud storage configuration');
      }
    } finally {
      setSaving(false);
    }
  };

  // Listen for OAuth popup completion
  useEffect(() => {
    const handler = async (ev: MessageEvent) => {
      if (ev.data?.type === 'oauth-success') {
        onLog(`Authenticated ${ev.data.provider} successfully!`);
        await onSaved();
        loadCloudFolders(ev.data.provider, 'root');
      }
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, []);

  const testNas = async () => {
    setTestingNas(true);
    setNasStatus(null);
    try {
      const res = await fetch('/api/nas/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config.nas),
      });
      const data = await res.json();
      setNasStatus(data);
      onLog(data.message, !data.ok);
      if (data.ok) {
        if (!config.nas.enabled) {
          await persistConfig({ ...config, nas: { ...config.nas, enabled: true } });
        }
        await browseNas('');
      }
    } finally {
      setTestingNas(false);
    }
  };

  const browseNas = async (relPath: string) => {
    setLoadingNasFolders(true);
    try {
      const res = await fetch('/api/nas/folders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config: config.nas, path: relPath }),
      });
      const data = await res.json();
      if (res.ok) {
        setNasBrowsePath(relPath);
        setNasFolders(data.folders ?? []);
      }
    } finally {
      setLoadingNasFolders(false);
    }
  };

  const createNasDir = async () => {
    if (!nasNewFolder.trim()) return;
    const target = nasBrowsePath ? `${nasBrowsePath}/${nasNewFolder.trim()}` : nasNewFolder.trim();
    await fetch('/api/nas/mkdir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config: config.nas, path: target }),
    });
    setNasNewFolder('');
    await browseNas(nasBrowsePath);
  };

  const startOAuth = async (provider: 'gdrive' | 'onedrive') => {
    setCloudError(null);
    // Save Client ID / Secret first
    await persistConfig({
      ...config,
      cloudEnabled: true,
      cloudProvider: provider,
    });
    const endpoint = provider === 'gdrive' ? '/api/oauth/google/url' : '/api/oauth/onedrive/url';
    const res = await fetch(endpoint);
    const data = await res.json();
    if (!res.ok) {
      setCloudError(data.error || 'OAuth init failed');
      return;
    }
    window.open(data.url, 'ps5savecloud_oauth', 'width=540,height=680');
  };

  const loadCloudFolders = async (provider: 'gdrive' | 'onedrive', parentId: string) => {
    setLoadingCloudFolders(true);
    setCloudError(null);
    try {
      const res = await fetch(`/api/cloud/folders?provider=${provider}&parentId=${encodeURIComponent(parentId)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to list folders');
      setCloudFolders(data.folders ?? []);
    } catch (err) {
      setCloudError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingCloudFolders(false);
    }
  };

  const createCloudDir = async () => {
    if (!cloudNewFolder.trim()) return;
    const currentParent = cloudParentStack[cloudParentStack.length - 1]?.id ?? 'root';
    const res = await fetch('/api/cloud/mkdir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: cloudCard, name: cloudNewFolder.trim(), parentId: currentParent }),
    });
    if (res.ok) {
      setCloudNewFolder('');
      await loadCloudFolders(cloudCard, currentParent);
    }
  };

  const activeOAuth = cloudCard === 'gdrive' ? config.gdrive : config.onedrive;
  const isAuthed = Boolean(activeOAuth.accessToken || activeOAuth.refreshToken);

  // Auto-load cloud folders when opening Cloud tab or switching authenticated provider
  useEffect(() => {
    if (section === 'cloud' && isAuthed) {
      setCloudParentStack([{ id: 'root', name: 'Root' }]);
      loadCloudFolders(cloudCard, 'root');
    }
    if (section === 'autosync') {
      fetch('/api/autosync/status')
        .then((r) => r.json())
        .then((d) => {
          if (d.status?.lastMessage) setAutoSyncMsg(d.status.lastMessage);
        })
        .catch(() => {});
    }
  }, [section, cloudCard, isAuthed]);

  const triggerAutoSyncNow = async () => {
    setSyncingNow(true);
    try {
      await persistConfig(config);
      const res = await fetch('/api/autosync/trigger', { method: 'POST' });
      const data = await res.json();
      if (data.status?.lastMessage) {
        setAutoSyncMsg(data.status.lastMessage);
        onLog(data.status.lastMessage);
      }
      if (data.job && onJobStarted) {
        onJobStarted(data.job);
      }
    } finally {
      setSyncingNow(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Top Store Selector Cards (NAS vs Cloud vs Auto-Sync) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <button
          type="button"
          onClick={() => setSection('nas')}
          className={`p-5 rounded-2xl border text-left transition flex items-center gap-4 cursor-pointer ${
            section === 'nas'
              ? 'bg-indigo-950/40 border-indigo-500 shadow-lg shadow-indigo-950/30'
              : 'bg-[#0e0e18]/90 border-white/10 hover:border-white/20'
          }`}
        >
          <div className="w-12 h-12 rounded-xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center text-indigo-300 shrink-0">
            <HardDrive className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-bold text-base text-white">NAS Storage</span>
              {config.nas.enabled && (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300">Active</span>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Kết nối Synology / QNAP / TrueNAS qua SMB hoặc WebDAV
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setSection('cloud')}
          className={`p-5 rounded-2xl border text-left transition flex items-center gap-4 cursor-pointer ${
            section === 'cloud'
              ? 'bg-indigo-950/40 border-indigo-500 shadow-lg shadow-indigo-950/30'
              : 'bg-[#0e0e18]/90 border-white/10 hover:border-white/20'
          }`}
        >
          <div className="w-12 h-12 rounded-xl bg-sky-500/20 border border-sky-400/30 flex items-center justify-center text-sky-300 shrink-0">
            <Cloud className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-bold text-base text-white">Cloud Storage</span>
              {config.cloudEnabled && (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300">
                  {config.cloudProvider}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-0.5">Google Drive &amp; OneDrive (Xác thực OAuth2)</p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setSection('autosync')}
          className={`p-5 rounded-2xl border text-left transition flex items-center gap-4 cursor-pointer ${
            section === 'autosync'
              ? 'bg-emerald-950/40 border-emerald-500 shadow-lg shadow-emerald-950/30'
              : 'bg-[#0e0e18]/90 border-white/10 hover:border-white/20'
          }`}
        >
          <div className="w-12 h-12 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center text-emerald-300 shrink-0">
            <RefreshCw className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-bold text-base text-white">Auto-Sync</span>
              {config.autoSync?.enabled && (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300">ON</span>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-0.5">Tự động đồng bộ save mới (giống PSN Cloud)</p>
          </div>
        </button>
      </div>

      {/* ─────────────── NAS CONFIGURATION PANEL ─────────────── */}
      {section === 'nas' && (
        <div className="bg-[#0e0e18]/95 border border-white/10 rounded-2xl p-6 space-y-5">
          <div className="flex items-center justify-between border-b border-white/10 pb-3">
            <div>
              <h2 className="font-semibold text-base text-white">Cấu hình kết nối NAS</h2>
              <p className="text-xs text-slate-400">Nhập IP, Port, Username, Password và Share để test &amp; chọn thư mục</p>
            </div>
            <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={config.nas.enabled}
                onChange={(e) =>
                  onChange({ ...config, nas: { ...config.nas, enabled: e.target.checked } })
                }
                className="w-4 h-4 accent-indigo-500"
              />
              Bật Backup lên NAS
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Giao thức (Protocol)</label>
              <select
                value={config.nas.protocol}
                onChange={(e) => {
                  const proto = e.target.value as 'smb' | 'webdav';
                  onChange({
                    ...config,
                    nas: { ...config.nas, protocol: proto, port: proto === 'smb' ? 445 : 5005 },
                  });
                }}
                className="w-full bg-[#141422] border border-white/10 rounded-xl px-3 py-2 text-sm"
              >
                <option value="smb">SMB (Windows / NAS Share)</option>
                <option value="webdav">WebDAV (HTTP/HTTPS)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">IP / Host NAS</label>
              <input
                type="text"
                value={config.nas.host}
                onChange={(e) => onChange({ ...config, nas: { ...config.nas, host: e.target.value } })}
                placeholder="192.168.1.100"
                className="w-full bg-[#141422] border border-white/10 rounded-xl px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Port</label>
              <input
                type="number"
                value={config.nas.port}
                onChange={(e) => onChange({ ...config, nas: { ...config.nas, port: Number(e.target.value) } })}
                className="w-full bg-[#141422] border border-white/10 rounded-xl px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Username</label>
              <input
                type="text"
                value={config.nas.username}
                onChange={(e) => onChange({ ...config, nas: { ...config.nas, username: e.target.value } })}
                placeholder="admin"
                className="w-full bg-[#141422] border border-white/10 rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Password</label>
              <input
                type="password"
                value={config.nas.password}
                onChange={(e) => onChange({ ...config, nas: { ...config.nas, password: e.target.value } })}
                placeholder="••••••••"
                className="w-full bg-[#141422] border border-white/10 rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Share Name / Base Path</label>
              <input
                type="text"
                value={config.nas.shareName}
                onChange={(e) => onChange({ ...config, nas: { ...config.nas, shareName: e.target.value } })}
                placeholder="PS5Backups"
                className="w-full bg-[#141422] border border-white/10 rounded-xl px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>

          {/* Test Connection & Save */}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={testNas}
              disabled={testingNas}
              className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold flex items-center gap-2 cursor-pointer"
            >
              {testingNas ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
              Test Connection
            </button>
            <button
              type="button"
              onClick={() => persistConfig(config)}
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold flex items-center gap-2 cursor-pointer"
            >
              <Save className="w-4 h-4" /> {saving ? 'Đang lưu...' : 'Save NAS Config'}
            </button>
          </div>

          {nasStatus && (
            <div
              className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${
                nasStatus.ok
                  ? 'bg-emerald-950/50 border-emerald-700/60 text-emerald-300'
                  : 'bg-rose-950/50 border-rose-700/60 text-rose-300'
              }`}
            >
              {nasStatus.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
              <span>{nasStatus.message}</span>
            </div>
          )}

          {/* Separate PS5 & PS4 Target Folder Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-white/10">
            {/* PS5 Card */}
            <div className={`p-4 rounded-xl border space-y-2.5 ${nasPickTarget === 'PS5' ? 'bg-indigo-950/25 border-indigo-500/60' : 'bg-[#121220] border-white/10'}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-indigo-300">Thư mục lưu Save PS5</span>
                <button
                  type="button"
                  onClick={() => {
                    setNasPickTarget('PS5');
                    browseNas(nasBrowsePath);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-indigo-600/25 hover:bg-indigo-600/40 border border-indigo-500/40 text-indigo-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Folder className="w-3.5 h-3.5" /> Duyệt thư mục
                </button>
              </div>
              <input
                type="text"
                value={config.nas.ps5Folder}
                onChange={(e) => onChange({ ...config, nas: { ...config.nas, ps5Folder: e.target.value } })}
                placeholder="Sony/PS5"
                className="w-full bg-[#0b0b12] border border-indigo-500/30 rounded-lg px-3 py-2 text-xs font-mono text-white"
              />
              <div className="text-[11px] font-mono text-slate-400 truncate" title={`\\\\${config.nas.host || 'NAS'}\\${config.nas.shareName}\\${config.nas.ps5Folder}`}>
                Path: <span className="text-indigo-300">/{config.nas.shareName}/{config.nas.ps5Folder || 'PS5'}</span>
              </div>
            </div>

            {/* PS4 Card */}
            <div className={`p-4 rounded-xl border space-y-2.5 ${nasPickTarget === 'PS4' ? 'bg-amber-950/20 border-amber-500/60' : 'bg-[#121220] border-white/10'}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-amber-300">Thư mục lưu Save PS4</span>
                <button
                  type="button"
                  onClick={() => {
                    setNasPickTarget('PS4');
                    browseNas(nasBrowsePath);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-amber-600/25 hover:bg-amber-600/40 border border-amber-500/40 text-amber-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Folder className="w-3.5 h-3.5" /> Duyệt thư mục
                </button>
              </div>
              <input
                type="text"
                value={config.nas.ps4Folder}
                onChange={(e) => onChange({ ...config, nas: { ...config.nas, ps4Folder: e.target.value } })}
                placeholder="Sony/PS4"
                className="w-full bg-[#0b0b12] border border-amber-500/30 rounded-lg px-3 py-2 text-xs font-mono text-white"
              />
              <div className="text-[11px] font-mono text-slate-400 truncate" title={`\\\\${config.nas.host || 'NAS'}\\${config.nas.shareName}\\${config.nas.ps4Folder}`}>
                Path: <span className="text-amber-300">/{config.nas.shareName}/{config.nas.ps4Folder || 'PS4'}</span>
              </div>
            </div>
          </div>

          {/* NAS Share Folder Browser */}
          <div className="bg-[#090910] border border-white/10 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-mono text-slate-300 flex items-center gap-2">
                <span>
                  NAS Share: /{config.nas.shareName}/{nasBrowsePath}
                </span>
                <span className={`text-[10px] font-sans font-bold px-2 py-0.5 rounded-full ${nasPickTarget === 'PS5' ? 'bg-indigo-500/20 text-indigo-300' : 'bg-amber-500/20 text-amber-300'}`}>
                  Đang chọn cho {nasPickTarget}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {nasBrowsePath && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        persistConfig({
                          ...config,
                          nas: {
                            ...config.nas,
                            enabled: true,
                            ...(nasPickTarget === 'PS5' ? { ps5Folder: nasBrowsePath } : { ps4Folder: nasBrowsePath }),
                          },
                        })
                      }
                      className={`text-xs px-2.5 py-1 rounded font-semibold cursor-pointer ${
                        nasPickTarget === 'PS5'
                          ? 'bg-indigo-600 hover:bg-indigo-500 text-white'
                          : 'bg-amber-600 hover:bg-amber-500 text-white'
                      }`}
                    >
                      Chọn thư mục này cho {nasPickTarget}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const parts = nasBrowsePath.split('/').filter(Boolean);
                        parts.pop();
                        browseNas(parts.join('/'));
                      }}
                      className="text-xs px-2.5 py-1 rounded bg-white/5 hover:bg-white/10 cursor-pointer"
                    >
                      .. Lên 1 cấp
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => browseNas(nasBrowsePath)}
                  className="text-xs px-2.5 py-1 rounded bg-indigo-600/20 text-indigo-300 hover:bg-indigo-600/30 cursor-pointer"
                >
                  {loadingNasFolders ? 'Đang tải...' : 'Làm mới'}
                </button>
              </div>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={nasNewFolder}
                onChange={(e) => setNasNewFolder(e.target.value)}
                placeholder="Tên thư mục mới (vd: PS5_Saves)..."
                className="flex-1 bg-[#141422] border border-white/10 rounded-lg px-3 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={createNasDir}
                className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs flex items-center gap-1 cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5" /> Tạo thư mục
              </button>
            </div>

            <div className="divide-y divide-white/5 max-h-48 overflow-y-auto">
              {nasFolders.map((f) => (
                <div key={f.path} className="py-2 flex items-center justify-between text-xs">
                  <button
                    type="button"
                    onClick={() => browseNas(f.path ?? f.name)}
                    className="flex items-center gap-2 text-slate-200 hover:text-indigo-300 font-mono cursor-pointer"
                  >
                    <Folder className="w-4 h-4 text-amber-400" /> {f.name}
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        persistConfig({
                          ...config,
                          nas: { ...config.nas, enabled: true, ps5Folder: f.path ?? f.name },
                        })
                      }
                      className="px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 hover:bg-indigo-500/30 text-[11px] cursor-pointer"
                    >
                      Chọn cho PS5
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        persistConfig({
                          ...config,
                          nas: { ...config.nas, enabled: true, ps4Folder: f.path ?? f.name },
                        })
                      }
                      className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 hover:bg-amber-500/30 text-[11px] cursor-pointer"
                    >
                      Chọn cho PS4
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ─────────────── CLOUD CONFIGURATION PANEL ─────────────── */}
      {section === 'cloud' && (
        <div className="bg-[#0e0e18]/95 border border-white/10 rounded-2xl p-6 space-y-5">
          {/* Provider Icons: Google Drive & OneDrive */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setCloudCard('gdrive')}
              className={`p-4 rounded-xl border flex items-center gap-3 cursor-pointer transition ${
                cloudCard === 'gdrive'
                  ? 'bg-emerald-950/30 border-emerald-500'
                  : 'bg-[#141422] border-white/10 hover:border-white/20'
              }`}
            >
              {/* Google Drive Icon */}
              <svg className="w-8 h-8 shrink-0" viewBox="0 0 87.3 78">
                <path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z" fill="#0066da" />
                <path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0 -1.2 4.5h27.5z" fill="#00ac47" />
                <path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z" fill="#ea4335" />
                <path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d" />
                <path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc" />
                <path d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00" />
              </svg>
              <div className="text-left min-w-0">
                <div className="font-semibold text-sm text-white">Google Drive</div>
                <div className="text-[11px] text-slate-400 truncate">
                  {config.gdrive.accountEmail ? `Đã kết nối: ${config.gdrive.accountEmail}` : 'Chưa xác thực'}
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setCloudCard('onedrive')}
              className={`p-4 rounded-xl border flex items-center gap-3 cursor-pointer transition ${
                cloudCard === 'onedrive'
                  ? 'bg-sky-950/30 border-sky-500'
                  : 'bg-[#141422] border-white/10 hover:border-white/20'
              }`}
            >
              {/* OneDrive Icon */}
              <svg className="w-8 h-8 shrink-0" viewBox="0 0 24 24" fill="none">
                <path
                  d="M14.5 18H6.5C4.567 18 3 16.433 3 14.5C3 12.732 4.31 11.27 6.013 11.034C6.647 8.152 9.217 6 12.3 6C15.565 6 18.248 8.414 18.68 11.558C20.543 11.908 21.95 13.541 21.95 15.5C21.95 17.709 20.159 19.5 17.95 19.5H14.5V18Z"
                  fill="#0364B8"
                />
                <path
                  d="M10.5 19.5H17.5C19.433 19.5 21 17.933 21 16C21 14.236 19.696 12.778 18 12.536C17.424 10.22 15.327 8.5 12.825 8.5C9.884 8.5 7.5 10.884 7.5 13.825C7.5 14.07 7.516 14.312 7.548 14.549C5.838 14.812 4.5 16.292 4.5 18.075C4.5 19.5 5.65 19.5 7.075 19.5H10.5Z"
                  fill="#28A8EA"
                />
              </svg>
              <div className="text-left min-w-0">
                <div className="font-semibold text-sm text-white">OneDrive</div>
                <div className="text-[11px] text-slate-400 truncate">
                  {config.onedrive.accountEmail ? `Đã kết nối: ${config.onedrive.accountEmail}` : 'Chưa xác thực'}
                </div>
              </div>
            </button>
          </div>

          {/* OAuth2 Direct Sign-In & Collapsible App Config */}
          <div className="p-4 rounded-xl bg-[#121220] border border-white/10 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => startOAuth(cloudCard)}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold flex items-center gap-2 cursor-pointer"
                >
                  <LogIn className="w-4 h-4" />
                  {isAuthed
                    ? 'Đổi tài khoản / Xác thực lại'
                    : `Đăng nhập & Cấp quyền ${cloudCard === 'gdrive' ? 'Google Drive' : 'OneDrive'}`}
                </button>

                {isAuthed && (
                  <button
                    type="button"
                    onClick={() => loadCloudFolders(cloudCard, cloudParentStack[cloudParentStack.length - 1].id)}
                    className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium cursor-pointer"
                  >
                    {loadingCloudFolders ? 'Đang tải...' : 'Duyệt thư mục Cloud'}
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setShowOAuthSetup((v) => !v)}
                className="text-xs text-indigo-300 hover:underline cursor-pointer"
              >
                {showOAuthSetup ? 'Ẩn cấu hình OAuth App' : 'Cấu hình OAuth App (chỉ làm 1 lần)'}
              </button>
            </div>

            {(showOAuthSetup || !activeOAuth.clientId) && (
              <div className="pt-3 border-t border-white/10 space-y-2.5">
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Vì đây là app chạy cục bộ trên máy bạn, Google/Microsoft yêu cầu bạn dán{' '}
                  <strong>OAuth Client ID</strong> (tạo miễn phí trong 1 phút tại{' '}
                  <a
                    href={
                      cloudCard === 'gdrive'
                        ? 'https://console.cloud.google.com/apis/credentials'
                        : 'https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade'
                    }
                    target="_blank"
                    rel="noreferrer"
                    className="text-indigo-300 underline"
                  >
                    {cloudCard === 'gdrive' ? 'Google Cloud Console' : 'Azure App Registrations'}
                  </a>
                  ). Redirect URI:{' '}
                  <code className="text-indigo-300">
                    http://localhost:3001/api/oauth/{cloudCard === 'gdrive' ? 'google' : 'onedrive'}/callback
                  </code>
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    name={`oauth_client_id_${cloudCard}`}
                    autoComplete="off"
                    value={activeOAuth.clientId}
                    onChange={(e) =>
                      onChange({
                        ...config,
                        [cloudCard]: { ...activeOAuth, clientId: e.target.value },
                      })
                    }
                    placeholder="Dán OAuth Client ID (không phải username)"
                    className="bg-[#0b0b12] border border-white/10 rounded-lg px-3 py-2 text-xs font-mono"
                  />
                  <input
                    type="text"
                    name={`oauth_client_secret_${cloudCard}`}
                    autoComplete="off"
                    value={activeOAuth.clientSecret}
                    onChange={(e) =>
                      onChange({
                        ...config,
                        [cloudCard]: { ...activeOAuth, clientSecret: e.target.value },
                      })
                    }
                    placeholder="Dán OAuth Client Secret (không phải password)"
                    className="bg-[#0b0b12] border border-white/10 rounded-lg px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>
            )}

            {cloudError && (
              <div className="p-2.5 rounded-lg bg-rose-950/50 border border-rose-700/50 text-rose-300 text-xs">
                {cloudError}
              </div>
            )}
          </div>

          {/* Clickable PS5 & PS4 Cloud Folders */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div
              onClick={() => {
                setCloudPickTarget('PS5');
                if (isAuthed) loadCloudFolders(cloudCard, cloudParentStack[cloudParentStack.length - 1].id);
              }}
              className={`p-4 rounded-xl border cursor-pointer transition space-y-1.5 ${
                cloudPickTarget === 'PS5'
                  ? 'bg-indigo-950/30 border-indigo-500'
                  : 'bg-[#141422] border-white/10 hover:border-white/25'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-indigo-300">PS5</span>
                <span className="text-[11px] px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-200 flex items-center gap-1">
                  <Folder className="w-3 h-3" /> Chọn thư mục
                </span>
              </div>
              <div className="text-xs font-mono text-white truncate">
                {activeOAuth.ps5FolderName ? `/${activeOAuth.ps5FolderName}` : 'Root (chưa chọn)'}
              </div>
            </div>

            <div
              onClick={() => {
                setCloudPickTarget('PS4');
                if (isAuthed) loadCloudFolders(cloudCard, cloudParentStack[cloudParentStack.length - 1].id);
              }}
              className={`p-4 rounded-xl border cursor-pointer transition space-y-1.5 ${
                cloudPickTarget === 'PS4'
                  ? 'bg-amber-950/25 border-amber-500'
                  : 'bg-[#141422] border-white/10 hover:border-white/25'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-amber-300">PS4</span>
                <span className="text-[11px] px-2 py-0.5 rounded bg-amber-500/20 text-amber-200 flex items-center gap-1">
                  <Folder className="w-3 h-3" /> Chọn thư mục
                </span>
              </div>
              <div className="text-xs font-mono text-white truncate">
                {activeOAuth.ps4FolderName ? `/${activeOAuth.ps4FolderName}` : 'Root (chưa chọn)'}
              </div>
            </div>
          </div>

          {/* Cloud Folder Browser */}
          {isAuthed && (
            <div className="bg-[#090910] border border-white/10 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-slate-300">
                <div className="flex items-center gap-2">
                  <span>Path: {cloudParentStack.map((p) => p.name).join(' / ')}</span>
                  <span
                    className={`text-[10px] font-sans font-bold px-2 py-0.5 rounded-full ${
                      cloudPickTarget === 'PS5'
                        ? 'bg-indigo-500/20 text-indigo-300'
                        : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    Đang chọn cho {cloudPickTarget}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {cloudParentStack.length > 1 && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const cur = cloudParentStack[cloudParentStack.length - 1];
                          const fullLabel = cloudParentStack.slice(1).map((p) => p.name).join('/');
                          persistConfig({
                            ...config,
                            cloudEnabled: true,
                            cloudProvider: cloudCard,
                            [cloudCard]: {
                              ...activeOAuth,
                              ...(cloudPickTarget === 'PS5'
                                ? { ps5FolderId: cur.id, ps5FolderName: fullLabel }
                                : { ps4FolderId: cur.id, ps4FolderName: fullLabel }),
                            },
                          });
                        }}
                        className={`px-2.5 py-1 rounded font-sans font-semibold cursor-pointer ${
                          cloudPickTarget === 'PS5'
                            ? 'bg-indigo-600 hover:bg-indigo-500 text-white'
                            : 'bg-amber-600 hover:bg-amber-500 text-white'
                        }`}
                      >
                        Chọn thư mục này cho {cloudPickTarget}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const next = cloudParentStack.slice(0, -1);
                          setCloudParentStack(next);
                          loadCloudFolders(cloudCard, next[next.length - 1].id);
                        }}
                        className="px-2.5 py-1 rounded bg-white/5 hover:bg-white/10 cursor-pointer"
                      >
                        .. Lên 1 cấp
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={cloudNewFolder}
                  onChange={(e) => setCloudNewFolder(e.target.value)}
                  placeholder="Tên thư mục mới trên Cloud..."
                  className="flex-1 bg-[#141422] border border-white/10 rounded-lg px-3 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={createCloudDir}
                  className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs flex items-center gap-1 cursor-pointer"
                >
                  <FolderPlus className="w-3.5 h-3.5" /> Tạo thư mục
                </button>
              </div>

              <div className="divide-y divide-white/5 max-h-48 overflow-y-auto">
                {cloudFolders.length === 0 ? (
                  <div className="py-4 text-center text-xs text-slate-500">
                    Không có thư mục con nào. (Nếu Drive của bạn có sẵn thư mục mà chưa hiện, hãy bấm <strong>Đổi tài khoản / Xác thực lại</strong> để cấp quyền xem toàn bộ thư mục).
                  </div>
                ) : (
                  cloudFolders.map((f) => (
                  <div key={f.id} className="py-2 flex items-center justify-between text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        if (!f.id) return;
                        const next = [...cloudParentStack, { id: f.id, name: f.name }];
                        setCloudParentStack(next);
                        loadCloudFolders(cloudCard, f.id);
                      }}
                      className="flex items-center gap-2 text-slate-200 hover:text-indigo-300 font-mono cursor-pointer"
                    >
                      <Folder className="w-4 h-4 text-sky-400" /> {f.name}
                    </button>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const prefix = cloudParentStack.slice(1).map((p) => p.name).join('/');
                          const fullLabel = prefix ? `${prefix}/${f.name}` : f.name;
                          persistConfig({
                            ...config,
                            cloudEnabled: true,
                            cloudProvider: cloudCard,
                            [cloudCard]: {
                              ...activeOAuth,
                              ...(cloudPickTarget === 'PS5'
                                ? { ps5FolderId: f.id, ps5FolderName: fullLabel }
                                : { ps4FolderId: f.id, ps4FolderName: fullLabel }),
                            },
                          });
                        }}
                        className={`px-2.5 py-0.5 rounded text-[11px] font-semibold cursor-pointer ${
                          cloudPickTarget === 'PS5'
                            ? 'bg-indigo-500/25 text-indigo-200 hover:bg-indigo-500/40'
                            : 'bg-amber-500/25 text-amber-200 hover:bg-amber-500/40'
                        }`}
                      >
                        Chọn cho {cloudPickTarget}
                      </button>
                    </div>
                  </div>
                ))
                )}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between pt-2 border-t border-white/10">
            <span className="text-xs text-slate-400 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-400" /> SHA-256 deduplication enabled
            </span>
            <button
              type="button"
              onClick={() => persistConfig(config)}
              disabled={saving}
              className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold cursor-pointer"
            >
              {saving ? 'Đang lưu...' : 'Save Cloud Config'}
            </button>
          </div>
        </div>
      )}

      {/* ─────────────── AUTO-SYNC (PSN CLOUD STYLE) PANEL ─────────────── */}
      {section === 'autosync' && (
        <div className="bg-[#0e0e18]/95 border border-white/10 rounded-2xl p-6 space-y-5">
          <div className="flex items-center justify-between border-b border-white/10 pb-3">
            <div>
              <h2 className="font-semibold text-base text-white">Tự động đồng bộ Save mới (PSN Cloud Save Style)</h2>
              <p className="text-xs text-slate-400">
                Khi bạn chơi game có file save mới trên PS5, hệ thống tự động tải và đẩy lên store mặc định bạn chọn bên dưới.
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs font-semibold text-emerald-300 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={Boolean(config.autoSync?.enabled)}
                onChange={(e) =>
                  onChange({
                    ...config,
                    autoSync: { ...config.autoSync, enabled: e.target.checked },
                  })
                }
                className="w-4 h-4 accent-emerald-500"
              />
              Bật Auto-Sync
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs text-slate-400 mb-1">IP PS5 theo dõi</label>
              <input
                type="text"
                value={config.autoSync?.ps5Ip ?? '192.168.1.20'}
                onChange={(e) =>
                  onChange({ ...config, autoSync: { ...config.autoSync, ps5Ip: e.target.value } })
                }
                className="w-full bg-[#141422] border border-white/10 rounded-xl px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Port Agent</label>
              <input
                type="number"
                value={config.autoSync?.ps5Port ?? 8089}
                onChange={(e) =>
                  onChange({ ...config, autoSync: { ...config.autoSync, ps5Port: Number(e.target.value) } })
                }
                className="w-full bg-[#141422] border border-white/10 rounded-xl px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Chu kỳ kiểm tra</label>
              <select
                value={config.autoSync?.intervalMinutes ?? 5}
                onChange={(e) =>
                  onChange({
                    ...config,
                    autoSync: { ...config.autoSync, intervalMinutes: Number(e.target.value) },
                  })
                }
                className="w-full bg-[#141422] border border-white/10 rounded-xl px-3 py-2 text-sm"
              >
                <option value={1}>Mỗi 1 phút</option>
                <option value={3}>Mỗi 3 phút</option>
                <option value={5}>Mỗi 5 phút</option>
                <option value={15}>Mỗi 15 phút</option>
                <option value={30}>Mỗi 30 phút</option>
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-300">Chọn Store mặc định khi Auto-Sync:</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="p-3 rounded-xl bg-[#141422] border border-white/10 flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(config.autoSync?.targets?.nas)}
                  onChange={(e) =>
                    onChange({
                      ...config,
                      autoSync: {
                        ...config.autoSync,
                        targets: { ...config.autoSync.targets, nas: e.target.checked },
                      },
                    })
                  }
                  className="w-4 h-4 accent-indigo-500"
                />
                <div>
                  <div className="text-xs font-semibold text-white">NAS</div>
                  <div className="text-[10px] font-mono text-slate-400">
                    {config.nas.host ? `${config.nas.host}/${config.nas.shareName}` : 'Chưa cấu hình'}
                  </div>
                </div>
              </label>

              <label className="p-3 rounded-xl bg-[#141422] border border-white/10 flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(config.autoSync?.targets?.gdrive)}
                  onChange={(e) =>
                    onChange({
                      ...config,
                      autoSync: {
                        ...config.autoSync,
                        targets: { ...config.autoSync.targets, gdrive: e.target.checked },
                      },
                    })
                  }
                  className="w-4 h-4 accent-emerald-500"
                />
                <div>
                  <div className="text-xs font-semibold text-white">Google Drive</div>
                  <div className="text-[10px] text-slate-400">
                    {config.gdrive.accountEmail || 'Chưa xác thực'}
                  </div>
                </div>
              </label>

              <label className="p-3 rounded-xl bg-[#141422] border border-white/10 flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(config.autoSync?.targets?.onedrive)}
                  onChange={(e) =>
                    onChange({
                      ...config,
                      autoSync: {
                        ...config.autoSync,
                        targets: { ...config.autoSync.targets, onedrive: e.target.checked },
                      },
                    })
                  }
                  className="w-4 h-4 accent-sky-500"
                />
                <div>
                  <div className="text-xs font-semibold text-white">OneDrive</div>
                  <div className="text-[10px] text-slate-400">
                    {config.onedrive.accountEmail || 'Chưa xác thực'}
                  </div>
                </div>
              </label>
            </div>
          </div>

          {autoSyncMsg && (
            <div className="p-3 rounded-xl bg-[#121220] border border-white/10 text-xs font-mono text-emerald-300">
              Trạng thái: {autoSyncMsg}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/10">
            <button
              type="button"
              onClick={triggerAutoSyncNow}
              disabled={syncingNow}
              className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold flex items-center gap-2 cursor-pointer"
            >
              {syncingNow ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
              Kiểm tra &amp; Đồng bộ ngay
            </button>
            <button
              type="button"
              onClick={() => persistConfig(config)}
              disabled={saving}
              className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white cursor-pointer"
            >
              {saving ? 'Đang lưu...' : 'Lưu cấu hình Auto-Sync'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
