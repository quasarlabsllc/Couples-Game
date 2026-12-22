# Game discovery

Branch `feature/game-discovery` (change 2 of 3, stacked on `feature/room-eligibility`). No migration, no new tables, no deferred systems.

## What changed
- **Recommendations.** `recommend()` in `decks.js` returns up to 3 games that can start right now for this audience, group size and link state. Never-played titles come first, then the one played longest ago. Heat-locked titles are left out. The room view carries `recs`, `recent` and a per-game `eligibility` map, all from the same `eligibility()` used when starting.
- **Recently Played.** The last 6 games started in a room (newest first, no duplicates), kept in the room state, shown as chips.
- **Surprise Me.** `POST /api/rooms/:code/surprise` (host only) only *suggests* a game. The app shows it; nothing changes until the host taps Start, and the game starts through the normal path with the room's own heat and Sips. It cannot pick a heat-locked game or one this group cannot play.
- **Heat needs everyone.** Lowering heat is immediate. Raising it creates a proposal every player must agree to (`/heatVote`). A new player joining or an audience change clears it. Starting a game can no longer raise heat; a Spicy-only game at Sweet is refused until everyone agrees.
- **Counts shown before start.** Every tile shows its player range ("2 players", "2-4 players"), and a disabled tile says why ("invite 1 more", "up to 4 players", "link with your partner first").
- Seats are kept when someone's app disconnects (the roster is not touched by connection state), and joining a running match is refused.
- Heat, length and Sips remain independent controls. Defaults stay Sweet with Sips off.

## Rollback
Redeploy the previous commit. Nothing was migrated.

## Tests
`PORT=3950 node demo.js` then `PORT=3950 node test-discovery.cjs` (28 checks), plus `test-links.cjs`, `node test-decks.cjs`, and `python3 build-preview.py`.

## Known limits
- Recently Played is per room, not per account.
- With bots in the room, heat proposals count bots as agreeing (test accounts only).

## Host can remove a player

If someone is away or disruptive, the host can tap ✕ next to them in the lobby (between games). The server route is `POST /api/rooms/:code/remove {userId}`: host only, not yourself, not during a game. Their seat is freed and any pending heat request is recalculated for the people still there (if all of them had already agreed, the heat goes up). The removed player can rejoin with the room code. No schema change.
