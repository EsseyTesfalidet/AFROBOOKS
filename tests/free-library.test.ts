import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { FREE_TITLES, freeTitle, freeAvailable, freeAudioAt, freeMediaUrl, type FreeContent } from '../lib/free/catalog';
import { sanitizeChapter } from '../lib/utils/sanitizeChapter';
import { mobileReturnPath } from '../lib/auth/mobileAccess';

test('the free collection contains complete reviewed stories, original credits and a complete classic edition', () => {
  assert.equal(FREE_TITLES.length, 4);
  assert.equal(new Set(FREE_TITLES.map(title=>title.id)).size, 4);
  assert.ok(FREE_TITLES.some(title=>title.language==='Tigrinya'));
  for (const title of FREE_TITLES) {
    assert.ok(title.attribution && title.licenseUrl.startsWith('https://') && title.sourceUrl.startsWith('https://'));
    assert.doesNotMatch(title.license, /NC|ND/);
    const staged = `.vercel/free-library/books/${title.id}.json`;
    // Source bodies are kept in private cloud storage, never in public assets
    // or the app bundle. The local curation cache is optional in CI.
    if(!existsSync(staged))continue;
    const content = JSON.parse(readFileSync(staged, 'utf8')) as FreeContent;
    assert.ok(content.chapters.length > 1);
    content.chapters.forEach((chapter,index)=>{assert.equal(chapter.chapterNumber,index+1);assert.ok(chapter.title&&chapter.content.trim());for(const image of chapter.content.matchAll(/src="([^"]+)"/g))assert.ok(existsSync('.vercel/free-library/assets/'+image[1].replace('/free-library/','')));});
    for(const track of content.tracks){assert.ok(track.durationSeconds>0);assert.ok(freeMediaUrl(track.url));if(track.url.startsWith('/'))assert.ok(existsSync('.vercel/free-library/assets/'+track.url.replace('/free-library/','')));}
    if(title.id==='aesops-fables'){assert.equal(content.chapters.length,285);assert.equal(content.tracks.length,26);assert.match(title.description,/not a recording of the entire collection/);}
  }
});

test('uncleared territories and unknown title IDs cannot grant access to classic files', () => {
  const classic=freeTitle('aesops-fables')!;assert.equal(freeAvailable(classic,'US'),true);assert.equal(freeAvailable(classic,'us'),true);
  for(const country of [null,'','GB','ER','ET','CA','US,CA'])assert.equal(freeAvailable(classic,country),false);
  for(const title of FREE_TITLES.filter(title=>!title.regions.length))assert.equal(freeAvailable(title,null),true);
  for(const id of ['../catalog','../../.env.local','paid-book','AESOPS-FABLES'])assert.equal(freeTitle(id),undefined);
});

test('free narration seeks across recordings without requesting paid playback or arbitrary URLs', () => {
  const tracks=[{id:'main',title:'One',url:'/free-library/audio/i-like-to-read.mp3',durationSeconds:30},{id:'part-1',title:'Two',url:'/free-library/audio/a-very-tall-man.mp3',durationSeconds:40}];
  assert.equal(freeAudioAt(tracks,29).partId,'main');assert.equal(freeAudioAt(tracks,30).partId,'part-1');assert.equal(freeAudioAt(tracks,35).partStartSeconds,30);assert.equal(freeAudioAt(tracks,100).seconds,69.95);assert.equal(freeAudioAt(tracks,NaN).seconds,0);
  assert.throws(()=>freeAudioAt([{...tracks[0],url:'https://evil.example/file.mp3'}],0));assert.throws(()=>freeAudioAt([{...tracks[0],durationSeconds:0}],0));
  assert.equal(freeMediaUrl('https://www.archive.org@evil.example/download/x.mp3'),false);
});

test('illustration rendering accepts only local reviewed images and preserves paid-reader sanitizing', () => {
  const source='<p>ትግርኛ</p><img src="/free-library/images/0087/02.jpg" onerror="alert(1)"/><img src="https://evil.example/pixel"/><script>alert(1)</script>';
  assert.doesNotMatch(sanitizeChapter(source),/<img|script|onerror/);
  const clean=sanitizeChapter(source,true);assert.match(clean,/\/free-library\/images\/0087\/02.jpg/);assert.doesNotMatch(clean,/evil|onerror|script/);
  assert.doesNotMatch(sanitizeChapter('<img src="/free-library/images/../private.jpg">',true),/<img/);
  assert.equal(mobileReturnPath('/free/read/i-like-to-read-tigrinya'),'/free/read/i-like-to-read-tigrinya');
});
