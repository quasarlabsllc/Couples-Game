# Playtest report (preview.html, 2026-12-17)

How it was tested: Playwright at 390x860, guest "Leo" plus the bots Fudge and Biscuit. I played every game for 3 to 9 rounds. Couples (2 players) covered truths, meld, deep, guess, ttl, wyr, mlt, nhie and spill. Party (3 players) covered funny, mlt, who, nhie, wyr, spill, meld, ttl and guess. Heats 0, 1 and 2 were tried, and sips was on for wyr, nhie, spill, meld, ttl, guess, funny and mlt. I also tested the daily question, Our Place (buying items, themes and frames, running out of sparks), Keepsakes (keeping and listing), chat, playing NHIE down to 0 fingers, and Portuguese (profile, then truths, meld, spill and funny). I read all 708 prompts in prompts.json. There were no JS errors in the console. Screenshots are in /tmp/playtest/.

---

## 1. Bugs, ranked

1. **Pick & Tell shows "You matched!" when the answers actually disagree.** Steps: Couples, then Play together (invite Fudge), then Pick & Tell. When `truths-n2` "Who wins our arguments?" comes up, both players pick "Me, obviously" and the result is "💞 You matched!" (screenshot truths_couple_0_r1s1). Options that depend on who is speaking ("me" / "you") break the matching. **Fix:** don't use relative options in truths, or tag such cards `noMatch`.
2. **Some Pick & Tell options are written from the wrong person's point of view.** `truths-9` "What did you notice about me first?" offers "My smile / My eyes", but the person answering means *your* smile. `truths-n14` "Which part of me is your weakness?" offers "My lips / My hands / My voice". The same problem is in the PT text ("Meu sorriso", "Minha boca"). See the rewrites in the per-game section.
3. **Spill or Sip in Sweet silently turns the heat up.** Steps: in the room lobby pick Sweet 🍬, then Spill or Sip. The first card was `spill-n29` "Rate your own kissing", and back in the lobby the heat is now Spicy. Nothing told the player. **Fix:** show a 🌶 badge on the game tile while the heat is Sweet, and ask "Spill or Sip needs Spicy. Switch?" before starting.
4. **"Naughty" mostly deals clean cards.** `allowed()` keeps every card with heat ≤ the room heat and then draws uniformly. At Naughty in Couples, only 4/45 Guess cards are heat 2, plus 3/43 Who, 4/43 Meld and 2/32 TTL. In play, 4 Guess rounds at Naughty were all heat 0, and WYR at Naughty dealt "whisper vs shout". **Fix:** weight the draw. Make about 60% of cards the chosen heat, 30% one step below and 10% the rest. Also write more heat-2 cards for guess, who, ttl and meld.
5. **The Mind Meld result always says "+1 point".** The rule text says Exact = 3 · off by 1 = 2 · off by 2 = 1, and the stars do go up by 3/2/1, but the row label is the fixed string `youGot: '+1 point'`. Steps: Mind Meld, guess off by 1, and the result reads "6 ✅ +1 point" while the score moves +2. **Fix:** show the real number of points.
6. **A wrong guess shows nothing (Guess the Answer, Mind Meld with sips off).** Only right guesses get a ✅. With sips off, a miss gets no ❌ and no "Fudge picked X". Screenshot guess_couple_2_r0s1: "Picked: Quality time / Guess: Gifts" has no verdict. **Fix:** add ❌ and "so close / not even close" copy.
7. **Guess the Answer cards in first person read wrong for the guesser.** The guesser sees "How do I sleep?" and "My dream house?" while guessing about Fudge. **Fix:** show it as "🎯 About Fudge: How do I sleep?" (PT: "🎯 Sobre o Fudge: Como eu durmo?"), or write those cards in third person.
8. **About 26 Who Said It prompts can never be dealt.** Who Said It is only on the Party shelf, but cards tagged `aud:'c'` (who-1…20, who-n17…n27) are only allowed in Couples rooms, so they never come up. Also, **with 3 players the game is trivial.** Each guesser matches 2 answers to 2 people, so the first pick decides the second. **Fix:** retag the good ones `b`, rewrite them without "you/us", and add one fake decoy answer from the app when there are 3 players (or require 4+).
9. **The Party lobby with 2 players opens on locked games.** Funniest Answer and Who Said It sit at the top marked "3-8 players" and can't be tapped. Also, while waiting alone in a party room the screen says "Waiting for the other player to join". **Fix:** move locked games to the bottom with a "Invite 1 more to unlock" chip, and say "Waiting for friends…".
10. **Our Place sheet problems.** The "Not enough sparks" toast covers the bottom item in the sheet (the ✨6 light bulb you *can* afford) and fires twice. The sheet is titled "Our Place" instead of the spot name. Items you can't afford aren't dimmed. Steps: Our Place, buy painting + plant + TV, then tap a slot (screenshot 15_broke).
11. **Your avatar and your partner's are identical.** A new guest gets 🦊 and Fudge is also 🦊 (home and every game screen). With 2 players you can only tell them apart by the colour ring. **Fix:** never give a new player the partner's emoji.
12. **The Most Likely To drink tag reads as a vote.** The row "Biscuit / Biscuit · 🍺 Drink" looks like "voted Biscuit, drinks". **Fix:** put the 🍺 on the player chip or in the results bar, not after the vote.
13. **The Couples room borrows Party UI.** It shows "2 of 8 players", an invite-a-third button and a "Room code" tile on the Couples home. This feels off for a couple. Hide all three in the Couples world.
14. **You can't choose the Deep Talk level.** The level goes up every 5 cards (`1 + floor(played/5)`), so a couple who want to go deep must sit through 10 warm-ups. The **daily question pool is also Deep L1–2** (DAILY_POOL), so daily answers repeat Deep Talk cards (for example, today's question = `deep-b4`).
15. Small PT/UI wording fixes: "É a vez de Fudge" should be "Vez do Fudge" or "Vez de Fudge!" (no article, since gender is unknown). "Banquinho quente" isn't a BR expression; use **"na berlinda"** ("Você está na berlinda!"). For Mind Meld, label cards "ESCALA 1" or "SCALE 1" instead of "PERGUNTA 1" / "PROMPT 1".

