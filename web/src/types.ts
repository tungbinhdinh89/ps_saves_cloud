export type SavePlatform = 'PS4' | 'PS5';

export interface Ps5User {
  id: string;
  name: string;
  isSignedIn?: boolean;
}

export interface Ps5SaveEntry {
  idx: number;
  accountId: string;
  accountName: string;
  platform: SavePlatform;
  titleId: string;
  gameTitle: string;
  saveDir: string;
  sizeBytes: number;
  mtime?: string;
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
  shareName: string;
  ps5Folder: string;
  ps4Folder: string;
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
  targets: {
    nas?: boolean;
    gdrive?: boolean;
    onedrive?: boolean;
  };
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
