# Mafia

The parlor game, with the house rules from the Founders Fund show, played in any web browser. 5 to 16 players, each on their own phone or laptop, with an automatic narrator or one of you narrating. Bots can fill empty seats, so you can play short-handed or try it alone. Talk over a video call or around a table; the game handles the cards, nights, ballots, trials and clocks.

## Rules
- **Cards:** Jacks are mafia (1 to 4, by table size; 3 at a table of 12), the Ace is the angel, the King is the sheriff, everyone else is a townsperson. Lying is encouraged.
- **Night:** the mafia agree on a kill, the angel saves someone (themself included, but nobody twice in a row), the sheriff learns one person's exact role. A dead angel or sheriff is still called, so silence gives nothing away.
- **Day:** argue, then everyone secretly writes two names. The two most-named get 15 seconds each. Everyone else votes in public. The loser dies and their card is *not* announced.
- **End:** the town wins when all the mafia are dead; the mafia win when they equal or outnumber the rest.

Where the show is silent, this game picks: ballot ties are drawn by lot, a tied vote is retaken once and then nobody dies, and mafia who can't agree in 30 seconds kill their most-picked target.

## Bots and the automatic narrator
In the lobby the host can add bots one at a time or fill the table to 8, 12 or 16. If the table is full, a real player who is let in takes a bot's seat. The host chooses **I'm playing** (the narrator is automatic) or **I'm narrating**.

Bots act at night, write ballots, defend themselves and vote. They can't hear your call. During the day, tap a bot to ask it one of seven set questions; everyone sees the question and its scripted answer. Asking "Would you vote out...?" can sway a bot. Bot mafia follow a human partner's pick. Bots never end a discussion early, and each one decides only from what its own seat could see.

Every line lives in `public/lines.js`. To add your own, put `{n}` (the victim), `{a}` or `{b}` where a name should go.

## How it works
Same setup as Concur: a static site on GitHub Pages (`public/`) plus Firebase Realtime Database with anonymous sign-in. There is no server. The host's browser runs `public/engine.js` and the bots (`public/bots.js`), deals, and publishes what each person may see. `database.rules.json` makes each card readable only by its owner and the host, and ballots and night picks only by the host. When the host plays, the page never shows them anything extra, but the cards are in their browser and someone technical could dig them out. For a serious game, have the host narrate.

The host's tab must stay open. If it reloads or sleeps, the game waits and then picks up where it was. Rooms stop working after 24 hours.

Players can open **How to play** from the front page, the lobby, or the **?** at the top of the screen during a game; it jumps to the step the game is on. Send `<your link>#how-to-play` to people before game night. Its words are in `public/guide.js`.

## Security
- **Getting in:** you need the room code, the 6-digit PIN (shown to the narrator, never in the link) and the narrator's approval. The narrator can remove or ban people at any time. A ban also changes the PIN, since a private window gives a banned person a new sign-in. Someone who leaves mid-game and comes back can watch, but sees no cards.
- **Limits, enforced by the database:** one PIN guess per 5 seconds per person, one join request per second per room, one open room per person, one new room per 30 seconds.
- **Old tables:** after 24 hours nobody can write to a table or read cards from it. **Tidy database** (Actions tab, and every night by itself) deletes tables older than 48 hours, including the names in them. It needs the same key as the buttons below and does nothing without it.
- **Names** can't contain invisible or text-reversing characters.
- **The page** runs only its own scripts (strict content policy), loads no analytics, and refuses to run inside another site's frame.
- **Stop new rooms:** in the Firebase console, Realtime Database > Data, add `config/creationLocked` = `true`. Delete it to allow them again.
- **Emergency stop:** run **Game offline** from the Actions tab (below), or publish `database.offline.rules.json` in the Rules tab.

Each limit is per anonymous sign-in, and a determined script can make many of those. App Check (below) is what blocks scripts, so turn it on. The host's browser holds every card, so pick a host you trust.

## Going live (once)
1. Create a project at https://console.firebase.google.com (the free Spark plan is enough). Use a new project, not Concur's: deploying these rules would replace that game's.
2. Build > Authentication > Sign-in method: enable **Anonymous**. Settings > Authorized domains: add `<your-user>.github.io`.
3. Build > Realtime Database: create one in **locked mode**.
4. Project settings > Your apps > Web: copy the config values, including `databaseURL`, into `public/firebase-config.js`. Opened from localhost, the game always uses the emulator, never this project.
5. Realtime Database > Rules: paste in `database.rules.json` and publish (or run `firebase deploy --only database --project <project-id>`). Repeat this whenever that file changes.
6. In this repository, Settings > Pages > Source: **GitHub Actions**. Every push to `main` then publishes the site.

7. **App Check** (recommended): at https://console.cloud.google.com/security/recaptcha create a **Web** key for `<your-user>.github.io`, with the checkbox challenge off. Register your web app with that key in Firebase > App Check > Apps (**reCAPTCHA Enterprise**, token time to live **1 day**), and put the same key in `recaptchaSiteKey` in `public/firebase-config.js`. There is no secret key to handle. Once the live site works, press Enforce for **Realtime Database**.

## Run it from GitHub
Two buttons in the **Actions** tab (pick one, then Run workflow on `main`):
- **Game offline** locks the database so nobody can read or write, then replaces the site with an "offline" page. Running games stop. Rooms are kept, not deleted. If the database step fails, the site still goes offline but the run shows red: the database is **not** locked, so lock it by hand.
- **Game online** publishes the repository's `database.rules.json` to the database, then puts the game back. Use it after a rules change too, instead of pasting them by hand.

The site follows about a minute later. Until `public/firebase-config.js` is filled in, they switch only the website.

One-time setup: in Google Cloud console > IAM & Admin > Service Accounts, for **this game's** project, create an account with only the **Firebase Realtime Database Admin** role, then Keys > Add key > JSON. In this repository, open Settings > Environments > `firebase` (create it if it's missing). Under Deployment branches choose **Selected branches** and add only `main`, then save the whole file there as the environment secret `FIREBASE_SERVICE_ACCOUNT` and delete the download. Don't save it as a repository secret: code pushed to any branch could then read it. Never commit it or paste it in a chat. Concur's key won't work here, and the buttons refuse it.

Pushing to `main` updates the site but keeps it online or offline, whichever you last chose. It never touches the database.

## Development
Needs Node 22+, Java and the Firebase CLI.

```bash
npm ci
npm test            # rules engine, bots, hundreds of simulated games, safety checks
npm run test:emu    # database rules and full browser games, in the emulators
npm run dev         # http://127.0.0.1:5173 against the emulators
```

After editing `scripts/build-rules.mjs`, run it and deploy the rules again.
