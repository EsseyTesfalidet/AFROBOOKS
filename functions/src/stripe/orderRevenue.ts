// Orders are server-owned immutable payment snapshots. This flag is never read
// from a public book or a buyer-supplied checkout parameter.
export function isPlatformRevenueOrder(order: { revenueRecipient?: unknown }) {
  return order.revenueRecipient === 'platform';
}
