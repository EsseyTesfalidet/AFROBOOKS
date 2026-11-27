# Private translation review

Open **Author studio → Translation studio** (`/translation-studio`), or use the author link in Account. The pilot contains five reviewed English African stories licensed CC BY 3.0. Original stories, prices and readers are unchanged. It does not generate translations or publish editions.

Write or paste Tigrinya beside each source paragraph, optionally add preferred names, preview the text, then **Save draft**. Drafts are private to the signed-in author and saved in Firestore, rather than browser storage. A version conflict requires reloading before saving, to avoid overwriting another tab. Original attribution and license remain visible; artwork is not duplicated in the text preview.

Free checks run locally as text changes and again on the server when saving. They flag missing/unchanged paragraphs, invalid characters, probable wrong script, numeric figures (including Ethiopic numerals), currency symbols, repeated translations, unusual lengths, placeholders and preferred wording. They preserve author text and valid Ethiopic word spaces and joiners. They cannot identify Tigrinya from script alone, check numbers written as words, or prove equivalent meaning. Completion percentage counts filled paragraphs only.

## Optional Gemini configuration

Google AI Pro is a consumer subscription. Using Gemini in this application requires a Google AI Studio API key and the project's own API billing setup; do not assume a Pro subscription supplies API credit. Check any account-specific credits in AI Studio.

1. Open [Google AI Studio API keys](https://aistudio.google.com/api-keys), select a project, and create a key. Restrict it to the Generative Language API. Do not post the key in chat or commit it.
2. For private drafts, link paid API billing for that project. Google's free tier may use submitted content to improve products; paid-tier content is not used for that purpose under the applicable terms. See [billing](https://aistudio.google.com/docs/billing) and [data-use terms](https://aistudio.google.com/docs/terms).
3. In the **existing AfroNarra Vercel project → Settings → Environment Variables**, add server-only values:

   - `TRANSLATION_GEMINI_API_KEY`: the API key.
   - `TRANSLATION_GEMINI_PAID_TIER=true`: acknowledge that the project actually uses the paid tier. This flag does not enable Google billing itself.
   - `TRANSLATION_AI_ENABLED=true`: enable explicit review requests.

4. Redeploy. Sign in as an **administrator**, save a completed draft, accept the on-screen disclosure and press **Review saved draft**. Other authors can use the editor and free checks; paid review is admin-only during this pilot.

Only the saved source paragraphs, Tigrinya draft and glossary go to Google. No user email, payment data, images or other books are included. The response gives paragraph-linked concerns and suggestions, which are escaped plain text. A fluent Tigrinya reviewer must still check meaning, spelling and punctuation. Suggestions are never applied automatically; no API response approves publication.

## Cost controls

The fixed stable model is `gemini-3.5-flash-lite`, using REST `generateContent`, structured JSON, one candidate, no tools/search, a 4,096-token output ceiling, a 45-second timeout and no automatic retries. Checked against [official pricing](https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite) on 2026-11-27: $0.30 per million input tokens and $2.50 per million output tokens, including thinking. For example, 10,000 input + 2,000 output tokens cost $0.008 before tax; actual token counts vary, especially for Tigrinya.

Unchanged requests use a private cached result keyed by source, exact draft, glossary, model and prompt version. Concurrent requests for the same draft are locked. Failed, blocked, malformed or truncated responses are not accepted as completed reviews. A crashed request can be retried after two minutes.

Each request conservatively reserves input UTF-8 byte count plus framing allowance at the token rate, and the full output allowance. Reservations must fit **$0.10/request, $0.25/UTC day and $5/UTC month**, enforced in a Firestore transaction across all review users. Reservations remain counted even if a request fails; this favors staying under the application budget. These are application estimates at the documented rates, not a guarantee about Google's invoice, taxes, price changes or usage outside this feature. Set provider project spending controls too. Recheck pricing before changing models/rates. Cached requests need no new reservation.

## Storage and verification

Server Admin SDK only: `translationDrafts/{uid}/drafts/{sourceId}` and `translationReviews/{uid}/results/{hash}`. Existing default-deny Firestore rules prohibit direct client access. APIs verify real Firebase tokens, active account role, same-origin mutations, ownership, source allowlist, exact source hash, size and optimistic draft version. No source body appears in anonymous page HTML. Account deletion recursively removes both private roots. Aggregate `translationUsage/day-*` and `month-*` contain only reserved amounts, no author identities or draft text.

The UI keeps unsaved text in memory only and clears it on logout/account changes. Gemini errors and server logs never contain keys or draft bodies. No AI call runs during normal builds, free checks, typing, saving or loading a page.

For initial configuration, an operator can explicitly run `node scripts/check-translation-gemini.cjs` in a server environment with the production settings. It reviews one fixed synthetic English/Tigrinya sentence, reserves cost against the same daily/monthly budget, validates the real structured response, and logs only connection status and token/cost counts. It never loads an author's draft, creates an account or publishes anything. For Vercel Sensitive variables, run it inside an explicitly configured deployment check; do not downgrade secret protections or export keys to local files. It is not a build hook and has no automatic retries.

Run `npx tsx --test tests/translation-review.test.ts tests/translation-studio-server.test.cjs`; browser regression is `node tests/translation-studio.browser.cjs` with `PLAYWRIGHT_PATH` and `EDGE_PATH` set for the installed browser. Provider tests mock Gemini and incur no charges. A real provider smoke test still requires configured credentials.

## Platform-owned translation sales

An administrator can create a sale draft from a saved, complete translation after explicitly confirming fluent human review and source rights. Supply the edition title and translator credit, then **Create sale draft → Open sale draft**. It starts as an unpublished short-story edition with a $0.25 suggested price, which the administrator can change in Pricing. Low-price cart minimums still apply after discounts. Publishing and copyright approval remain separate actions. Creating an edition never charges a reader or changes the free original.

The server creates a private `platformBookRevenue/{bookId}` ownership record in the same transaction as the draft and its escaped text chapters. Source attribution, license, translator credit and adaptation notice are included. Repeated requests reopen the same edition; deleted editions cannot be silently recreated. Direct client SDK access to the ownership record is denied, including to administrators; public book fields and language cannot set payment ownership.

These editions pay into AfroNarra's **existing platform Stripe account**. The platform keeps net proceeds after processing; order `platformFee` records those proceeds and `sellerEarnings` is zero. They need no author Connect onboarding and create no author royalty liability, transfer or payout. Admin revenue reports include their proceeds. Normal author books and independently translated author books keep the existing commission and Connect flow.

A cart containing platform translations uses a platform charge with the existing separate-transfer flow for any author-owned lines. Fee and discount allocations remain balanced to the cent. Platform lines retain their own net amount, and only author lines create royalty liabilities. Refund reconciliation removes refunded reading access and purchase locks without placing a platform sale on an author payout hold. The hourly royalty worker also excludes platform orders from author reconciliation.

`scripts/check-platform-payments.cjs` is an explicit read-only production configuration check: it verifies the platform Stripe account's charge and payout readiness without creating a charge, refund or transfer. No Stripe account is created for an individual administrator, and changing the signed-in administrator never changes the platform's Stripe account.
