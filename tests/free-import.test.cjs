const { test } = require('node:test');
const assert = require('node:assert/strict');
const { storyEdition, classicManifest, classicChapter, librivoxRecording } = require('../scripts/lib/free-import.cjs');
const license = 'https://creativecommons.org/licenses/by/3.0/';
const raw = '# Test story\n\n##\n\nFirst page.\n\n##\n\nSecond page.\n\n* License: [CC-BY]\n* Text: Author\n* Illustration: Artist\n';
const page = `<h5>Written by: Author</h5><h5>Illustrated by: Artist</h5><h5>Read by: Narrator</h5><a href="${license}">License</a><source src="/audio/en/0327/en-0327_counting.mp3"><div id="text01"><img src="/images/0327/01.jpg"></div><div id="text02"><img src="/images/0327/02.jpg"><div class="level1-txt def"><h3>First page.</h3></div><div class="l2">Other language.</div></div><div id="text03"><img src="/images/0327/03.jpg"><div class="level1-txt def"><h3>Second page.</h3></div></div>`;

test('story import preserves illustrated page order and original creator credits', () => {
  const result = storyEdition(raw, page, '0327', license);
  assert.equal(result.chapters.length, 2);
  assert.match(result.chapters[0].content, /0327\/02.jpg/);
  assert.match(result.chapters[1].content, /Second page/);
  assert.doesNotMatch(result.chapters[0].content, /Other language/);
  assert.equal(result.narrator, 'Narrator');
  assert.equal(result.license, 'CC BY 3.0');
});

test('story import rejects restricted rights, conflicting licenses and incomplete pages', () => {
  assert.throws(() => storyEdition(raw.replace('[CC-BY]', '[CC-BY-NC]'), page, '0327', license), /commercial reuse/);
  assert.throws(() => storyEdition(raw, page.replace('/by/3.0/', '/by-nc/3.0/'), '0327', license), /licenses must agree/);
  assert.throws(() => storyEdition(raw, page.replace('Written by: Author', 'Written by: Someone'), '0327', license), /credits must match/);
  assert.throws(() => storyEdition(raw, page.replace('id="text03"', 'id="missing"'), '0327', license), /page counts/);
});

const opf = `<package><metadata><dc:identifier>https://standardebooks.org/ebooks/author/book</dc:identifier><dc:language>en-US</dc:language><dc:title id="title">A Book</dc:title><dc:creator>Writer</dc:creator></metadata><manifest><item id="titlepage.xhtml" href="text/titlepage.xhtml" media-type="application/xhtml+xml"/><item id="last.xhtml" href="text/last.xhtml" media-type="application/xhtml+xml"/><item id="first.xhtml" href="text/first.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="titlepage.xhtml"/><itemref idref="first.xhtml"/><itemref idref="last.xhtml"/></spine></package>`;
test('classics follow the declared reading order and reject source path traversal', () => {
  const result = classicManifest(opf, 'https://standardebooks.org/ebooks/author/book');
  assert.deepEqual(result.chapters.map(chapter => chapter.id), ['first', 'last']);
  assert.throws(() => classicManifest(opf.replace('text/first.xhtml', '../private.xhtml'), 'https://standardebooks.org/ebooks/author/book'));
  assert.throws(() => classicManifest(opf, 'https://standardebooks.org/ebooks/author/other'), /Unexpected classic/);
});

test('classic conversion preserves paragraphs and verse while removing executable content', () => {
  const result = classicChapter('<html><body><h2>A Chapter</h2><p>Prose with <em>emphasis</em>.</p><blockquote epub:type="z3998:verse"><p><span>First line</span><span>Second line</span></p></blockquote><p><span>Beginning</span> and middle <span>ending</span>.</p><script>secret()</script><svg>drawing</svg></body></html>', 'chapter');
  assert.equal(result.title, 'A Chapter');
  assert.match(result.content, /<p>Prose with <em>emphasis<\/em>\.<\/p>/);
  assert.match(result.content, /data-preserve-breaks="true">First line<br\s*\/?>Second line/);
  assert.match(result.content, /<p>Beginning and middle ending\.<\/p>/);
  assert.doesNotMatch(result.content, /secret|script|drawing|svg/);
});

test('image-only classic part dividers retain their accessible source description', () => {
  const result = classicChapter('<html><body><section><img src="../images/part.svg" alt="A circle marking the second part."/></section></body></html>', 'part-2');
  assert.equal(result.title, 'part 2');
  assert.match(result.content, /A circle marking the second part/);
  assert.doesNotMatch(result.content, /<img|src=/);
});

const recordingPlan = { title: 'A complete book', narrator: 'Narrator', sections: 2, runningTime: '0:02:00', archiveId: 'reviewed_librivox' };
const audioPage = `<p>LibriVox recordings are Public Domain in the USA.</p><h1>A complete book</h1><p>Language: English</p><dl><dt>Whole book (zip file)</dt><dd>Download</dd><dt>Read by:</dt><dd>Narrator</dd><dt>Running Time:</dt><dd>0:02:00</dd></dl><table>${[1,2].map(number=>`<tr><td><a class="chapter-name" href="https://www.archive.org/download/reviewed_librivox/chapter_${number}.mp3">Chapter ${number}</a></td><td><a href="https://librivox.org/reader/1">Narrator</a></td><td>00:01:00</td></tr>`).join('')}</table>`;

test('complete audiobook import retains recording order, durations and reader credits', () => {
  const recording = librivoxRecording(audioPage, recordingPlan);
  assert.equal(recording.durationSeconds,120);
  assert.deepEqual(recording.readers,['Narrator']);
  assert.deepEqual(recording.tracks.map(track=>track.id),['main','part-1']);
  assert.deepEqual(recording.tracks.map(track=>track.title),['Chapter 1','Chapter 2']);
});

test('complete audiobook import rejects missing chapters, duplicate recordings and edition mismatches', () => {
  assert.throws(()=>librivoxRecording(audioPage,{...recordingPlan,sections:3}),/missing chapters/);
  assert.throws(()=>librivoxRecording(audioPage.replace('chapter_2.mp3','chapter_1.mp3'),recordingPlan),/Duplicate recording/);
  assert.throws(()=>librivoxRecording(audioPage,{...recordingPlan,title:'A different book'}),/Unexpected recording/);
  assert.throws(()=>librivoxRecording(audioPage.replace('Language: English','Language: French'),recordingPlan));
  assert.throws(()=>librivoxRecording(audioPage.replace('Whole book (zip file)','Sample'),recordingPlan),/complete cataloged book/);
});

test('audiobook source verification rejects arbitrary hosts, other archives and altered narrator credits', () => {
  assert.throws(()=>librivoxRecording(audioPage.replaceAll('www.archive.org','evil.example'),recordingPlan),/Unapproved recording URL/);
  assert.throws(()=>librivoxRecording(audioPage,{...recordingPlan,archiveId:'unreviewed_librivox'}));
  assert.throws(()=>librivoxRecording(audioPage.replaceAll('Narrator','Other person'),recordingPlan),/Narrator credit changed/);
});
