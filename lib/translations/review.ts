export interface TranslationSegment { id: string; title: string; text: string }
export interface TranslationText { id: string; text: string }
export interface TranslationTerm { source: string; target: string }
export interface TranslationIssue { segmentId: string | null; code: string; severity: 'blocker' | 'warning'; message: string }
export interface TranslationReport {
  version: 1; filled: number; total: number; coveragePercent: number;
  blockers: number; warnings: number; meaningVerified: false; issues: TranslationIssue[];
}

const normalize = (text: string) => text.normalize('NFC').replace(/\r\n?/g, '\n');
const comparable = (text: string) => normalize(text).replace(/[\s፡]+/gu, ' ').trim().toLocaleLowerCase();
const letters = (text: string) => text.match(/\p{L}/gu) || [];

// Ethiopic numerals are additive coefficients with powers of 100, not decimal
// digits. See Unicode 17, chapter 19.1. Unsupported forms are flagged, not guessed.
export function ethiopicNumber(value: string): number | null {
  const small = (part: string) => {
    if (!/^[፲-፺]?[፩-፱]?$/.test(part)) return null;
    return [...part].reduce((sum, char) => { const cp = char.codePointAt(0)!; return sum + (cp <= 0x1371 ? cp - 0x1368 : (cp - 0x1371) * 10); }, 0);
  };
  const group = (part: string) => {
    const terms = part.split('፻'); if (terms.length > 2) return null;
    if (terms.length === 1) return small(part);
    const high = small(terms[0]), low = small(terms[1]);
    return high === null || low === null ? null : (high || 1) * 100 + low;
  };
  if (!value || !/^[፩-፼]+$/.test(value)) return null;
  const parts = value.split('፼'); let result = parts[0] ? group(parts[0]) : 1;
  if (result === null) return null;
  for (const part of parts.slice(1)) { const next = group(part); if (next === null) return null; result = result * 10000 + next; }
  return Number.isSafeInteger(result) ? result : null;
}

function figures(text: string) {
  return (text.match(/[+\-−]?[0-9]+(?:[,.][0-9]+)*|[፩-፼]+/gu) || []).map(token => {
    if (/^[፩-፼]+$/.test(token)) { const number = ethiopicNumber(token); return number === null ? `unparsed:${token}` : String(number); }
    const normalized = token.replace('−', '-').replace(/,(?=\d{3}(?:\D|$))/g, '');
    const number = Number(normalized); return Number.isFinite(number) && Math.abs(number) <= Number.MAX_SAFE_INTEGER ? String(number) : normalized;
  }).sort();
}

export function reviewTranslation(source: TranslationSegment[], targets: TranslationText[], glossary: TranslationTerm[] = [], language = 'Tigrinya'): TranslationReport {
  const issues: TranslationIssue[] = [], sourceIds = new Set(source.map(segment => segment.id));
  const translated = new Map<string, string>(), seen = new Map<string, TranslationSegment>();
  const add = (segmentId: string | null, code: string, severity: TranslationIssue['severity'], message: string) => issues.push({ segmentId, code, severity, message });
  for (const target of targets) {
    if (!sourceIds.has(target.id)) add(target.id, 'unknown-segment', 'blocker', 'This paragraph has no matching source.');
    if (translated.has(target.id)) add(target.id, 'duplicate-id', 'blocker', 'A paragraph identifier occurs more than once.');
    translated.set(target.id, target.text);
  }
  let filled = 0;
  for (const segment of source) {
    const target = normalize(translated.get(segment.id) || ''), comparison = comparable(target), sourceText = comparable(segment.text);
    if (!comparison) { add(segment.id, 'missing', 'blocker', `This ${language} translation is missing.`); continue; }
    filled++;
    if (/\uFFFD|\u0000/.test(target)) add(segment.id, 'damaged-text', 'blocker', 'The text contains a replacement character or invalid control character.');
    if (sourceText.length > 12 && comparison === sourceText) add(segment.id, 'unchanged', 'blocker', 'This paragraph still matches the original source.');
    const targetLetters = letters(target), sourceLetters = letters(segment.text);
    const ethiopicLetters = targetLetters.filter(char => /\p{Script=Ethiopic}/u.test(char)).length;
    if (['Tigrinya', 'Amharic'].includes(language) && targetLetters.length > 8 && ethiopicLetters / targetLetters.length < .5) add(segment.id, 'script', 'warning', `Most letters are not Ethiopic. Check for untranslated text or a pasted wrong language. Script alone cannot identify ${language}.`);
    if (sourceLetters.length >= 30 && (targetLetters.length < sourceLetters.length * .2 || targetLetters.length > sourceLetters.length * 4)) add(segment.id, 'length', 'warning', 'This paragraph is unusually short or long compared with the source. Check for missing or extra content.');
    if (JSON.stringify(figures(segment.text)) !== JSON.stringify(figures(target))) add(segment.id, 'figures', 'warning', 'Numeric figures differ. Check amounts, dates and quantities; numbers written as words are not checked.');
    const currencies = (value: string) => (value.match(/\p{Sc}/gu) || []).sort().join('');
    if (currencies(segment.text) !== currencies(target)) add(segment.id, 'currency', 'warning', 'Currency symbols differ. Check that this is intentional.');
    if (/\{\{[^}]*\}\}|\[TODO\]|\[TRANSLATE\]|as an ai language model/iu.test(target)) add(segment.id, 'placeholder', 'warning', 'A placeholder or AI instruction may have been left in the draft.');
    if (/<\/?[a-z][^>]*>/iu.test(target)) add(segment.id, 'markup', 'warning', 'HTML markup will be displayed as text. Check this pasted content.');
    if (/[\u202A-\u202E\u2066-\u2069]/u.test(target)) add(segment.id, 'direction', 'warning', 'Hidden text-direction controls are present. Check the displayed order.');
    const previous = seen.get(comparison);
    if (comparison.length >= 25 && previous && comparable(previous.text) !== sourceText) add(segment.id, 'repeated', 'warning', `This translation repeats ${previous.title}, although their sources differ.`);
    else seen.set(comparison, segment);
    for (const term of glossary) {
      if (!term.source.trim() || !term.target.trim()) continue;
      const escaped = term.source.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}(?=$|[^\\p{L}\\p{N}])`, 'iu').test(segment.text) && !comparison.includes(comparable(term.target))) add(segment.id, 'glossary', 'warning', `The preferred wording for “${term.source.trim()}” was not found. Check the name or term in context.`);
    }
  }
  return { version: 1, filled, total: source.length, coveragePercent: source.length ? Math.round(filled / source.length * 100) : 0,
    blockers: issues.filter(issue => issue.severity === 'blocker').length, warnings: issues.filter(issue => issue.severity === 'warning').length, meaningVerified: false, issues };
}
