import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { getBackupById, getStorageConfig } from '../db.js';
import type { Ps5Client } from '../ps5/garlicClient.js';
import type { BackupManifest, JobProgress } from '../ps5/types.js';
import { createJob } from './backupEngine.js';
import { downloadGoogleDriveZip, downloadOneDriveZip } from './cloudOAuth.js';
import { downloadNasBackupZip } from './nasClient.js';

export interface RestoreRequestItem {
  backupId?: string;
  targetAccountId: string;
  source?: 'local' | 'nas' | 'gdrive' | 'onedrive';
  remoteDir?: string;
  zipFileId?: string;
  manifest?: BackupManifest;
}

/**
 * Restores backed-up decrypted saves from Local, NAS, Google Drive, or OneDrive
 * to a target PS5 console (supporting cross-console & cross-account mapping).
 */
export async function restoreBackupsToConsole(
  client: Ps5Client,
  items: RestoreRequestItem[]
): Promise<JobProgress> {
  const job = createJob('restore', items.length, `Starting restore of ${items.length} saves...`);

  (async () => {
    const cfg = getStorageConfig();

    let targetSaves;
    try {
      const scan = await client.scanAll();
      targetSaves = scan.saves;
    } catch (err) {
      job.status = 'failed';
      job.errors.push(`Failed to scan target PS5: ${err instanceof Error ? err.message : String(err)}`);
      job.finishedAt = new Date().toISOString();
      return;
    }

    for (const item of items) {
      const backup = item.manifest ?? (item.backupId ? getBackupById(item.backupId) : null);
      if (!backup) {
        job.errors.push(`Backup metadata not found: ${item.backupId ?? 'unknown'}`);
        job.completed += 1;
        continue;
      }

      const source = item.source ?? 'local';
      job.currentItem = `${backup.gameTitle} (${backup.titleId})`;
      job.currentFile = `Fetching from ${source}...`;
      job.message = `Preparing restore for ${backup.gameTitle}...`;

      try {
        let zipBuffer: Buffer;
        if (source === 'nas') {
          if (!item.remoteDir) throw new Error('Missing remoteDir for NAS restore');
          job.message = `Downloading ${backup.gameTitle} from NAS...`;
          zipBuffer = await downloadNasBackupZip(cfg.nas, item.remoteDir);
        } else if (source === 'gdrive') {
          if (!item.zipFileId) throw new Error('Missing zipFileId for Google Drive restore');
          job.message = `Downloading ${backup.gameTitle} from Google Drive...`;
          zipBuffer = await downloadGoogleDriveZip(item.zipFileId);
        } else if (source === 'onedrive') {
          if (!item.zipFileId) throw new Error('Missing zipFileId for OneDrive restore');
          job.message = `Downloading ${backup.gameTitle} from OneDrive...`;
          zipBuffer = await downloadOneDriveZip(item.zipFileId);
        } else {
          const zipPath = path.join(backup.backupPath, 'save_decrypted.zip');
          if (!fs.existsSync(zipPath)) {
            throw new Error(`Backup archive missing at ${zipPath}`);
          }
          zipBuffer = fs.readFileSync(zipPath);
        }

        const cleanBackupDir = backup.saveDir.replace(/^(?:[A-Z0-9]+_)?sdimg_/i, '');
        const matchingSlot = targetSaves.find((s) => {
          const cleanTargetDir = s.saveDir.replace(/^(?:[A-Z0-9]+_)?sdimg_/i, '');
          return (
            s.accountId === item.targetAccountId &&
            s.titleId.toUpperCase() === backup.titleId.toUpperCase() &&
            (s.saveDir === backup.saveDir || cleanTargetDir === cleanBackupDir)
          );
        });

        const zip = new AdmZip(zipBuffer);
        const rawEntries = zip.getEntries().filter((e) => !e.isDirectory);
        // Skip pseudo-file directory entries (e.g. "sce_sys" when "sce_sys/param.sfo" is also in the zip)
        const entries = rawEntries.filter(
          (e) =>
            !rawEntries.some(
              (other) =>
                other.entryName !== e.entryName &&
                other.entryName.replace(/\\/g, '/').startsWith(`${e.entryName.replace(/\\/g, '/').replace(/\/+$/, '')}/`)
            )
        );
        const totalUncompressed = entries.reduce((sum, e) => sum + (e.header.size || 0), 0);

        // Detect if this archive is an encrypted PFS container (from /api/cloud/package)
        const hasParamSfo = entries.some((e) => e.entryName.replace(/\\/g, '/').toLowerCase().endsWith('sce_sys/param.sfo'));
        const encryptedImgEntry = !hasParamSfo
          ? entries.find((e) => /(^|\/)sdimg_/i.test(e.entryName) && !e.entryName.endsWith('.bin'))
          : undefined;

        if (encryptedImgEntry) {
          const data = encryptedImgEntry.getData();
          job.currentFile = encryptedImgEntry.entryName;
          job.message = `Importing encrypted save image for ${backup.gameTitle}...`;
          await client.importEncrypted(data, item.targetAccountId, backup.platform === 'PS4');
          job.bytesTransferred = (job.bytesTransferred ?? 0) + data.byteLength;
          const cleanDirName = backup.saveDir.replace(/^(?:[A-Z0-9]+_)?sdimg_/i, '');
          job.message = `Finalizing & resigning ${backup.gameTitle}...`;
          await client.importFinish(item.targetAccountId, backup.titleId, cleanDirName);
        } else if (matchingSlot) {
          // Keep target account's native sce_sys/param.sfo & keystone intact when restoring into an existing slot
          const dataEntries = entries.filter(
            (e) => !e.entryName.replace(/\\/g, '/').toLowerCase().startsWith('sce_sys/')
          );
          const toUpload = dataEntries.length > 0 ? dataEntries : entries;
          await client.mountSave(matchingSlot.idx);
          try {
            for (let ei = 0; ei < toUpload.length; ei++) {
              const entry = toUpload[ei];
              const data = entry.getData();
              job.currentFile = `${entry.entryName} (${ei + 1}/${toUpload.length})`;
              job.message = `Restoring ${backup.gameTitle} → ${entry.entryName}`;
              await client.uploadFile(entry.entryName, data);
              job.bytesTransferred = (job.bytesTransferred ?? 0) + data.byteLength;
            }
          } finally {
            await client.unmountSave().catch(() => {});
          }
        } else {
          // Save slot does not exist on target PS5 (deleted or new console): create new PFS container & import!
          job.message = `Creating new save container on PS5 for ${backup.gameTitle}...`;
          await client.createPfs(totalUncompressed, backup.platform === 'PS4');
          try {
            for (let ei = 0; ei < entries.length; ei++) {
              const entry = entries[ei];
              const data = entry.getData();
              job.currentFile = `${entry.entryName} (${ei + 1}/${entries.length})`;
              job.message = `Importing ${backup.gameTitle} → ${entry.entryName}`;
              await client.uploadFile(entry.entryName, data);
              job.bytesTransferred = (job.bytesTransferred ?? 0) + data.byteLength;
            }
            const cleanDirName = backup.saveDir.replace(/^(?:[A-Z0-9]+_)?sdimg_/i, '');
            job.message = `Finalizing & resigning ${backup.gameTitle}...`;
            await client.importFinish(item.targetAccountId, backup.titleId, cleanDirName);
          } catch (innerErr) {
            await client.unmountSave().catch(() => {});
            throw innerErr;
          }
        }

        job.completed += 1;
        job.message = `Restored ${backup.gameTitle}`;
      } catch (err) {
        job.errors.push(`${backup.gameTitle} (${backup.titleId}): ${err instanceof Error ? err.message : String(err)}`);
        job.completed += 1;
      }
    }

    job.status = job.errors.length === items.length && items.length > 0 ? 'failed' : 'completed';
    job.currentItem = '';
    job.currentFile = '';
    job.message = `Restore finished (${job.completed - job.errors.length}/${job.total} succeeded)`;
    job.finishedAt = new Date().toISOString();
  })();

  return job;
}
