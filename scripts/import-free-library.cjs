// Explicit, resumable maintenance command. Source bodies/media stay in memory
// until written to private Firebase Storage; only metadata and cover previews
// are written locally. Never invoked by a build, request, or deployment hook.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { storyEdition, classicManifest, classicChapter, librivoxRecording } = require('./lib/free-import.cjs');
const plan = require('../content/free-library/import-plan.json');
const audioPlan = require('../content/free-library/audio-plan.json');
const archives = require('../content/free-library/audio-archives.json');
const catalogPath = path.resolve('content/free-library/catalog.json');
const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
const upload = process.argv.includes('--upload');
const reviewedAt = new Date().toISOString().slice(0, 10);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const auditPath = path.resolve('content/free-library/import-audit.json');
const audit = fs.existsSync(auditPath) ? JSON.parse(fs.readFileSync(auditPath, 'utf8')) : { editions: {} };
const report = { titles: 0, newEditions: 0, privateObjects: 0, bytes: 0 };
let bucket;
let storyIndex;

async function fetchBytes(url, maximum = 6_000_000) {
  const parsed = new URL(url);
  assert.ok(parsed.protocol === 'https:' && ['raw.githubusercontent.com', 'api.github.com', 'www.storybookscanada.ca', 'standardebooks.org', 'librivox.org'].includes(parsed.hostname), 'Unapproved source host');
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await fetch(url, { signal: AbortSignal.timeout(30000), headers: { 'User-Agent': 'AfroNarra-open-content-curation', 'Accept': '*/*' } });
    if ([429, 502, 503, 504].includes(response.status) && attempt < 2) { await response.body?.cancel(); continue; }
    assert.ok(response.ok, `Source unavailable (${response.status}): ${parsed.pathname}`);
    const chunks = []; let length = 0;
    for await (const chunk of response.body) {
      length += chunk.length; assert.ok(length <= maximum, 'Source exceeds its size limit'); chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
}
const fetchText = async url => (await fetchBytes(url)).toString('utf8');

async function mapLimit(items, limit, perform) {
  let index = 0, failure;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (!failure && index < items.length) {
      const item = items[index++];
      try { await perform(item); } catch (error) { failure = error; }
    }
  }));
  if (failure) throw failure;
}

async function store(target, bytes, type) {
  assert.match(target, /^free-library\/(?:books\/[a-z0-9-]+\.json|assets\/(?:images\/\d{4}\/\d{2}\.jpg|audio\/[a-z0-9-]+\.mp3))$/);
  assert.ok(bytes.length > 0 && bytes.length <= 6_000_000);
  report.privateObjects++; report.bytes += bytes.length;
  if (!upload) return;
  const file = bucket.file(target), [exists] = await file.exists();
  if (exists) {
    const [metadata] = await file.getMetadata();
    const md5 = createHash('md5').update(bytes).digest('base64');
    assert.equal(metadata.md5Hash, md5, 'Refusing to overwrite a different existing edition or media object');
    assert.ok(!metadata.metadata?.firebaseStorageDownloadTokens, 'Existing media has a public download token');
    return;
  }
  await file.save(bytes, { resumable: false, preconditionOpts: { ifGenerationMatch: 0 }, metadata: { contentType: type, cacheControl: 'private, no-store', metadata: { afronarraFreeLibrary: 'true', sha256: sha256(bytes) } } });
}

async function saveEdition(item, content, sourceAudit) {
  assert.ok(content.chapters.length > 1 && content.chapters.length <= 1000);
  assert.ok(content.chapters.every((chapter, index) => chapter.chapterNumber === index + 1 && chapter.title && chapter.content));
  const bytes = Buffer.from(JSON.stringify(content));
  assert.ok(bytes.length < 2_000_000, 'Edition exceeds the reader size limit');
  await store(`free-library/books/${item.id}.json`, bytes, 'application/json');
  if (upload) {
    const [stored] = await bucket.file(`free-library/books/${item.id}.json`).download();
    assert.equal(sha256(stored), sha256(bytes), 'Cloud edition verification failed');
  }
  const existing = catalog.findIndex(title => title.id === item.id);
  if (existing < 0) catalog.push(item); else catalog[existing] = item;
  audit.editions[item.id] = { ...sourceAudit, chapters: content.chapters.length, recordings: content.tracks.length, bytes: bytes.length, cloudSha256: sha256(bytes), reviewedAt, metadata: item };
  report.newEditions++;
  // A progress checkpoint contains metadata only, allowing interrupted imports
  // to resume without creating duplicate titles or saving whole books locally.
  if (upload) fs.writeFileSync(auditPath, JSON.stringify(audit, null, 2) + '\n');
  console.log(`${upload ? 'Imported' : 'Reviewed'} ${item.id}: ${content.chapters.length} chapters, ${content.tracks.length} recordings`);
}

