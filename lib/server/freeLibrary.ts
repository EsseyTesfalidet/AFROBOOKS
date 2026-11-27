import 'server-only';
import { freeAvailable, freeTitle, type FreeContent } from '@/lib/free/catalog';
import { getAdminBucket } from '@/lib/firebase/admin';

export async function freeLibraryContent(id: string, country: string | null): Promise<FreeContent | null> {
  // Only authenticated API handlers call this loader. Unknown IDs never become
  // storage paths; reviewed editions retain their country restrictions.
  const title = freeTitle(id);
  if (!title) return null;
  if (!freeAvailable(title, country)) return null;
  const [bytes] = await (await getAdminBucket()).file(`free-library/books/${title.id}.json`).download();
  if (bytes.length > 2_000_000) throw new Error('Free edition exceeds its size limit.');
  return JSON.parse(bytes.toString('utf8')) as FreeContent;
}

export async function freeAssetUrl(file: string) {
  if (!/^(?:images\/\d{4}\/\d{2}\.jpg|audio\/[a-z0-9-]+\.mp3)$/.test(file)) throw new Error('Invalid free media.');
  const [url] = await (await getAdminBucket()).file(`free-library/assets/${file}`).getSignedUrl({ version: 'v4', action: 'read', expires: Date.now() + 4 * 60 * 60 * 1000 });
  return url;
}
