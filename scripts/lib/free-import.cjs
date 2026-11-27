// Pure source conversion shared by the explicit cloud importer and its tests.
const assert = require('node:assert/strict');
const { parseDocument, DomUtils } = require('htmlparser2');
const sanitizeHtml = require('sanitize-html');
const nodes = (doc, predicate) => DomUtils.findAll(predicate, doc.children || []);
const text = node => DomUtils.textContent(node).replace(/\s+/g, ' ').trim();
const escape = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function storyEdition(raw, page, number, sourceLicense) {
  const license = raw.match(/^\* License:\s*(.+)$/m)?.[1]?.trim();
  assert.equal(license, '[CC-BY]', 'Original story must allow commercial reuse and adaptation');
  assert.match(sourceLicense || '', /^https?:\/\/creativecommons\.org\/licenses\/by\/(?:2\.5|3\.0|4\.0)\/$/, 'Original story license version is missing');
  const licenseUrl = sourceLicense.replace('http:', 'https:');
  const doc = parseDocument(page);
  const pageLicenses = [...new Set(nodes(doc, n => n.name === 'a' && n.attribs.href?.includes('creativecommons.org/licenses/')).map(n => n.attribs.href.replace('http:', 'https:')))];
  assert.deepEqual(pageLicenses, [licenseUrl], 'Story and media licenses must agree');
  const credits = nodes(doc, n => n.name === 'h5').map(text);
  const field = prefix => credits.find(value => value.startsWith(prefix))?.slice(prefix.length).trim();
  const author = raw.match(/^\* Text:\s*(.+)$/m)?.[1]?.trim();
  const illustrator = raw.match(/^\* Illustration:\s*(.+)$/m)?.[1]?.trim();
  assert.ok(author && illustrator && field('Written by:') === author && field('Illustrated by:') === illustrator, 'Creator credits must match the original');
  const chapters = [];
  const images = new Set();
  for (const section of nodes(doc, n => n.attribs?.id && /^text\d{2}$/.test(n.attribs.id))) {
    const picture = DomUtils.findOne(n => n.name === 'img' && new RegExp('^/images/' + number + '/\\d{2}\\.jpg$').test(n.attribs.src || ''), section.children, true);
    assert.ok(picture, 'A story page illustration is missing');
    images.add(picture.attribs.src);
    if (section.attribs.id === 'text01') continue;
    const paragraph = DomUtils.findOne(n => n.name === 'div' && n.attribs.class?.split(/\s+/).includes('def'), section.children, true);
    assert.ok(paragraph, 'A story text page is missing');
    const wording = text(paragraph);
    assert.ok(wording, 'Empty story page');
    chapters.push({ id: 'page-' + (chapters.length + 1), chapterNumber: chapters.length + 1, title: 'Page ' + (chapters.length + 1), isPreview: true,
      content: `<figure><img src="/free-library${picture.attribs.src}" alt="${escape(picture.attribs.alt || 'Story illustration')}" /></figure><p>${escape(wording)}</p>` });
  }
  const storyBody = raw.split(/^\* License:/m)[0];
  const chunks = storyBody.split(/^##[ \t]*\r?$/m).slice(1).filter(value => value.trim());
  assert.equal(chapters.length, chunks.length, 'Source and reader page counts must agree');
  const narrator = field('Read by:');
  const recording = nodes(doc, n => n.name === 'source' && new RegExp('^/audio/en/' + number + '/en-' + number + '_[a-z0-9_-]+\\.mp3$').test(n.attribs.src || ''))[0]?.attribs.src;
  assert.ok(narrator && recording, 'Full-story narration and reader credits are required');
  return { title: raw.split('\n')[0].replace(/^#\s*/, '').trim(), author, illustrator, narrator, licenseUrl, license: 'CC BY ' + licenseUrl.split('/').at(-2), chapters, images: [...images], recording };
}

function classicManifest(opf, expectedUrl) {
  const doc = parseDocument(opf, { xmlMode: true });
  const values = name => nodes(doc, n => n.name === name);
  assert.equal(text(values('dc:identifier')[0]), expectedUrl, 'Unexpected classic edition');
  assert.ok(/^en(?:-|$)/.test(text(values('dc:language')[0])), 'Unexpected edition language');
  const title = text(values('dc:title').find(n => n.attribs.id === 'title') || values('dc:title')[0]);
  const authors = values('dc:creator').map(text);
  const contributors = values('dc:contributor').map(text);
  const manifest = new Map(values('item').map(n => [n.attribs.id, n.attribs]));
  const all = values('itemref').map(n => manifest.get(n.attribs.idref));
  assert.ok(all.every(Boolean), 'Incomplete classic reading order');
  const omitted = /^(?:titlepage|imprint|halftitlepage|colophon|uncopyright)\.xhtml$/;
  const chapters = all.filter(item => !omitted.test(item.id)).map(item => {
    assert.equal(item['media-type'], 'application/xhtml+xml');
    assert.match(item.href, /^text\/[a-z0-9-]+\.xhtml$/);
    return { id: item.id.replace(/\.xhtml$/, ''), file: item.href };
  });
  assert.ok(chapters.length > 1, 'Incomplete classic');
  return { title, author: authors.join(', '), contributors, chapters };
}

function classicChapter(raw, fallback) {
  const doc = parseDocument(raw, { xmlMode: true });
  const body = nodes(doc, n => n.name === 'body')[0];
  assert.ok(body, 'Classic chapter body missing');
  const titleNode = DomUtils.findOne(n => /^h[1-6]$/.test(n.name || ''), body.children, true);
  const title = titleNode ? text(titleNode) : fallback.replaceAll('-', ' ');
  // Keep the source's accessible image description, including image-only part
  // dividers, without exposing unreviewed artwork URLs in the text edition.
  for (const image of DomUtils.findAll(n => n.name === 'img', body.children)) {
    const alt = image.attribs.alt?.trim();
    if (alt) DomUtils.replaceElement(image, parseDocument('<p><em>Illustration: ' + escape(alt) + '</em></p>').children[0]);
    else DomUtils.removeElement(image);
  }
  // Preserve verse line breaks without retaining the publisher's CSS or scripts.
  for (const paragraph of DomUtils.findAll(n => n.name === 'p' && n.children.some(child => child.name === 'span'), body.children)) {
    let ancestor = paragraph, verse = false;
    while (ancestor && ancestor !== body) {
      if (/verse|poem/.test(ancestor.attribs?.['epub:type'] || '')) verse = true;
      ancestor = ancestor.parent;
    }
    if (verse) {
      const lines = paragraph.children.map(n => n.name === 'span' ? DomUtils.getInnerHTML(n) + '<br/>' : DomUtils.getOuterHTML(n)).join('');
      const replacement = parseDocument('<p data-preserve-breaks="true">' + lines + '</p>');
      DomUtils.replaceElement(paragraph, replacement.children[0]);
    }
  }
  const content = sanitizeHtml(DomUtils.getInnerHTML(body), {
    allowedTags: ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'em', 'strong', 'i', 'b', 'blockquote', 'ul', 'ol', 'li', 'br', 'hr', 'pre'],
    allowedAttributes: { p: [{ name: 'data-preserve-breaks', values: ['true'] }], ol: ['start'] },
    nonTextTags: ['script', 'style', 'svg', 'math'],
    transformTags: { a: 'span' },
  });
  assert.ok(text(parseDocument(content)).length > 0, 'Empty classic chapter');
  return { title, content };
}
module.exports = { storyEdition, classicManifest, classicChapter };