async function alreadyImported(id) {
  const record = audit.editions[id], title = catalog.find(item => item.id === id) || record?.metadata;
  if (!title || !record) return false;
  if (title.cover && !fs.existsSync('public' + title.cover)) return false;
  if (upload) {
    const [bytes] = await bucket.file(`free-library/books/${id}.json`).download();
    assert.equal(sha256(bytes), record.cloudSha256, 'Stored edition differs from its import audit');
  }
  if (!catalog.some(item => item.id === id)) catalog.push(title);
  console.log('Verified existing edition: ' + id);
  return true;
}

async function importStory(file) {
  assert.match(file, /^\d{4}_[a-z0-9-]+\.md$/);
  const number = file.slice(0, 4), id = file.slice(5, -3);
  if (await alreadyImported(id)) return;
  const source = `https://raw.githubusercontent.com/global-asp/asp-source/${plan.aspRevision}/en/${file}`;
  const storyUrl = `https://www.storybookscanada.ca/stories/en/${number}/`;
  const [raw, page] = await Promise.all([fetchText(source), fetchText(storyUrl)]);
  const indexLine = storyIndex.split('\n').find(line => line.startsWith(number + ' |'));
  const originalLicense = indexLine?.match(/\[CC-BY\]\((https?:\/\/creativecommons\.org\/licenses\/by\/(?:2\.5|3\.0|4\.0)\/)\)/)?.[1];
  const edition = storyEdition(raw, page, number, originalLicense);
  await mapLimit(edition.images, 3, async image => {
    const bytes = await fetchBytes(new URL(image, storyUrl));
    assert.ok(bytes[0] === 255 && bytes[1] === 216, 'Expected an actual JPEG illustration');
    await store('free-library/assets' + image, bytes, 'image/jpeg');
    if (image.endsWith('/01.jpg') && upload) {
      const sharp = require('sharp');
      const preview = await sharp(bytes).rotate().resize({ width: 400, height: 600, fit: 'contain', background: '#f3ede1' }).jpeg({ quality: 80 }).toBuffer();
      fs.mkdirSync('public/free-library/covers', { recursive: true });
      fs.writeFileSync(`public/free-library/covers/${number}.jpg`, preview);
    }
  });
  const audio = await fetchBytes(new URL(edition.recording, storyUrl));
  const { MPEGDecoder } = await import('mpg123-decoder');
  const decoder = new MPEGDecoder(); await decoder.ready;
  let seconds;
  try {
    const decoded = decoder.decode(audio);
    seconds = Math.round(decoded.samplesDecoded / decoded.sampleRate * 1000) / 1000;
    assert.ok(seconds > 0 && Number.isFinite(seconds), 'Unreadable narration');
  } finally { decoder.free(); }
  await store(`free-library/assets/audio/${id}.mp3`, audio, 'audio/mpeg');
  const tracks = [{ id: 'main', title: 'Full story', url: `/free-library/audio/${id}.mp3`, durationSeconds: seconds }];
  const item = { id, title: edition.title, author: edition.author, language: 'English', category: 'African stories',
    description: `An illustrated African story by ${edition.author}, with a full English recording by ${edition.narrator}.`,
    cover: `/free-library/covers/${number}.jpg`, license: edition.license, licenseUrl: edition.licenseUrl, sourceUrl: storyUrl,
    sourceName: 'African Storybook / Storybooks Canada', narrator: edition.narrator,
    attribution: `${edition.title}. Written by ${edition.author}; illustrated by ${edition.illustrator}. Narration by ${edition.narrator}. African Storybook, via Global African Storybook and Storybooks Canada. Licensed under ${edition.license}. Layout adapted for AfroNarra; source wording retained. Cover resized with a plain margin.`,
    regions: [], hasAudio: true, reviewedAt, provenance: { text: source, sha256: sha256(raw), media: storyUrl, mediaPageSha256: sha256(page) } };
  await saveEdition(item, { chapters: edition.chapters, tracks }, { source, sourceSha256: sha256(raw), sourceIndexSha256: sha256(storyIndex), mediaPageSha256: sha256(page), license: edition.license });
}

