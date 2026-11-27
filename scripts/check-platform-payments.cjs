// Explicit, read-only operator check. No charges, refunds or transfers.
const Stripe = require('stripe');
async function main() {
  const secret = process.env.STRIPE_SECRET_KEY || '', publishable = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || '';
  if (!/^(sk|rk)_live_/.test(secret) || !/^pk_live_/.test(publishable) || !process.env.STRIPE_WEBHOOK_SECRET?.startsWith('whsec_')) throw Error('Production payment configuration is incomplete');
  const stripe = new Stripe(secret, { apiVersion: '2024-04-10', timeout: 20000, maxNetworkRetries: 0 });
  const account = await stripe.accounts.retrieve();
  console.log(JSON.stringify({ platformPayments: account.charges_enabled ? 'enabled' : 'setup-required', bankPayouts: account.payouts_enabled ? 'enabled' : 'setup-required', accountSuffix: account.id.slice(-6), readOnly: true }));
  if (!account.charges_enabled) process.exitCode = 2;
}
main().catch(() => { console.error('Platform payment configuration could not be verified. No credentials were logged and no money was moved.'); process.exitCode = 1; });
