import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import archiver from 'archiver';
import AdmZip from 'adm-zip';
import { deleteBackupsBySlot, getLatestBackupBySave, getStorageConfig, insertBackup } from '../db.js';
import type { Ps5Client } from '../ps5/garlicClient.js';
import type { BackupManifest, BackupTargets, JobProgress, Ps5SaveEntry } from '../ps5/types.js';
import { uploadBackupToGoogleDrive, uploadBackupToOneDrive } from './cloudOAuth.js';
import { sanitizeSegment, syncBackupToCloud } from './cloudSync.js';
import { uploadBackupToNas } from './nasClient.js';

const jobs = new Map<string, JobProgress>();

export function getJob(jobId: string): JobProgress | null {
  return jobs.get(jobId) ?? null;
}

export function listJobs(): JobProgress[] {
  return Array.from(jobs.values()).sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 20);
}

export function createJob(type: JobProgress['type'], total: number, message: string): JobProgress {
  const job: JobProgress = {
    id: crypto.randomUUID(),
    type,
    status: 'running',
    total,
    completed: 0,
    currentItem: '',
    currentFile: '',
    bytesTransferred: 0,
    message,
    errors: [],
    startedAt: new Date().toISOString(),
  };
  jobs.set(job.id, job);
  return job;
}

async function createZipFromBuffers(entries: Array<{ name: string; data: Buffer }>): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const archive = archiver('zip', { zlib: { level: 6 } });
    archive.on('data', (chunk: Buffer) => chunks.push(chunk));
    archive.on('end', () => resolve(Buffer.concat(chunks)));
    archive.on('error', reject);

    for (const entry of entries) {
      archive.append(entry.data, { name: entry.name });
    }
    archive.finalize();
  });
}

function computeZipContentHash(zipBuffer: Buffer): { sha256: string; fileCount: number } {
  const zip = new AdmZip(zipBuffer);
  const entries = zip.getEntries().filter((e) => !e.isDirectory).sort((a, b) => a.entryName.localeCompare(b.entryName));
  const hash = crypto.createHash('sha256');
  for (const e of entries) {
    hash.update(e.entryName);
    hash.update(e.getData());
  }
  return { sha256: hash.digest('hex'), fileCount: entries.length };
}

