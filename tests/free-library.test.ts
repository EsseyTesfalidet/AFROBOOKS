import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { FREE_TITLES, freeTitle, freeAvailable, freeAudioAt, freeMediaUrl } from '../lib/free/catalog';
import { sanitizeChapter } from '../lib/utils/sanitizeChapter';
import { mobileReturnPath } from '../lib/auth/mobileAccess';

test('the 70-edition collection retains source rights, original credits and verified cloud-only import records', () => {
  assert.equal(FREE_TITLES.length, 70);
  assert.equal(new Set(FREE_TITLES.map(title=>title.id)).size, 70);
  assert.ok(FREE_TITLES.some(title=>title.language==='Tigrinya'));
  assert.equal(FREE_TITLES.filter(title=>title.category==='African stories').length,30);
  assert.equal(FREE_TITLES.filter(title=>title.category==='Classics').length,40);
  assert.equal(FREE_TITLES.filter(title=>title.hasAudio).length,40);
  assert.equal(FREE_TITLES.filter(title=>title.audioComplete).length,10);
  const audit=JSON.parse(readFileSync('content/free-library/import-audit.json','utf8'));
  assert.equal(audit.summary.privateCloudOnly,true);
  const originals=new Set(['a-very-tall-man','i-like-to-read','i-like-to-read-tigrinya','aesops-fables']);
  for (const title of FREE_TITLES) {
    assert.ok(title.attribution && title.licenseUrl.startsWith('https://') && title.sourceUrl.startsWith('https://'));
    assert.doesNotMatch(title.license, /NC|ND/);
    if(title.cover)assert.ok(existsSync('public'+title.cover));
    if(title.id==='aesops-fables')assert.match(title.description,/not a recording of the entire collection/);
    if(originals.has(title.id))continue;
    const record=audit.editions[title.id];
    assert.ok(record.chapters>1&&record.bytes<2_000_000);
    assert.match(record.cloudSha256,/^[a-f0-9]{64}$/);
    assert.equal(record.recordings>0,title.hasAudio);
    if(title.audioComplete){
      assert.equal(record.audio.complete,true);
      assert.equal(record.audio.sections,record.recordings);
      assert.equal(record.audio.streamChecks.length,record.recordings);
      assert.ok(record.audio.streamChecks.every((check:{status:number;bytes:number})=>check.status===206&&check.bytes===128));
      assert.ok(title.audioSourceUrl?.startsWith('https://librivox.org/'));
    }
    if(title.category==='Classics'){
      assert.deepEqual(title.regions,['US']);
      assert.equal(record.sources.length,record.chapters);
      assert.ok(record.sources.every((source:{url:string;sha256:string})=>source.url.includes(record.revision)&&/^[a-f0-9]{64}$/.test(source.sha256)));
    }
  }
  for(const location of ['public/free-library/audio','public/free-library/images','.vercel/free-library/books','.vercel/free-library/assets'])assert.equal(existsSync(location),false,'Full bodies/media must not be stored locally');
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
  assert.equal(freeMediaUrl('https://www.archive.org/download/timemachine_sjm_librivox/timemachine_01_wells.mp3'),true);
  for(const url of ['https://www.archive.org/download/unreviewed_book/file.mp3','https://archive.org.evil.example/download/timemachine_sjm_librivox/file.mp3','http://www.archive.org/download/timemachine_sjm_librivox/file.mp3','https://www.archive.org:9443/download/timemachine_sjm_librivox/file.mp3','https://user:pass@www.archive.org/download/timemachine_sjm_librivox/file.mp3','https://www.archive.org/download/timemachine_sjm_librivox/%2Fprivate.mp3'])assert.equal(freeMediaUrl(url),false);
});

test('the Tigrinya pilot contains five licensed source selections without published paid translations', () => {
  const pilot=JSON.parse(readFileSync('content/free-library/translation-pilot.json','utf8'));
  assert.equal(pilot.language,'Tigrinya');assert.equal(pilot.status,'selection_only');assert.equal(pilot.candidates.length,5);
  assert.equal(new Set(pilot.candidates.map((candidate:{sourceId:string})=>candidate.sourceId)).size,5);
  for(const candidate of pilot.candidates){const source=freeTitle(candidate.sourceId);assert.ok(source);assert.equal(source.language,'English');assert.match(source.license,/^CC BY /);assert.equal(source.regions.length,0);assert.equal(candidate.reviewRequired,true);}
});

test('illustration rendering accepts only local reviewed images and preserves paid-reader sanitizing', () => {
  const source='<p>ትግርኛ</p><img src="/free-library/images/0087/02.jpg" onerror="alert(1)"/><img src="https://evil.example/pixel"/><script>alert(1)</script>';
  assert.doesNotMatch(sanitizeChapter(source),/<img|script|onerror/);
  const clean=sanitizeChapter(source,true);assert.match(clean,/\/free-library\/images\/0087\/02.jpg/);assert.doesNotMatch(clean,/evil|onerror|script/);
  assert.doesNotMatch(sanitizeChapter('<img src="/free-library/images/../private.jpg">',true),/<img/);
  assert.equal(mobileReturnPath('/free/read/i-like-to-read-tigrinya'),'/free/read/i-like-to-read-tigrinya');
});
