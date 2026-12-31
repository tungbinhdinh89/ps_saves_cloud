export type SavePlatform = 'PS4' | 'PS5';

export interface Ps5User {
  id: string;        // Account ID hex or numeric string (e.g. "10000000" or "0x10000000")
  name: string;      // Local / PSN profile name
  isSignedIn?: boolean;
}

export interface Ps5SaveEntry {
  idx: number;             // Index returned by garlic-savemgr / payload
  accountId: string;       // Owner user ID
  accountName: string;
  platform: SavePlatform;  // PS4 (CUSA...) or PS5 (PPSA...)
  titleId: string;         // e.g. PPSA01342 or CUSA00419
  gameTitle: string;       // Human-readable title
  saveDir: string;         // Save directory name (e.g. "00", "SAVEDATA00")
  sizeBytes: number;
  mtime?: string;          // Last modified ISO string
  hasIcon?: boolean;
}

export interface ScanResult {
  consoleIp: string;
  consolePort: number;
  isMock: boolean;
  scannedAt: string;
  users: Ps5User[];
  saves: Ps5SaveEntry[];
}

export interface BackupManifest {
  id: string;
  sourceConsoleIp: string;
  accountId: string;
  accountName: string;
  platform: SavePlatform;
  titleId: string;
  gameTitle: string;
  saveDir: string;
  sizeBytes: number;
  sha256: string;
  fileCount: number;
  createdAt: string;
  backupPath: string;
  hasIcon: boolean;
  cloudSynced: boolean;
  cloudRemote?: string;
}

export interface NasConfig {
  enabled: boolean;
  protocol: 'smb' | 'webdav';
  host: string;
  port: number;
  username: string;
  password: string;
  shareName: string;   // For SMB: share name (e.g. "Backups"); For WebDAV: base path (e.g. "/PS5Backups")
  ps5Folder: string;   // Relative path inside share for PS5 saves (e.g. "PS5")
  ps4Folder: string;   // Relative path inside share for PS4 saves (e.g. "PS4")
}

export interface CloudProviderOAuth {
  clientId: string;
  clientSecret: string;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  accountEmail?: string;
  ps5FolderId?: string;
  ps5FolderName?: string;
  ps4FolderId?: string;
  ps4FolderName?: string;
}

export interface AutoSyncConfig {
  enabled: boolean;
  intervalMinutes: number;
  ps5Ip: string;
  ps5Port: number;
  targets: BackupTargets;
}

export interface StorageConfig {
  localBackupDir: string;
  nas: NasConfig;
  cloudEnabled: boolean;
  cloudProvider: 'gdrive' | 'onedrive' | 'rclone' | 'none';
  gdrive: CloudProviderOAuth;
  onedrive: CloudProviderOAuth;
  rcloneRemote: string;
  autoSyncAfterBackup: boolean;
  autoSync: AutoSyncConfig;
}

export interface BackupTargets {
  nas?: boolean;
  gdrive?: boolean;
  onedrive?: boolean;
}

export interface JobProgress {
  id: string;
  type: 'scan' | 'backup' | 'restore' | 'cloud_sync';
  status: 'running' | 'completed' | 'failed';
  total: number;
  completed: number;
  currentItem: string;
  currentFile?: string;
  bytesTransferred?: number;
  message: string;
  errors: string[];
  startedAt: string;
  finishedAt?: string;
}