async function importClassic(edition) {
  assert.match(edition, /^[a-z0-9-]+\/[a-z0-9-]+(?:\/[a-z0-9-]+)?$/);
  const id = edition.split('/')[1];
  if (await alreadyImported(id)) return;
  const repo = 'standardebooks/' + edition.replaceAll('/', '_');
  const revision = await classicRevision(repo);
  assert.match(revision, /^[a-f0-9]{40}$/);
  const base = `https://raw.githubusercontent.com/${repo}/${revision}/`;
  const [opf, license] = await Promise.all([fetchText(base + 'src/epub/content.opf'), fetchText(base + 'LICENSE.md')]);
  assert.ok(license.includes('United States public domain') && license.includes('CC0 1.0 Universal Public Domain Dedication'), 'Classic license requires review');
  const sourceUrl = 'https://standardebooks.org/ebooks/' + edition;
  const manifest = classicManifest(opf, sourceUrl), chapters = [], sources = [];
  for (let index = 0; index < manifest.chapters.length; index += 4) {
    const group = await Promise.all(manifest.chapters.slice(index, index + 4).map(async entry => {
      const url = base + 'src/epub/' + entry.file, raw = await fetchText(url);
      return { entry, raw, url };
    }));
    for (const { entry, raw, url } of group) {
      const chapter = classicChapter(raw, entry.id);
      chapters.push({ id: entry.id, chapterNumber: chapters.length + 1, ...chapter, isPreview: true });
      sources.push({ url, sha256: sha256(raw) });
    }
  }
  const item = { id, title: manifest.title, author: manifest.author, language: 'English', category: 'Classics',
    description: `Read ${manifest.title} by ${manifest.author}. This free text edition follows the original chapter order, including available front matter and notes. Currently cleared for readers in the United States.`,
    cover: '', license: 'U.S. public domain; editorial contributions CC0', licenseUrl: 'https://standardebooks.org/about/standard-ebooks-and-the-public-domain',
    sourceUrl, sourceName: 'Standard Ebooks',
    attribution: `${manifest.title}, by ${manifest.author}. Edition prepared by Standard Ebooks.${manifest.contributors.length ? ' Edition contributors: ' + manifest.contributors.join('; ') + '.' : ''} Source text believed to be in the U.S. public domain; Standard Ebooks contributors dedicate their contributions under CC0. Text cleared for the United States only in this collection. Layout adapted for AfroNarra; original wording retained. Decorative publisher pages and artwork omitted; source link provides the original layout.`,
    regions: ['US'], hasAudio: false, reviewedAt, provenance: { text: base + 'src/epub/content.opf', sha256: sha256(opf), revision, licenseSha256: sha256(license) } };
  const selectedRecording = audioPlan.find(recording => recording.id === id);
  const audio = selectedRecording ? await importRecording(selectedRecording) : null;
  if (audio) {
    item.hasAudio = true; item.audioComplete = true;
    item.audioSourceUrl = selectedRecording.sourceUrl; item.narrator = selectedRecording.narrator;
    item.sourceName = 'Standard Ebooks / LibriVox';
    item.description += ' Includes a complete English audiobook. The recording’s edition and chapter divisions may differ from the text edition.';
    item.attribution += ` Complete English recording by ${audio.readers.join('; ') || selectedRecording.narrator}, via LibriVox, public domain in the United States. Audio edition: ${selectedRecording.title}. Recording chapter divisions follow the original audio edition; text and audio are not synchronized.`;
    item.provenance.audio = selectedRecording.sourceUrl;
    item.provenance.audioPageSha256 = audio.pageSha256;
  }
  await saveEdition(item, { chapters, tracks: audio?.tracks || [] }, { source: sourceUrl, revision, licenseSha256: sha256(license), sources, ...(audio ? { audio: { source: selectedRecording.sourceUrl, complete: true, archiveId: selectedRecording.archiveId, sections: audio.tracks.length, durationSeconds: audio.durationSeconds, pageSha256: audio.pageSha256, readers: audio.readers, streamChecks: audio.streamChecks } } : {}) });
}

