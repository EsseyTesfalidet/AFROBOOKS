# Admin translations

Open **Admin → Translations** (`/admin/translations`). Choose an original from the 70-edition free collection and a different target language. Tigrinya is the default; Amharic, Swahili, Oromo, Somali, French, Portuguese and English are also supported. The old `/translation-studio` address redirects here. Authors and readers cannot use the generation or publishing APIs.

## Generate, edit and publish

1. Press **Generate book draft**. Gemini translates every source section, then generates original cover artwork and checks pricing references. You do not need to write the translation. Keep the tab open while it works. Pause, close or leave the page to stop after the current request; **Resume generation** continues from saved progress without charging for completed sections again.
2. Open each completed chapter. The original appears beside editable translated text. Change the chapter heading or text, **Save chapter edits**, then **Mark reviewed & next**. Completed chapters can be edited while later sections are generated. Automated checks flag missing text, invalid characters, numeric differences, repetitions, unusual length and likely script problems. These checks cannot establish semantic accuracy or reliably distinguish Tigrinya from Amharic. Fluent human review is required. Editing a reviewed chapter removes its approval.
3. Review the cover. Gemini produces the illustration; the application typesets the title and original author separately using bundled fonts, including Ethiopic glyphs. Saving the edition title updates its cover preview. Bundled Manrope and Noto Sans Ethiopic fonts supply the same fallback on the build machine and server. Unexpected Cyrillic letters in a Tigrinya/Amharic title must be corrected before publication; AI output is still a draft. **Regenerate artwork** is an explicit additional paid AI request. The current cover stays until a replacement succeeds.
4. Set the translated title, editorial credit and reader price, then **Save edition details**. Price research records dated Google Books retail quotes and same-language AfroNarra catalog prices when available. External quotes may differ in edition, format or language. If no actual prices are available, the result is explicitly labeled a pricing guide. Suggestions are $0.25 for short stories and $0.99–$1.99 for books, capped against available comparisons. They do not guarantee demand or the optimal price. The administrator chooses the final amount. Existing small-price cart minimums and discounts still apply.
5. Review the source license and attribution, confirm the cover, price and all chapters, then **Publish translated edition**. Publication creates a separate live book and a public cover. It never reprices or edits the free original. Readers use the normal buy-once library access. Later changes require saving, reviewing affected chapters and explicitly publishing updates.

**Your saved translations** reopens private projects, including partially generated drafts and published editions. Draft text and cover previews require the owning administrator. There is no automatic publication or automatic human approval.

## Publishing rights

The source allowlist contains CC BY 3.0/4.0 stories and US public-domain classics. Preserve original author/illustrator attribution, source and license links, and identify the translation, editorial work and AI-generated cover. Creative Commons permissions on an adapted source are not erased by charging for access.

