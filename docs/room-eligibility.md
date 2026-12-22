# Room eligibility, partner links and reward integrity

Branch `feature/room-eligibility` (change 1 of 3 for the Revision 3 handoff). No payments, ads, paywalls or deferred systems.

## What changed
- **Partner links** (`partner_links` table, `/api/partner/*`). Two people must both accept. One active link per user. Decline and unlink keep every record. Nothing is ever auto-linked, merged, transferred or deleted. Existing pairs who already share a couple record are *offered* a one-tap confirmation; the original record is reused untouched.
- **Couples access needs a confirmed link.** Home, shared Sparks, Keepsakes and Couples rooms check the link on every request. Unlinking returns any Couples room to the lobby. While a request is pending, the Play button says "Play as friends".
- **One game definition per title** in `decks.js` (`contexts`, `min`, `max`, `heats`) and one `eligibility()` function used on start, join, replay and audience change. Room cap stays 8.
- **Frozen sessions.** `state.session` records id, audience, roster, length, variant when a match starts. Replays get a new id. Late joiners cannot join a running match.
- **Rewards.** Seen-card history (`markSeen`) is separate from currency (`credit`). Credits are idempotent (`sessionId:round`), re-check the link inside the same transaction, and never happen for Friends rooms, bots, demos or solo play.

## Migration (additive, safe to run twice)
`schema.sql` appends `CREATE TABLE IF NOT EXISTS partner_links ...` plus three partial unique indexes. The server runs it at start-up. No existing table or balance is modified. `couples.state` gets a `paid` array lazily the first time a round is credited.

## Rollback
1. Redeploy the previous commit.
2. Optionally `DROP TABLE IF EXISTS partner_links;`.
Balances, Keepsakes and furniture live in `couples.state` and are untouched by either step. Re-linking the same pair restores the exact balance (covered by the test).

## Things to know before deploying
- Existing couples must confirm once (the home screen shows "You played together before" with a Confirm button). Their balances wait, unchanged, until then.
- Games already running at deploy time keep working but earn nothing until the link is verified.
- The two "coffee" guest profiles are not touched by this change; the manual merge is separate.

## Tests
- `node test-decks.cjs` (deck regression).
- `PORT=3950 node demo.js` then `PORT=3950 node test-links.cjs` (partner links, eligibility matrix 1/2/3/4/5/8/9 players, payouts, idempotency, unlink/relink).
- `python3 build-preview.py` regenerates `public/preview.html`.