async function classicRevision(repo) {
  // Read the public Git reference without consuming a catalog API quota or
  // checking out source books onto the user's computer.
  const { promisify } = require('node:util');
  const { execFile } = require('node:child_process');
  assert.match(repo, /^standardebooks\/[a-z0-9_-]+$/);
  const { stdout } = await promisify(execFile)('git', ['ls-remote', '--exit-code', `https://github.com/${repo}.git`, 'HEAD'], { timeout: 45000, maxBuffer: 4096 });
  const revision = stdout.match(/^([a-f0-9]{40})\s+HEAD\s*$/)?.[1];
  assert.ok(revision, 'Unable to pin the classic edition');
  return revision;
}

async function importRecording(expected) {
  assert.ok(archives.includes(expected.archiveId), 'Recording archive is not approved');
  const page = await fetchText(expected.sourceUrl);
  const recording = librivoxRecording(page, expected);
  const streamChecks = [];
  for (const track of recording.tracks) {
    // Verify a tiny byte range. Whole recordings are neither downloaded nor
    // copied to local disk or platform storage; the approved source streams them.
    const response = await fetch(track.url, { headers: { Range: 'bytes=0-127' }, signal: AbortSignal.timeout(30000) });
    assert.equal(response.status, 206, `Recording does not support streaming: ${expected.id} ${track.id}`);
    assert.ok(/audio\/mpeg|application\/octet-stream/.test(response.headers.get('content-type') || ''), 'Unexpected recording media type');
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(bytes.length, 128, 'Expected a small recording range');
    streamChecks.push({ partId: track.id, status: response.status, bytes: bytes.length });
  }
  return { ...recording, pageSha256: sha256(page), streamChecks };
}

async function main() {
  assert.ok(process.argv.includes('--review') || upload, 'Use --review (read-only) or --upload (private cloud import)');
  assert.equal(new Set(audioPlan.map(recording => recording.id)).size, 10);
  assert.ok(audioPlan.every(recording => plan.classicEditions.some(edition => edition.split('/')[1] === recording.id)));
  if (upload) {
    require('@next/env').loadEnvConfig(process.cwd()); require('tsx/cjs');
    const { getAdminBucket, getAdminDb } = require('../lib/firebase/admin.ts');
    assert.equal((await getAdminDb()).projectId, 'campusconnect-fecb1');
    bucket = await getAdminBucket();
    assert.equal(bucket.name, 'campusconnect-fecb1.firebasestorage.app');
  }
  storyIndex = await fetchText(`https://raw.githubusercontent.com/global-asp/asp-source/${plan.aspRevision}/en/README.md`);
  await mapLimit(plan.storyFiles, 3, importStory);
  await mapLimit(plan.classicEditions, 2, importClassic);
  const order = ['a-very-tall-man', 'i-like-to-read', 'i-like-to-read-tigrinya', 'aesops-fables', ...plan.storyFiles.map(file => file.slice(5, -3)), ...plan.classicEditions.map(edition => edition.split('/')[1])];
  assert.ok(catalog.every(title => order.includes(title.id)), 'Catalog contains an unreviewed edition');
  catalog.sort((left, right) => order.indexOf(left.id) - order.indexOf(right.id));
  assert.equal(catalog.length, plan.targetCount, 'Import must produce exactly the reviewed batch size');
  assert.equal(new Set(catalog.map(title => title.id)).size, plan.targetCount);
  if (upload) {
    for (const title of catalog) {
      const [bytes] = await bucket.file(`free-library/books/${title.id}.json`).download();
      const content = JSON.parse(bytes.toString('utf8'));
      assert.ok(content.chapters.length > 1);
      assert.equal(content.tracks.length > 0, title.hasAudio);
    }
    const denied = await fetch(`https://storage.googleapis.com/${bucket.name}/free-library/books/counting-animals.json`, { headers: { Range: 'bytes=0-1' } });
    assert.ok([401, 403, 404].includes(denied.status), 'Raw books must stay private'); await denied.body?.cancel();
    fs.writeFileSync(catalogPath, JSON.stringify(catalog, null, 2) + '\n');
    audit.summary = { titles: catalog.length, africanStoryEditions: catalog.filter(t => t.category === 'African stories').length, classics: catalog.filter(t => t.category === 'Classics').length, withAudio: catalog.filter(t => t.hasAudio).length, reviewedAt, privateCloudOnly: true };
    fs.writeFileSync(auditPath, JSON.stringify(audit, null, 2) + '\n');
  }
  report.titles = catalog.length;
  console.log(JSON.stringify({ ...report, mode: upload ? 'private cloud import' : 'read-only review', fullContentSavedLocally: false }, null, 2));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
