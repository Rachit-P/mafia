# Mafia

The parlor game, with the house rules from the Founders Fund show, played in any web browser. One person narrates and 5 to 16 others play, each on their own phone or laptop. Talk over a video call or around a table; the game handles the cards, nights, ballots, trials and clocks.

## Rules
- **Cards:** Jacks are mafia (1 to 4, by table size; 3 at a table of 12), the Ace is the angel, the King is the sheriff, everyone else is a townsperson. Lying is encouraged.
- **Night:** the mafia agree on a kill, the angel saves someone (themself included, but nobody twice in a row), the sheriff learns one person's exact role. A dead angel or sheriff is still called, so silence gives nothing away.
- **Day:** argue, then everyone secretly writes two names. The two most-named get 15 seconds each. Everyone else votes in public. The loser dies and their card is *not* announced.
- **End:** the town wins when all the mafia are dead; the mafia win when they equal or outnumber the rest.

Where the show is silent, this game picks: ballot ties are drawn by lot, a tied vote is retaken once and then nobody dies, and mafia who can't agree in 30 seconds kill their most-picked target.

## How it works
Same setup as Concur: a static site on GitHub Pages (`public/`) plus Firebase Realtime Database with anonymous sign-in. There is no server. The narrator's browser runs `public/engine.js`, deals, and publishes what each person may see. `database.rules.json` makes each card readable only by its owner and the narrator, and ballots and night picks only by the narrator. The narrator sees everything, which is why they don't play.

The narrator's tab must stay open. If it reloads or sleeps, the game waits and then picks up where it was. Rooms stop working after 24 hours.

## Security
- **Getting in:** you need the room code, the 4-digit PIN (shown to the narrator, never in the link) and the narrator's approval. The narrator can remove or ban people.
- **Limits, enforced by the database:** one PIN guess per 5 seconds per person, one join request per second per room, one open room per person, one new room per 30 seconds.
- **Names** can't contain invisible or text-reversing characters.
- **The page** runs only its own scripts (strict content policy), loads no analytics, and refuses to run inside another site's frame.
- **Stop new rooms:** in the Firebase console, Realtime Database > Data, add `config/creationLocked` = `true`. Delete it to allow them again.
- **Emergency stop:** in the Rules tab, publish `{"rules": {".read": false, ".write": false}}`. Publish `database.rules.json` again to reopen.

Each limit is per anonymous sign-in, and a determined script can make many of those. App Check (below) is what blocks scripts, so turn it on. The narrator sees every card, so pick someone you trust.

## Going live (once)
1. Create a project at https://console.firebase.google.com (the free Spark plan is enough). Use a new project, not Concur's: deploying these rules would replace that game's.
2. Build > Authentication > Sign-in method: enable **Anonymous**. Settings > Authorized domains: add `<your-user>.github.io`.
3. Build > Realtime Database: create one in **locked mode**.
4. Project settings > Your apps > Web: copy the config values, including `databaseURL`, into `public/firebase-config.js`.
5. Realtime Database > Rules: paste in `database.rules.json` and publish (or run `firebase deploy --only database --project <project-id>`). Repeat this whenever that file changes.
6. In this repository, Settings > Pages > Source: **GitHub Actions**. Every push to `main` then publishes the site.

7. **App Check** (recommended): create a reCAPTCHA v3 key at https://www.google.com/recaptcha/admin for `<your-user>.github.io`. Put its *secret* key only in Firebase > App Check > your web app, and its *site* key in `recaptchaSiteKey` in `public/firebase-config.js`. Once the live site works, press Enforce for Realtime Database and Authentication.

## Development
Needs Node 22+, Java and the Firebase CLI.

```bash
npm ci
npm test            # rules engine, 300 simulated games, safety checks
npm run test:emu    # database rules and a full 6-browser game, in the emulators
npm run dev         # http://127.0.0.1:5173 against the emulators
```

After editing `scripts/build-rules.mjs`, run it and deploy the rules again.
