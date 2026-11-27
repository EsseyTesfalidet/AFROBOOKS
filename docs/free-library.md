# Free collection

The collection lives at `/free`, with links from Read, Listen, the public homepage and subscription options. Browsing metadata is public. Reading and listening require a verified signed-in account, with no checkout or payment card. Titles opened by an account appear in its Library with cloud reading/listening progress. Free editions never create orders, paid entitlements or creator royalties.

The collection contains **70 editions**: 30 African story editions, including the Tigrinya translation of *I like to read!*, and 40 classics. Forty editions include audio. The second batch adds 20 English classics and ten complete English audiobooks, attached to the corresponding books rather than duplicating their catalog entries. These ten recordings are explicitly marked as complete; their audio editions may divide chapters differently from the reading editions. The Aesop recording still covers Volume 1 (introduction and fables 1–25), while its text contains all 284 fables. Its page states that distinction. Some classics discuss slavery, racism, violence and other historical subjects; they are separate from the children's picture stories in the category filter.

## Storage and account access

Full books, story illustrations and hosted narration are private objects in the existing Firebase bucket. Next.js loads them through the authenticated `/api/free` route. Public files contain only catalog metadata, rights notices and small cover previews. Full text is excluded from anonymous reader HTML and the app bundle. Private hosted media links expire after four hours and are issued only after account and territory checks. LibriVox recordings stream from their reviewed Internet Archive files; no whole audiobook downloads or extra audiobook copies are stored on the user's computer or platform bucket. The app requires sign-in to start listening, although the open-license source recordings remain public at their original source.

Progress belongs to `freeLibrary/{uid}/titles/{id}`. Only the authenticated server API accesses these records. Account deletion removes this progress. Switching accounts or signing out hides reading content and stops playback. Saving progress verifies the expected account ID so a request cannot accidentally save to another account after a tab switches users.

Classics are currently cleared for **U.S. access only**, following Standard Ebooks' U.S. public-domain assessment. The API checks Vercel's country header before downloading a body. Unknown or uncleared locations cannot access those editions. Creative Commons African stories have no country restriction. Each edition shows its original writer, illustrator, translator/narrator where applicable, license and source link.

## Bulk import maintenance

`content/free-library/import-plan.json` is an explicit source allowlist, not a scraper accepting arbitrary URLs. Original story files must say CC BY; the pinned repository index and the media page must agree on the exact license version. Noncommercial and other conflicting editions are excluded. Classic sources are pinned to a Git commit and checked for their U.S. public-domain/CC0 notice. Their declared reading order, front matter and endnotes are retained. Artwork is replaced with its source's accessible description where available; decorative publisher pages are omitted. Paragraphs and verse remain readable without external publisher CSS.

Review the batch without writes:

```powershell
node scripts/import-free-library.cjs --review
```

Upload the reviewed batch to the existing private Firebase project using the configured server credentials:

```powershell
node scripts/import-free-library.cjs --upload
```

Both commands keep full source documents and media in memory. The upload writes directly to private cloud storage and verifies the stored bodies. Only resized cover previews and metadata are saved locally. The import refuses to overwrite different existing cloud objects, uses generation preconditions and can resume after interruption. It updates the public catalog only once all planned editions have been verified. A failed partial run cannot make new objects readable through the app's existing catalog allowlist.

`audio-plan.json` pins ten complete LibriVox recordings by catalog URL, edition title, narrator, section count, running time and archive identifier. The importer verifies every recording chapter with a 128-byte HTTP range request. `audio-archives.json` contains the small archive identifier allowlist used by the player; arbitrary external MP3 URLs, unreviewed Archive items and credential-bearing URLs are rejected. Audiobook manifests and their verification records are stored with the relevant edition's audit entry.

`content/free-library/import-audit.json` records source revisions, hashes, chapter counts and stored-body hashes; it contains no book bodies or credentials. The original four editions retain their existing IDs and account progress. The import never runs during a build, deployment or user request.

Validation includes source conversion tests, real route/authentication tests with mocked SDK boundaries, and browser checks for sign-in, account isolation, reader/player behavior and mobile layout. Production smoke checks also verify anonymous API rejection, absent raw media paths, public credits and sitemap entries.

## Translation proposal

Tigrinya is the selected first language for a future paid translation pilot. `translation-pilot.json` shortlists five CC BY stories: *A very tall man*, *Anansi and Wisdom*, *Goat, Dog, and Cow*, *Chicken and Millipede*, and *Why hippos have no hair*. The shortlist is a selection only, with no translated text or paid release. Keep the free originals available and publish approved translations as separate, clearly labeled editions with translator credits. Require fluent human review before publication. No automatic translation, translation charge or paid translation release is included in this free import.

Review adaptation and commercial rights for the exact source edition and sale territories. CC BY permits commercial adaptation with attribution and requires retaining the applicable license freedoms; noncommercial licenses are not approved for this workflow. Public-domain status must also be checked in the destination countries: the current U.S. clearance for a classic does not automatically authorize worldwide sales of its translation. The existing Tigrinya edition in the free collection remains free.

Sources: [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), [Standard Ebooks public-domain policy](https://standardebooks.org/about/standard-ebooks-and-the-public-domain), [U.S. Copyright Office on derivative works](https://www.copyright.gov/circs/circ14.pdf).

The private [Translation studio](translation-review.md) now provides side-by-side Tigrinya drafts and free automated checks for the five selected stories. Optional Gemini meaning review requires separate server configuration and explicit administrator requests. It creates no translations or paid editions automatically, and never substitutes for fluent review.
