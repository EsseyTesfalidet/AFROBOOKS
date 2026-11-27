import catalog from '@/content/free-library/catalog.json';

export interface FreeTitle {
  id: string; title: string; author: string; language: string; category: string;
  description: string; cover: string; license: string; licenseUrl: string;
  sourceUrl: string; audioSourceUrl?: string; sourceName: string; narrator?: string;
  attribution: string; regions: string[]; hasAudio: boolean; reviewedAt: string;
}
export interface FreeChapter { id: string; title: string; chapterNumber: number; content: string; isPreview: boolean }
export interface FreeTrack { id: string; title: string; url: string; durationSeconds: number }
export interface FreeContent { chapters: FreeChapter[]; tracks: FreeTrack[] }
export const FREE_TITLES = catalog as FreeTitle[];
export const freeTitle = (id: string) => FREE_TITLES.find(title => title.id === id);
export const freeAvailable = (title: FreeTitle, country: string | null) => !title.regions.length || title.regions.includes(country?.toUpperCase() || '');

export function freeAudioAt(tracks: FreeTrack[], position: number) {
  if (!tracks.length || tracks.some(track => !Number.isFinite(track.durationSeconds) || track.durationSeconds <= 0 || !freeMediaUrl(track.url))) throw new Error('This recording is unavailable.');
  const total = tracks.reduce((sum, track) => sum + track.durationSeconds, 0);
  const seconds = Math.max(0, Math.min(Number.isFinite(position) ? position : 0, total - .05));
  let start = 0;
  for (const track of tracks) {
    if (seconds < start + track.durationSeconds) return { url: track.url, seconds, partId: track.id, partStartSeconds: start };
    start += track.durationSeconds;
  }
  throw new Error('This recording is unavailable.');
}

export function freeMediaUrl(url: string) {
  if(/^\/free-library\/audio\/[a-z0-9-]+\.mp3$/.test(url) || /^https:\/\/www\.archive\.org\/download\/aesop_fables_volume_one_librivox\/fables_01_\d{2}_aesop\.mp3$/.test(url))return true;
  try{const value=new URL(url);return value.protocol==='https:'&&value.hostname==='storage.googleapis.com'&&!value.username&&!value.password&&/^\/[^/]+\/free-library\/assets\/audio\/[a-z0-9-]+\.mp3$/.test(value.pathname);}catch{return false;}
}

export function freeIllustrationUrl(url: string){
  if(/^\/free-library\/images\/\d{4}\/\d{2}\.jpg$/.test(url))return true;
  try{const value=new URL(url);return value.protocol==='https:'&&value.hostname==='storage.googleapis.com'&&!value.username&&!value.password&&/^\/[^/]+\/free-library\/assets\/images\/\d{4}\/\d{2}\.jpg$/.test(value.pathname);}catch{return false;}
}
