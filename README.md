# Between Us

Adult couples and party game. English + Brazilian Portuguese. Node server + Neon Postgres.

## Run it on your computer
1. `npm install`
2. Test without a database: `npm run demo`, then open http://localhost:3000
3. With your Neon database: set `DATABASE_URL`, then `npm start`

## Deploy to Vercel
1. Push this folder to the GitHub repo `couple-games`.
2. In Vercel: Add New → Project → import `couple-games`. Leave Framework as "Other". Leave Build Command and Output Directory as they are (vercel.json sets them).
3. Add environment variables (Settings → Environment Variables):
   - `DATABASE_URL` = your Neon connection string (use the pooled one, it has `-pooler` in the host). Required.
   - `RESEND_API_KEY` and `EMAIL_FROM` = optional. Without them, sign-up skips email codes.
   - `DEEPL_API_KEY` (or `GOOGLE_TRANSLATE_KEY`) = optional, turns on chat translation.
4. Deploy. Tables are created automatically on the first request.

## Files
game-server.js (API + game logic), decks.js (games and shelves), prompts.json (all prompts), couple.js (streak, sparks, Our Place, keepsakes), schema.sql, public/index.html (the app), public/preview.html (offline demo with bots, built by build-preview.py), api/index.js + vercel.json (Vercel), demo.js + t_api2.js (tests with an in-memory database).
