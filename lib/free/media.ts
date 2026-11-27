import archives from '@/content/free-library/audio-archives.json';

const approvedArchives = new Set(archives);

export function approvedArchiveAudioUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !['archive.org', 'www.archive.org'].includes(url.hostname) || url.port || url.username || url.password || url.search || url.hash) return false;
    const match = /^\/download\/([a-zA-Z0-9_-]+)\/([a-zA-Z0-9_.-]+\.mp3)$/.exec(url.pathname);
    return !!match && approvedArchives.has(match[1]);
  } catch { return false; }
}
