import type { Ps5Client, SaveFileItem } from './garlicClient.js';
import type { Ps5SaveEntry, Ps5User, ScanResult } from './types.js';

const MOCK_USERS: Ps5User[] = [
  { id: '10000000', name: 'Stephen_VN', isSignedIn: true },
  { id: '10000001', name: 'Player2_Guest', isSignedIn: false },
];

const MOCK_SAVES: Ps5SaveEntry[] = [
  {
    idx: 0,
    accountId: '10000000',
    accountName: 'Stephen_VN',
    platform: 'PS5',
    titleId: 'PPSA04610',
    gameTitle: 'Elden Ring (PS5)',
    saveDir: 'ER0000',
    sizeBytes: 18_432_000,
    mtime: '2026-12-30T21:15:00Z',
    hasIcon: false,
  },
  {
    idx: 1,
    accountId: '10000000',
    accountName: 'Stephen_VN',
    platform: 'PS5',
    titleId: 'PPSA08329',
    gameTitle: 'God of War Ragnarök',
    saveDir: 'SAVEDATA00',
    sizeBytes: 12_100_000,
    mtime: '2026-12-29T18:40:00Z',
    hasIcon: false,
  },
  {
    idx: 2,
    accountId: '10000000',
    accountName: 'Stephen_VN',
    platform: 'PS4',
    titleId: 'CUSA07408',
    gameTitle: 'Bloodborne™ (PS4)',
    saveDir: 'SPRJ0005',
    sizeBytes: 6_450_000,
    mtime: '2026-12-25T14:20:00Z',
    hasIcon: false,
  },
  {
    idx: 3,
    accountId: '10000001',
    accountName: 'Player2_Guest',
    platform: 'PS5',
    titleId: 'PPSA05389',
    gameTitle: 'Black Myth: Wukong',
    saveDir: 'ArchiveSaveFile.0',
    sizeBytes: 9_820_000,
    mtime: '2026-12-28T11:05:00Z',
    hasIcon: false,
  },
  {
    idx: 4,
    accountId: '10000001',
    accountName: 'Player2_Guest',
    platform: 'PS4',
    titleId: 'CUSA13543',
    gameTitle: 'Ghost of Tsushima (PS4)',
    saveDir: 'SAVEDATA01',
    sizeBytes: 15_200_000,
    mtime: '2026-12-20T09:00:00Z',
    hasIcon: false,
  },
];

// In-memory store for mock files so upload/restore also works in demo mode
const mockFileStore = new Map<number, Map<string, Buffer>>();

function getMockFilesForIdx(idx: number): Map<string, Buffer> {
  if (!mockFileStore.has(idx)) {
    const entry = MOCK_SAVES.find((s) => s.idx === idx);
    const map = new Map<string, Buffer>();
    map.set(
      'save_data.bin',
      Buffer.from(`MOCK_DECRYPTED_SAVE_${entry?.titleId ?? idx}_${entry?.accountId ?? '0'}_v1`, 'utf-8')
    );
    map.set(
      'sce_sys/param.json',
      Buffer.from(JSON.stringify({ titleId: entry?.titleId, gameTitle: entry?.gameTitle }, null, 2), 'utf-8')
    );
    mockFileStore.set(idx, map);
  }
  return mockFileStore.get(idx)!;
}

export class MockPs5Client implements Ps5Client {
  public readonly isMock = true;
  private mountedIdx: number | null = null;

  constructor(private readonly ip = 'mock-ps5', private readonly port = 8082) {}

  async ping(): Promise<boolean> {
    return true;
  }

  async scanAll(): Promise<ScanResult> {
    return {
      consoleIp: this.ip,
      consolePort: this.port,
      isMock: true,
      scannedAt: new Date().toISOString(),
      users: MOCK_USERS,
      saves: MOCK_SAVES,
    };
  }

  async mountSave(idx: number): Promise<{ mountPoint?: string; accountIdHex?: string }> {
    this.mountedIdx = idx;
    return { mountPoint: '/data/mount_sd', accountIdHex: '0x6B8371C3E8E2D41F' };
  }

  async unmountSave(): Promise<void> {
    this.mountedIdx = null;
  }

  async getIcon(): Promise<Buffer | null> {
    return null;
  }

  async downloadPackagedZip(_idx: number): Promise<Buffer | null> {
    return null;
  }

  async listMountedFiles(): Promise<SaveFileItem[]> {
    if (this.mountedIdx === null) throw new Error('No save mounted');
    const files = getMockFilesForIdx(this.mountedIdx);
    return Array.from(files.entries()).map(([name, buf]) => ({
      name,
      size: buf.byteLength,
      isDir: false,
    }));
  }

  async downloadFile(name: string): Promise<Buffer> {
    if (this.mountedIdx === null) throw new Error('No save mounted');
    const files = getMockFilesForIdx(this.mountedIdx);
    const data = files.get(name);
    if (!data) throw new Error(`Mock file not found: ${name}`);
    return data;
  }

  async uploadFile(name: string, data: Buffer): Promise<void> {
    if (this.mountedIdx === null) throw new Error('No save mounted');
    const files = getMockFilesForIdx(this.mountedIdx);
    files.set(name, data);
  }

  async deleteSave(idx: number): Promise<void> {
    mockFileStore.delete(idx);
  }

  async createPfs(_sizeBytes: number, _isPs4: boolean): Promise<void> {
    this.mountedIdx = 9999;
  }

  async importEncrypted(_data: Buffer, _targetUid: string, _isPs4: boolean): Promise<void> {
    this.mountedIdx = 9999;
  }

  async importFinish(_targetUid: string, _titleId: string, _dirName: string): Promise<void> {
    this.mountedIdx = null;
  }
}
