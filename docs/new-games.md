# New games: Risk It, Rank Me, Date Night Draft

Branch `feature/new-games` (change 3 of 3, stacked on `feature/game-discovery`). No migration and no new tables. The library has 13 titles; Risk It is a variation inside Guess the Answer.

## Risk It (Guess the Answer variation, exactly 2 players, Couples or Friends)
Same flow and deck as Guess the Answer. The guesser also picks a confidence of 1, 2 or 3. A match earns that many points, a miss loses them, and totals may go below zero. Bets stay hidden until the reveal. 16 rounds Standard, 30 Extended. Sparks are paid per round exactly like two-player Guess, so confidence and results never change them.

## Rank Me (2 to 4 players, Couples or Friends)
The spotlight player ranks four options in secret; the others guess the order. 1 point per correct position plus 2 for a perfect order. 8 rounds Standard (9 for 3 players so everyone gets equal turns), 12 Extended. 54 bilingual Sweet cards usable by both audiences (test requires 48 or more per audience). Options have stable ids (their index). Tap to place, with up/down/remove controls. Sweet only, so it shows a "Sweet only" tag rather than a heat setting that does nothing.

## Date Night Draft (2 linked partners, Couples only)
Choose Together or Remote first. Players alternate drafting; each turn shows 3 of 12 options for one decision. Standard: setting, food, activity, soundtrack, small surprise, ending (6). Extended adds timing, budget, backup and a keepsake (10). Redraw (until fewer than 3 unseen remain) and pass are free and pay nothing; a passed round pays 0 Sparks. The final plan can be edited and copied. A single shared Keepsake is created only when both partners agree to the final text, once per session (idempotent key). 12 bilingual options for every decision in both settings; Remote options need no in-person step.

## Library
Each title has rules, actual player count, estimated minutes, samples and a no-reward solo demo (Risk It has its own inside the Guess entry).

## Rollback
Redeploy the previous commit. Data files added: `rank-prompts.json`, `draft-data.json`. A Keepsake created by Date Night Draft stays in the couple record (it is an ordinary Keepsake with a `key` field).

## Tests
`node test-decks.cjs` (1545 cards, 610 session plans). With `PORT=3950 node demo.js` running: `test-games.cjs` (43 checks), `test-discovery.cjs`, `test-links.cjs`. `python3 build-preview.py` rebuilds the offline preview.

## Not verified
No screenshots were taken and nothing was run against production or a real Neon database; all integration tests use the in-memory PGlite server.