Preview-only (bots): the Mind Meld bot lands exactly on the target whatever the clue, the TTL bot ignores the theme, and bots answer in English in PT mode. These don't affect real play.

---

## 2. Per game

How the real game is played, from a few quick searches: NHIE is played in a circle where you drink or drop a finger; a common house rule is that if nobody drinks, the reader drinks, and some groups make a lone drinker explain the story. Wavelength's "juice" is the **group debate** over where the dial goes, plus the reveal of near-misses. TTL is won by poker face, plausible lies and outrageous truths, and at parties people grill the player before guessing. Quiplash-style games work because voting is **anonymous** and the authors are revealed after. MLT means everyone points on 3 at once and the most-pointed person drinks. Spill/Truth-or-Drink is fun because of the tension of skipping and because answers are said **out loud**.

### Pick & Tell (truths): fun 6, fit 6
Works as "both answer, then compare". Where it isn't fun: once you've matched there is nothing left to do.
Fixes: (1) fix the match logic and pronouns (bugs 1–2); (2) after a reveal, add "Why that one?" with a quick reply box when the answers differ; (3) 8 of the couple cards assume a long-distance couple (see the LDR note under Overall).
- `truths-9` → "What did you notice about me first?" with options **Your smile / Your vibe / Your eyes** | PT: "O que você reparou primeiro em mim?" **Seu sorriso / Seu jeito / Seus olhos**
- `truths-n14` → options **Your lips / Your hands / Your voice** | PT: **Sua boca / Suas mãos / Sua voz**
- `truths-n2` → "Who apologizes first after a fight?" with options **Always me / Always you / Whoever's hungrier** | PT: "Quem pede desculpa primeiro depois de uma briga?" **Sempre eu / Sempre você / Quem tiver mais fome**. The match logic must treat "me/you" as opposites, or turn match display off for this card.
- `truths-6` "What worries you most about our future?" is a heavy heat-0 card with an LDR option. Move it to Deep Talk L3 or cut it.

