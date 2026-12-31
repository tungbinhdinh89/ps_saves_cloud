import { getCachedTitles, saveCachedTitle } from '../db.js';
import type { Ps5SaveEntry } from './types.js';

function isMissingTitle(save: Ps5SaveEntry): boolean {
  const t = save.gameTitle.trim();
  return !t || t === save.titleId || t.startsWith('sdimg_');
}

async function fetchTitleOnline(titleId: string): Promise<string | null> {
  const id = titleId.toUpperCase().trim();
  const isPs5 = id.startsWith('PPSA');
  const isPs4 = id.startsWith('CUSA');
  if (!isPs5 && !isPs4) return null;

  const url = isPs5 ? `https://prosperopatches.com/${id}` : `https://orbispatches.com/${id}`;
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(4_000),
      headers: { 'User-Agent': 'PS5SaveCloud/1.0' },
    });
    if (!res.ok) return null;
    const html = await res.text();
    const match = html.match(/<title>([^<]+)<\/title>/i);
    if (!match) return null;
    let raw = match[1].trim();
    // Strip "PPSA08329: " prefix and " | ORBISPatches.com" suffix
    raw = raw.replace(new RegExp(`^${id}\\s*:\\s*`, 'i'), '');
    raw = raw.replace(/\s*\|\s*ORBISPatches\.com$/i, '').trim();
    if (!raw || raw.toUpperCase() === id || raw.toLowerCase().includes('not found')) return null;
    return raw;
  } catch {
    return null;
  }
}

/**
 * Resolves real game names for uninstalled PS4/PS5 titles whose names
 * are missing from the PS5's local app.db, caching results in SQLite.
 */
export async function resolveMissingTitles(saves: Ps5SaveEntry[]): Promise<void> {
  // 1. Persist any valid titles already returned by PS5 app.db
  for (const s of saves) {
    if (!isMissingTitle(s)) {
      saveCachedTitle(s.titleId, s.gameTitle);
    }
  }

  const missingIds = Array.from(new Set(saves.filter(isMissingTitle).map((s) => s.titleId)));
  if (missingIds.length === 0) return;

  // 2. Check SQLite cache first
  const cached = getCachedTitles(missingIds);
  const stillMissing: string[] = [];
  for (const id of missingIds) {
    if (!cached.has(id)) stillMissing.push(id);
  }

  // 3. Fetch remaining unique Title IDs online (concurrency = 6)
  const queue = [...stillMissing];
  const workers = Array.from({ length: Math.min(6, queue.length) }, async () => {
    while (queue.length > 0) {
      const id = queue.shift();
      if (!id) break;
      const name = await fetchTitleOnline(id);
      if (name) {
        cached.set(id, name);
        saveCachedTitle(id, name);
      }
    }
  });
  await Promise.all(workers);

  // 4. Apply resolved titles back to saves
  for (const s of saves) {
    if (isMissingTitle(s)) {
      const resolved = cached.get(s.titleId);
      if (resolved) {
        s.gameTitle = resolved;
      } else {
        s.gameTitle = s.titleId;
      }
    }
  }
}
