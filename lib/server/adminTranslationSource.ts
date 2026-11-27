import 'server-only';
import { createHash } from 'node:crypto';
import { Parser } from 'htmlparser2';
import { freeAvailable, freeTitle, type FreeContent } from '@/lib/free/catalog';
import type { TranslationChapterSummary } from '@/lib/translations/adminTypes';
import { freeLibraryContent } from './freeLibrary';
import { WatchError } from './watchErrors';

export interface SourceBlock { id: string; chapter: number; text: string; continued?: boolean }
export interface SourcePart { index: number; blocks: SourceBlock[] }
const cache = new Map<string, { time: number; content: FreeContent }>();
const paragraphTags = new Set(['p', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'figcaption', 'dt', 'dd']);
export function translationParagraphs(html: string) {
  const paragraphs: string[] = []; let depth = 0, text = '', ignored = 0;
  const flush = () => { if (text.trim()) paragraphs.push(text.trim()); text = ''; };
  const parser = new Parser({
    onopentag(name) {
      if (['script', 'style'].includes(name)) ignored++;
      if (paragraphTags.has(name)) { if (!depth) flush(); else if (text) text += '\n\n'; depth++; }
      if (['td', 'th'].includes(name) && text) text += '\t';
      if (name === 'br' && !ignored) text += '\n';
    },
    ontext(value) { if (!ignored) text += value; },
    onclosetag(name) {
      if (['script', 'style'].includes(name)) { ignored = Math.max(0, ignored - 1); return; }
      if (paragraphTags.has(name)) { depth = Math.max(0, depth - 1); if (!depth) flush(); }
    },
  }, { decodeEntities: true });
  parser.write(html); parser.end(); flush();
  return paragraphs;
}
export function sourceBookParts(content: FreeContent) {
  const parts: SourcePart[] = []; const chapters: TranslationChapterSummary[] = []; let current: SourceBlock[] = [], chars = 0;
  const finish = () => { if (current.length) parts.push({ index: parts.length, blocks: current }); current = []; chars = 0; };
  content.chapters.forEach((chapter, chapterIndex) => {
    const paragraphs = translationParagraphs(chapter.content); let blockIndex = 0;
    if (!paragraphs.length) throw new WatchError(422, 'A source chapter has no readable text.');
    for (const paragraph of paragraphs) {
      let remaining = [...paragraph], fragment = 0;
      while (remaining.length) {
        let take = Math.min(900, remaining.length);
        if (take < remaining.length) { const boundary = remaining.slice(0, take).join('').search(/\s+\S*$/u); if (boundary > 450) take = [...remaining.slice(0, take).join('').slice(0, boundary + 1)].length; }
        const text = remaining.slice(0, take).join(''); remaining = remaining.slice(take);
        if (current.length >= 16 || chars + text.length > 1800) finish();
        current.push({ id: `c${chapterIndex}-b${blockIndex++}`, chapter: chapterIndex, text, continued: fragment++ > 0 }); chars += text.length;
      }
    }
    chapters.push({ index: chapterIndex, title: chapter.title, firstPart: 0, lastPart: 0 });
  });
  finish();
  for (const chapter of chapters) {
    const containing = parts.filter(part => part.blocks.some(block => block.chapter === chapter.index));
    chapter.firstPart = containing[0].index; chapter.lastPart = containing.at(-1)!.index;
  }
  if (!parts.length || parts.length > 5000 || chapters.length > 400) throw new WatchError(422, 'This edition exceeds the translation workspace size limit.');
  return { parts, chapters };
}
export function joinTranslationBlocks(blocks: SourceBlock[], lookup: (block: SourceBlock) => string, translated = false) {
  return blocks.reduce((text, block) => {
    const value = lookup(block); if (!value) return text;
    return text ? text + (block.continued ? translated ? ' ' : '' : '\n\n') + value : value;
  }, '');
}
export async function adminTranslationSource(id: string, country: string | null) {
  const title = freeTitle(id);
  if (!title || !['CC BY 3.0', 'CC BY 4.0', 'U.S. public domain; editorial contributions CC0'].includes(title.license)) throw new WatchError(404, 'Choose a supported book from the free collection.');
  if (!freeAvailable(title, country)) throw new WatchError(403, 'The original edition is not cleared for access in your country. Choose a globally licensed free story.');
  let content = cache.get(id)?.content;
  if (!content || Date.now() - cache.get(id)!.time > 120000) {
    content = await freeLibraryContent(id, country) || undefined;
    if (!content) throw new WatchError(404, 'The original book is unavailable.');
    if (cache.size >= 5) cache.delete(cache.keys().next().value!);
    cache.set(id, { content, time: Date.now() });
  }
  const { parts, chapters } = sourceBookParts(content);
  const sourceHash = createHash('sha256').update(JSON.stringify({ id: title.id, language: title.language, license: title.license, licenseUrl: title.licenseUrl, regions: title.regions, chapters, parts })).digest('hex');
  const words = parts.reduce((sum, part) => sum + part.blocks.reduce((count, block) => count + block.text.trim().split(/[\s፡]+/u).length, 0), 0);
  return { title, sourceHash, parts, chapters, words, suggestedPrice: title.category === 'African stories' ? 25 : words < 10000 ? 99 : 199 };
}