### Deep Talk: fun 7, fit 7
The levels idea is great. Questions are good and the L3 cards are real. Problems: there's no level picker, and the cards overlap the daily question.
Fixes: (1) add a level picker (Warm up / Connect / Real) in the lobby; (2) take daily questions from their own pool; (3) cut the near-duplicates below.
- Near-dupes, keep one of each: `deep-b5` / `deep-n30` / `deep-n68` (proud of…); `deep-n10` / `deep-n34` (compliment); `deep-b20` / `deep-n33` (feel most yourself/confident).
- `deep-n65` "What part of your past still shows up in how you love?" points toward exes in Couples → "What from how you grew up shows up in how you love?" | PT: "O que da sua criação aparece no seu jeito de amar?"
- `deep-n53` "When did you last cry, and what was it about?" is fine at L3. Keep it.

### Mind Meld (meld): fun 7, fit 5
Clue-giving is fun, and the great cards are the subjective ones (`meld-n1` underrated/overrated, `meld-n17` grandma approves/faints, `meld-n40` tell on a first date/take to the grave). What's missing in Party is the real hook: everyone guesses alone, so there's no debate.
Fixes: (1) in 3+ player games, use **one shared dial** that any guesser can drag (or a 30-second "discuss in chat" step) and lock it in together; (2) fix the points label and show ❌ on a miss; (3) swap objective scales for opinion scales.
- Cut the objective or low-debate scales: `meld-n2` Useless/Useful, `meld-n8` Cheap/Expensive, `meld-n28` Quiet/Loud, `meld-n7` Easy/Hard to cook, `meld-n14` Fragile/Indestructible.
- Add couple-specific scales: "So me ⟷ So you" | "A minha cara ⟷ A sua cara"; "Our kind of date ⟷ Never with us" | "Nosso tipo de programa ⟷ Jamais a gente"; "Ick ⟷ Turn-on" (heat 1) | "Broxante ⟷ Atraente".

### Guess the Answer (guess): fun 6, fit 7
The flow is clear and turns alternate cleanly. The old cards are bland one-liners.
Fixes: (1) show a verdict (❌/✅) and "Fudge picked X"; (2) add a name prefix to first-person cards; (3) weight toward the chosen heat. At heat 2 there are only 4 Couples / 1 Party cards.
- Cut or replace the bland cards: `guess-1` snack, `guess-3` season, `guess-5` coffee, `guess-7` movie, `guess-9` pet, `guess-12` vacation. The newer guess-n cards are much better (n3 appliance, n4 arrested, n13 desert island).
- `guess-n17` "House fire, what do I grab first?" is a bit dark for a light game → "Phone dies for a day. What do I miss most?" with options **Music / Texting you / Maps / Social media** | PT: "Celular morreu por um dia. Do que eu mais sinto falta?" **Música / Falar com você / GPS / Redes sociais**

### Two Truths & a Lie (ttl): fun 5, fit 5
Writing three statements on a phone is slow, and the guess is instant. The part that makes it fun in real life (grilling the player, poker face) is missing.
Fixes: (1) add a 45-second "Grill them" step: guessers send 1 question each to the writer before voting (it works in chat too); (2) after the reveal, show "Tell the story behind the weirdest truth" and give the writer a 🎤 point if they tell it; (3) put 1 example line under each theme for players who stall ("e.g. I once got stuck in a ski lift").
- `ttl-b16` "crushes and flirting" (aud b) brings up past crushes in Couples → retag `f`.
- `ttl-n16` "Theme: fantasies about us": lying about a fantasy is awkward → cut it, or change to "Theme: things I'd love to try with you" | "Tema: coisas que eu adoraria fazer com você".
- `ttl-b15` "free choice" is a weak theme → "Theme: something that happened this year" | "Tema: algo que aconteceu este ano".