US-only source editions remain restricted when opened, including from server caches. Translating them does not automatically clear worldwide rights. Before publishing a restricted original into the worldwide paid catalog, the administrator must record an explicit assessment or permission covering the exact source and sale territories. The application records that evidence and approval; it does not legally validate it. A globally licensed story is the simplest starting point. See [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) and [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

## Gemini setup and cost

The existing Vercel project uses server-only `TRANSLATION_GEMINI_API_KEY`, `TRANSLATION_GEMINI_PAID_TIER=true` and `TRANSLATION_AI_ENABLED=true`. Store the key as Sensitive; never put it in client code, chat or Git. The paid-tier flag acknowledges actual API billing; it does not enable Google billing itself. A consumer Google AI Pro subscription is separate from API billing. See [AI Studio keys](https://aistudio.google.com/api-keys), [billing](https://aistudio.google.com/docs/billing) and [data terms](https://aistudio.google.com/docs/terms).

Rates checked 2026-11-27 against [Google pricing](https://aistudio.google.com/docs/pricing):

- Text: fixed `gemini-3.5-flash-lite`, $0.30/million input tokens and $2.50/million output/thinking tokens. Sections are bounded, use structured JSON, one candidate and a 4,096-token output limit. Exact block coverage is checked; blocked, malformed and truncated responses are not saved as completed translations.
- Cover: fixed `gemini-3.1-flash-lite-image`, one portrait 1K illustration. A typical 1K image is approximately $0.0336 before input/thinking and tax. Each image request reserves $0.10. Text is typeset locally after the model returns artwork; source illustrations are not copied into the prompt.

All translation and legacy-review requests share transactional limits of **$0.10/request, $0.25/UTC day and $5/UTC month**. Text requests reserve a conservative input-byte bound plus the full output allowance. Successful generation and cover calls settle to validated usage at conservative documented rates; unknown usage and failures retain the full reservation. A long book may span multiple daily budgets. Budget exhaustion saves progress and stops the loop; it never automatically increases spending. Configure Google project spending controls too: application estimates do not include tax, price changes or API use elsewhere.

Calls use fixed Google endpoints, no tools, 45-second timeouts and no automatic billed retries. Typing, saving, reviewing, opening pages and normal builds do not invoke Gemini. Price research uses public listings and the existing catalog, without an AI search charge. Only the source sections needed for generation are sent; no payment details or user email go into prompts.

## Payments

The private `platformBookRevenue/{bookId}` record is created atomically with the edition and chapters. Its version 2 policy binds the owner, allowlisted source/hash, language, draft version and publishing-rights approval. Version 1 records remain supported for existing pilot editions. Public book flags, book language and checkout input cannot establish revenue ownership.

Sales go to **AfroNarra's existing platform Stripe account**, which keeps proceeds after processing. Order `platformFee` records the platform net; `sellerEarnings` is zero. No administrator Connect onboarding, author liability, royalty transfer or author payout hold is created for these lines. Normal authors retain their existing commission and Connect arrangement. Mixed carts balance fee allocations to the cent and create liabilities only for author-owned lines. Refund reconciliation and the royalty worker recognize platform lines. No new charge, refund or transfer is needed to configure translation publishing.

Tigrinya edition IDs preserve the old pilot formula, so existing purchasers retain access after an update. Other language editions get distinct stable IDs. Deleted editions cannot be silently resurrected.

## Security, storage and verification

Drafts: private Firestore `adminTranslationProjects/{projectId}` with generated parts, chapter overrides and request metadata in subcollections. Draft artwork: private Cloud Storage `admin-translations/{ownerUid}/{projectId}/...`, without public download tokens. Cover previews require an authenticated owner request. Full source books are loaded from cloud storage into bounded server memory, not saved on a developer's computer. Only explicitly published covers receive public download tokens. Account deletion removes private project documents and draft assets.

The API verifies real Firebase tokens, active administrator status, same-origin writes, the expected account, allowed source/language, territory, body limits, cost budget, locks and optimistic versions. Existing default-deny Firestore/Storage rules prevent direct client access to private projects, budgets and revenue policies. Unsaved edits stay in component memory and clear on account changes/logout. Logs contain neither source/draft bodies nor keys.

Verification commands:

- `npm test`: regression tests, including generation coverage, ownership isolation, locks, budgets, review invalidation, private covers, publication and platform revenue allocation; mocked providers incur no AI fees.
- `node tests/translation-studio.browser.cjs`: real browser workflow, pause/resume, editing/review, cover/pricing, publication, persistence, account isolation and 320–1280px layouts; set `PLAYWRIGHT_PATH` and `EDGE_PATH` for the installed browser.
- `node scripts/check-admin-translations.cjs`: explicit read-only check of all cloud source editions; no text written to disk. Requires server Firebase settings.
- Add `--prepare-sample` to that operator command only when explicitly preparing the first private Tigrinya sample. It requires exactly one active administrator, reuses saved progress/cover, shares the production budget, and never marks chapters reviewed or publishes. With Vercel Sensitive variables, run only inside an explicit one-time deployment check; do not downgrade secrets or add it to normal builds.
- `node scripts/check-platform-payments.cjs`: explicit read-only Stripe charge/payout readiness check; creates no payment or transfer.

Legacy manual pilot drafts and their API remain private and admin-only for compatibility. New work uses the automatic Admin workspace.
