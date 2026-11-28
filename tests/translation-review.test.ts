import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ethiopicNumber, reviewTranslation } from '../lib/translations/review';
import { draftInput } from '../lib/translations/validation';
import { TRANSLATION_TITLES } from '../lib/translations/pilot';
import { accountPageAccess } from '../lib/auth/routeAccess';
import { translationModelRates, translationModel } from '../lib/translations/models';
import { translationBudgetCents, MAX_TRANSLATION_DAILY_CENTS, MAX_TRANSLATION_MONTHLY_CENTS } from '../lib/translations/budget';

test('Admin spending inputs preserve exact cents and reject invalid or oversized amounts', () => {
  for (const [text, cents] of [['0', 0], ['0.29', 29], ['2.5', 250], ['1000.00', 100000]] as const) assert.equal(translationBudgetCents(text, MAX_TRANSLATION_DAILY_CENTS), cents);
  assert.equal(translationBudgetCents('10000.00', MAX_TRANSLATION_MONTHLY_CENTS), 1000000);
  for (const text of ['', '-1', '0.001', '1e3', 'NaN', 'Infinity', '1000.01']) assert.equal(translationBudgetCents(text, MAX_TRANSLATION_DAILY_CENTS), null);
});

test('translation choices are allowlisted and the announced Flash price change is reflected in estimates', () => {
  assert.equal(translationModel('gemini-3.8-flash')?.tier, 'Balanced');
  assert.equal(translationModel('https://untrusted.example'), undefined);
  assert.deepEqual(translationModelRates('gemini-3.8-flash', Date.parse('2026-12-31T23:59:59Z')), { input: .75, output: 3.75 });
  assert.deepEqual(translationModelRates('gemini-3.8-flash', Date.parse('2027-01-01T00:00:00Z')), { input: 1.5, output: 7.5 });
  assert.deepEqual(translationModelRates('gemini-3.1-pro-preview'), { input: 2, output: 12 });
});

test('Tigrinya review checks completion without claiming meaning is verified', () => {
  const source = [{ id: 'one', title: 'One', text: 'A child has 12 books.' }, { id: 'two', title: 'Two', text: 'A woman walks home.' }];
  const report = reviewTranslation(source, [{ id: 'one', text: 'ሓደ ቆልዓ ፲፪ መጻሕፍቲ ኣለዎ።' }, { id: 'two', text: '' }]);
  assert.equal(report.filled, 1); assert.equal(report.coveragePercent, 50); assert.equal(report.meaningVerified, false);
  assert.ok(report.issues.some(issue => issue.code === 'missing' && issue.segmentId === 'two'));
  assert.ok(!report.issues.some(issue => issue.code === 'figures'));
  const changed = reviewTranslation(source.slice(0, 1), [{ id: 'one', text: 'ሓደ ቆልዓ ፲፫ መጻሕፍቲ ኣለዎ።' }]);
  assert.ok(changed.issues.some(issue => issue.code === 'figures'));
});

test('Ethiopic numeral conversion follows additive base-100 notation', () => {
  for (const [value, expected] of Object.entries({ '፩': 1, '፲፪': 12, '፻': 100, '፳፫፻፵፭': 2345, '፼': 10000, '፻፼': 1000000, '፪፼፳፫፻፵፭': 22345 })) assert.equal(ethiopicNumber(value), expected);
  for (const value of ['', '፩፩', '፺፳', '፻፻', '1']) assert.equal(ethiopicNumber(value), null);
});

test('checks flag damaged, duplicate, unchanged, repeated and wrong-script paragraphs', () => {
  const source = [{ id: 'a', title: 'First', text: 'This is the original English paragraph.' }, { id: 'b', title: 'Second', text: 'A different original sentence.' }];
  const raw = reviewTranslation(source, [{ id: 'a', text: source[0].text }, { id: 'a', text: source[0].text + '\uFFFD' }, { id: 'unknown', text: 'X' }]);
  for (const code of ['damaged-text', 'duplicate-id', 'unknown-segment', 'missing', 'script']) assert.ok(raw.issues.some(issue => issue.code === code), code);
  assert.ok(reviewTranslation(source, [{ id: 'a', text: source[0].text }]).issues.some(issue => issue.code === 'unchanged'));
  const repeated = 'እዚ ሓደ ዝተደግመ ሓረግ እዩ ንምፍታን ዝተጻሕፈ።';
  assert.ok(reviewTranslation(source, source.map(item => ({ id: item.id, text: repeated }))).issues.some(issue => issue.code === 'repeated'));
  const controls = reviewTranslation(source.slice(0, 1), [{ id: 'a', text: '<script>alert(1)</script> [TODO] \u202E' }]);
  for (const code of ['markup', 'placeholder', 'direction']) assert.ok(controls.issues.some(issue => issue.code === code));
  assert.ok(!reviewTranslation(source.slice(0, 1), [{ id: 'a', text: 'ትግርኛ\u200D ጽሑፍ ንምፍታን።' }]).issues.some(issue => issue.code === 'direction'));
});

test('preferred terms use literal Unicode boundaries and preserve author text', () => {
  const source = [{ id: 'one', title: 'One', text: 'Anansi paid $1,000 to A+B.' }];
  const targets = [{ id: 'one', text: 'ዓናንሲ $1000 ከፊሉ።' }];
  const report = reviewTranslation(source, targets, [{ source: 'Anansi', target: 'ዓናንሲ' }, { source: 'A+B', target: 'ስም' }]);
  assert.equal(report.issues.filter(issue => issue.code === 'glossary').length, 1);
  assert.ok(!report.issues.some(issue => ['currency', 'figures'].includes(issue.code)));
  assert.equal(targets[0].text, 'ዓናንሲ $1000 ከፊሉ።');
});

test('only reviewed CC BY pilot stories are selectable; workspace is admin-only', () => {
  assert.equal(TRANSLATION_TITLES.length, 5);
  assert.ok(TRANSLATION_TITLES.every(title => title.language === 'English' && title.regions.length === 0 && title.license === 'CC BY 3.0'));
  assert.equal(accountPageAccess('/translation-studio', undefined, null), 'login');
  assert.equal(accountPageAccess('/translation-studio', 'one', { uid: 'one', role: 'buyer', status: 'active' }), 'denied');
  for (const role of ['seller', 'both']) for (const path of ['/translation-studio', '/admin/translations']) assert.equal(accountPageAccess(path, 'one', { uid: 'one', role, status: 'active' }), 'denied');
  assert.equal(accountPageAccess('/admin/translations', 'one', { uid: 'one', role: 'admin', status: 'active' }), 'allow');
  assert.equal(draftInput.safeParse({ sourceId: 'one', sourceHash: 'a'.repeat(64), expectedUid: 'alice', expectedVersion: 0, targets: [{ id: 'one', text: 'a'.repeat(4001) }], glossary: [] }).success, false);
});