### Would You Rather (wyr): fun 6, fit 7
"Minority drinks, even split nobody drinks" is a good rule. Many couple cards are not real dilemmas.
Fixes: (1) cut the easy choices; (2) weight the heat; (3) after a split vote, show "Defend your pick" with a 1-line reply.
- Cut (obvious picks or not much of a choice): `wyr-3`, `wyr-13`, `wyr-14`, `wyr-b16`, `wyr-b28`, `wyr-n3`, `wyr-n13`.
- `wyr-25` PT "Me fazer usar a sua" is awkward → "Eu dormir com a sua".
- `wyr-6` PT "Dormir juntos numa chamada" → "Pegar no sono juntos em chamada".
- `wyr-b22` PT "Só ser íntimo(a) no escuro / com a luz acesa" is stiff → "Só fazer amor no escuro / Só fazer amor de luz acesa".

### Most Likely To (mlt): fun 7 (couples) / 8 (party), fit 8
Strong, quick and readable. The wording is inconsistent: about 40 old cards are fragments ("Most likely to cook something that burns." / "Mais provável de…") and the new ones are questions ("Who's most likely to …?"). In PT, "Quem é mais provável de" is a literal translation. The natural BR phrasing for this game is **"Quem é mais capaz de…"** (or "Quem tem mais cara de…").
Fixes: (1) normalise all cards to "Who's most likely to …?" / "Quem é mais capaz de …?"; (2) in Couples, add a "guess what they'll point at" twist so two people pointing at each other has some tension; (3) move the drink tag (bug 12).
- `mlt-24` "forget everyone else when we reunite" (LDR) → "Who's most likely to cancel plans just to stay in together?" | "Quem é mais capaz de desmarcar tudo pra ficar em casa juntinho?"

### Never Have I Ever (nhie): fun 6 (couples) / 7 (party), fit 6
The finger counter and the "🏆 Fudge wins" end screen work well. With 2 players it turns into a quick race with no stories.
Fixes: (1) when exactly one person says "I have", show "📖 Story time: tell it or sip"; (2) in Party, let players write their own NHIE line every 3rd round (the real game is targeting your friends); (3) fix the PT below.
- `nhie-b14`, `nhie-b16` PT "fui íntimo(a)" is stilted → "Eu nunca fiz amor num lugar público" / "Eu nunca fiz amor num carro".
- `nhie-b10` PT "tomei banho pelado(a) em lugar aberto" → "Eu nunca nadei pelado(a)".
- `nhie-b11` (caught kissing by a parent), `nhie-b13`, `nhie-b14`, `nhie-b16` are aud b, so in Couples they point at past partners → retag `f`, and add Couples versions: "Never have I ever wanted to kiss you somewhere we really couldn't." | "Eu nunca quis te beijar num lugar onde não dava de jeito nenhum."
- LDR-only: `nhie-2`, `nhie-9`, `nhie-11`, `nhie-17`, `nhie-n5` (see the LDR note).

### Spill or Sip (spill): fun 7, fit 7
Betting on whether someone will answer or sip is the best idea in the app. Typing the answer kills it at a party, where you'd just say it out loud.
Fixes: (1) give the hot-seat player two buttons, **"🗣 I said it out loud"** and "✍️ Type it" (for remote play); (2) fix the Sweet auto-bump (bug 3); (3) PT copy "na berlinda".
- Aud b cards that pull in past partners in Couples: `spill-b1` (flirtiest message ever sent), `spill-b6` (secret crush), `spill-b7` (impress someone), `spill-b19` (compliment on your body). Retag them `f` and add Couples versions:
  - "What's the flirtiest thing I've ever sent you that you never replied to properly?" | "Qual foi a mensagem mais ousada que eu te mandei e você nunca respondeu à altura?"
  - "What compliment from me do you replay in your head?" | "Qual elogio meu você fica repetindo na cabeça?"
