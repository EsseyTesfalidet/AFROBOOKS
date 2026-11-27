import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bookRevenuePricing, platformTranslationRevenue } from '../lib/stripe/bookRevenue';
import { calculateCartPricing } from '../lib/utils/fees';

test('platform translations retain all net proceeds and preserve author shares in mixed carts', () => {
  for (const [prices, flags] of [[[199], [true]], [[199, 299], [true, false]], [[25, 25, 25, 25, 25], [true, true, true, true, true]], [[499, 699, 999], [true, false, true]]] as [number[], boolean[]][]) {
    const base = calculateCartPricing(prices, 15), actual = bookRevenuePricing(prices, flags, 15);
    assert.equal(actual.total, base.total); assert.equal(actual.stripeFee, base.stripeFee);
    actual.lines.forEach((line, index) => {
      assert.equal(line.stripeFee + line.platformFee + line.sellerEarnings, line.finalPrice);
      if (flags[index]) { assert.equal(line.sellerEarnings, 0); assert.equal(line.platformFee, line.finalPrice - line.stripeFee); }
      else assert.deepEqual(line, base.lines[index]);
    });
    assert.equal(actual.platformFee + actual.sellerEarnings + actual.stripeFee, actual.total);
  }
  assert.throws(() => bookRevenuePricing([199], [], 15));
});

test('only a valid private ownership record establishes platform translation revenue', () => {
  const policy = { version: 1, recipient: 'platform', kind: 'translation', ownerUid: 'admin', sourceId: 'anansi-and-wisdom', sourceHash: 'a'.repeat(64), draftVersion: 1 };
  assert.equal(platformTranslationRevenue(undefined, 'author'), null);
  assert.deepEqual(platformTranslationRevenue(policy, 'admin'), policy);
  for (const change of [{ ownerUid: 'other' }, { sourceId: 'any-tigrinya-book' }, { sourceHash: 'invalid' }, { draftVersion: 0 }, { recipient: 'author' }, { kind: 'book' }]) assert.throws(() => platformTranslationRevenue({ ...policy, ...change }, 'admin'));
});

test('admin editions support more free sources and languages without bypassing territorial rights', () => {
  const policy = { version: 2, recipient: 'platform', kind: 'translation', ownerUid: 'admin', sourceId: 'a-very-tall-man', sourceHash: 'b'.repeat(64), draftVersion: 3, language: 'ti', rightsScope: 'worldwide', rightsApprovedBy: 'admin', rightsEvidence: '' };
  assert.deepEqual(platformTranslationRevenue(policy, 'admin'), policy);
  assert.equal(platformTranslationRevenue({ ...policy, language: 'fr' }, 'admin')?.language, 'fr');
  for (const change of [{ language: 'unknown' }, { rightsScope: 'US' }, { rightsApprovedBy: 'reader' }, { ownerUid: 'reader' }, { sourceId: 'the-time-machine' }]) assert.throws(() => platformTranslationRevenue({ ...policy, ...change }, 'admin'));
  assert.equal(platformTranslationRevenue({ ...policy, sourceId: 'the-time-machine', rightsEvidence: 'Verified public-domain assessment covering this exact source text, edition and all territories where this edition is offered for sale.' }, 'admin')?.recipient, 'platform');
});