export async function backupSavesFromConsole(
  client: Ps5Client,
  consoleIp: string,
  savesToBackup: Ps5SaveEntry[],
  skipUnchanged = true,
  targets?: BackupTargets
): Promise<JobProgress> {
  const job = createJob('backup', savesToBackup.length, `Starting backup of ${savesToBackup.length} saves...`);

  // Run sequentially in background so PS5 only mounts 1 save at a time
  (async () => {
    const cfg = getStorageConfig();
    const useNas = targets ? Boolean(targets.nas) : (cfg.nas.enabled && Boolean(cfg.nas.host));
    const useGdrive = targets ? Boolean(targets.gdrive) : (cfg.cloudEnabled && cfg.autoSyncAfterBackup && cfg.cloudProvider === 'gdrive');
    const useOnedrive = targets ? Boolean(targets.onedrive) : (cfg.cloudEnabled && cfg.autoSyncAfterBackup && cfg.cloudProvider === 'onedrive');
    const useRclone = !targets && cfg.cloudEnabled && cfg.autoSyncAfterBackup && cfg.cloudProvider === 'rclone';

    for (const save of savesToBackup) {
      job.currentItem = `${save.gameTitle} (${save.titleId})`;
      job.currentFile = save.saveDir;
      job.message = `Mounting ${save.gameTitle}...`;

      try {
        let zipBuffer: Buffer | null = null;
        let iconBuffer: Buffer | null = null;

        // Mount save and download truly decrypted files (not /api/cloud/package encrypted container)
        await client.mountSave(save.idx);
        try {
          iconBuffer = await client.getIcon();

          job.message = `Listing decrypted files for ${save.gameTitle}...`;
          const rawFiles = await client.listMountedFiles();
          // Skip directory entries (e.g. "sce_sys" when "sce_sys/param.sfo" exists)
          const files = rawFiles.filter(
            (f) => !rawFiles.some((other) => other.name !== f.name && other.name.startsWith(`${f.name.replace(/\/+$/, '')}/`))
          );
          const buffers: Array<{ name: string; data: Buffer }> = [];
          for (let fi = 0; fi < files.length; fi++) {
            const f = files[fi];
            job.currentFile = `${f.name} (${fi + 1}/${files.length})`;
            job.message = `Downloading ${save.gameTitle} → ${f.name}`;
            const data = await client.downloadFile(f.name);
            job.bytesTransferred = (job.bytesTransferred ?? 0) + data.byteLength;
            buffers.push({ name: f.name, data });
          }
          job.currentFile = 'save_decrypted.zip';
          job.message = `Compressing ${save.gameTitle}...`;
          zipBuffer = await createZipFromBuffers(buffers);
        } finally {
          await client.unmountSave().catch(() => {});
        }

        const { sha256, fileCount } = computeZipContentHash(zipBuffer);

        const latest = getLatestBackupBySave(save.accountId, save.titleId, save.saveDir);
        if (skipUnchanged && latest && latest.sha256 === sha256) {
          job.completed += 1;
          job.message = `Skipped unchanged: ${save.gameTitle} (${save.saveDir})`;
          continue;
        }

        const createdAt = save.mtime || new Date().toISOString();
        const targetDir = path.join(
          cfg.localBackupDir,
          `${sanitizeSegment(save.accountId)}_${sanitizeSegment(save.accountName)}`,
          save.platform,
          sanitizeSegment(save.titleId),
          sanitizeSegment(save.saveDir)
        );
        fs.mkdirSync(targetDir, { recursive: true });

        const zipPath = path.join(targetDir, 'save_decrypted.zip');
        fs.writeFileSync(zipPath, zipBuffer);

        let hasIcon = false;
        if (iconBuffer && iconBuffer.byteLength > 0) {
          fs.writeFileSync(path.join(targetDir, 'icon0.png'), iconBuffer);
          hasIcon = true;
        }

        const manifest: BackupManifest = {
          id: crypto.randomUUID(),
          sourceConsoleIp: consoleIp,
          accountId: save.accountId,
          accountName: save.accountName,
          platform: save.platform,
          titleId: save.titleId,
          gameTitle: save.gameTitle,
          saveDir: save.saveDir,
          sizeBytes: zipBuffer.byteLength,
          sha256,
          fileCount,
          createdAt,
          backupPath: targetDir,
          hasIcon,
          cloudSynced: false,
        };

        fs.writeFileSync(path.join(targetDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
        // Overwrite existing record for this slot instead of piling up duplicates
        deleteBackupsBySlot(save.accountId, save.titleId, save.saveDir);
        insertBackup(manifest);

        // Also save user avatar into account backup folder if cached
        const cachedAvatar = path.resolve(process.cwd(), '..', 'data', 'avatars', `${sanitizeSegment(save.accountId)}.png`);
        if (fs.existsSync(cachedAvatar)) {
          const accountRoot = path.join(
            cfg.localBackupDir,
            `${sanitizeSegment(save.accountId)}_${sanitizeSegment(save.accountName)}`
          );
          fs.copyFileSync(cachedAvatar, path.join(accountRoot, 'avatar.png'));
        }

        if (useNas && cfg.nas.host) {
          job.currentFile = `NAS:${save.platform}/${save.titleId}`;
          job.message = `Uploading ${save.gameTitle} to NAS (${save.platform})...`;
          await uploadBackupToNas(cfg.nas, manifest);
        }

        if (useGdrive) {
          job.currentFile = `GDrive:${save.platform}/${save.titleId}`;
          job.message = `Uploading ${save.gameTitle} to Google Drive...`;
          await uploadBackupToGoogleDrive(manifest);
        }

        if (useOnedrive) {
          job.currentFile = `OneDrive:${save.platform}/${save.titleId}`;
          job.message = `Uploading ${save.gameTitle} to OneDrive...`;
          await uploadBackupToOneDrive(manifest);
        }

        if (useRclone) {
          job.message = `Syncing ${save.gameTitle} to Rclone...`;
          await syncBackupToCloud(manifest);
        }

        job.completed += 1;
        job.message = `Backed up ${save.gameTitle}`;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        job.errors.push(`${save.gameTitle} (${save.titleId}): ${msg}`);
        job.completed += 1;
      }
    }

    job.status = job.errors.length === savesToBackup.length && savesToBackup.length > 0 ? 'failed' : 'completed';
    job.currentItem = '';
    job.currentFile = '';
    job.message = `Backup finished (${job.completed - job.errors.length}/${job.total} succeeded)`;
    job.finishedAt = new Date().toISOString();
  })();

  return job;
}