- `spill-n2` "habit of mine that secretly annoys you" can start a real fight on a date → move it to Deep L2 or soften it: "…that you've secretly started to find cute?" | "…que você passou a achar fofa em segredo?"

### Funniest Answer (funny): fun 8, fit 8
The best Party game. The prompts are well written in both languages (`funny-n38` safe word and `funny-n41` sexy voice are great), and voting is anonymous with authors revealed after, as in the real thing.
Fixes: (1) add a 60-second timer with a visible countdown, so the whole party isn't waiting on one slow typer; (2) reveal answers one by one with a little drumroll instead of all at once; (3) with 3 players, give each player 2 votes so ties stop happening (I got a 3-way tie in round 3).
- Dupes with other games: `funny-n16` autobiography (= `who-n4`) and `funny-n15` useless superpower (≈ `who-n9`). Cut the funny copies.
- `funny-n12` "first law as president" is generic → "The rule this group needs written on the fridge: ___" | "A regra que esse grupo precisa colar na geladeira: ___".

### Who Said It (who): fun 5 (3 players) / 7 (4+), fit 6
The prompts are good (`who-n6` warning label, `who-n12` villain origin), but 3 players makes it trivial (bug 8).
Fixes: (1) add a fake answer from the app as a decoy when there are 3 players; (2) rescue the 26 dead Couples cards by retagging the neutral ones `b` (`who-6`, `who-9`, `who-13`, `who-16`) and cutting the partner-addressed ones (`who-18`, `who-n23`–`n27`); (3) give a bonus point to the author nobody guessed.
- `who-17` "The first thing I'd do when we finally meet is…" suggests the couple has never met → cut it.

---

## 3. Overall top 10 changes

1. **Fix the scoring and matching messages.** Pick & Tell relative-option matching, the Meld "+1" label, ❌ on misses in Guess and Meld, and wrong-perspective options (truths-9, n14). The app currently tells players the wrong result.
2. **Weight the draw toward the chosen heat.** Without this, Naughty doesn't feel naughty. Then write about 10 more heat-2 cards each for guess, who, meld and ttl.
3. **Add a living situation setting for the couple** ("We live apart / together"). Tag about 20 cards `ldr` (truths-2/6/8/14, nhie-2/9/11/17/n5, mlt-3/24, guess-20, wyr-6/7/15/16, who-17) and only deal them to long-distance couples.
4. **Clean up the audiences.** Retag the b cards that refer to past partners as `f` (spill-b1/b6/b7/b19, nhie-b11/b13/b14/b16, ttl-b16, deep-n65), and rescue the 26 unreachable Couples Who cards.
5. **Spill or Sip:** add a "said it out loud" option, show a 🌶 lock badge plus a heat prompt instead of silently raising the heat, and use the PT "na berlinda" copy.
6. **Mind Meld group dial in Party** (one shared guess everyone argues about). This is the core of the real game.
7. **Two Truths: add a "Grill them" question step and "story behind the truth".** Right now it's a 5-second guess after 2 minutes of typing.
8. **Party lobby:** put playable games first, put locked ones last with "invite 1 more", add a 3-player decoy for Who Said It, and add a timer to Funniest Answer.
9. **Couples polish:** distinct default avatars, hide "of 8 players", invite-third and Room code in Couples, add a Deep level picker, and use a separate daily-question pool.
10. **PT pass:** use "Quem é mais capaz de…" for all MLT cards, fix "fui íntimo(a)" → "fiz amor", fix wyr-25/wyr-6/nhie-b10, and write "Vez de {nome}". Our Place sheet: show the slot name, dim items you can't afford, and stop the toast covering the item list. Also consider starting with more sparks or paying more per round (60 start + 2/round means about 12 rounds for one TV).
