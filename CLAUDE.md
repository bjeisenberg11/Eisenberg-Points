# CLAUDE.md

## Start here every session
1. Read `docs/handoff.md` (where things stand right now) and skim `docs/roadmap.md` (what's next, what's been ruled out).
2. Do the work.
3. Before you finish: bump `VERSION`, rewrite `docs/handoff.md`, update `docs/roadmap.md` if anything was decided, push to `main`, and tell the owner the new version number. The `release` skill (`.claude/skills/release/SKILL.md`) has the exact steps.

The owner works only from his phone. Anything you ask him to do himself must be doable in a phone browser or the GitHub app — no terminal, no laptop.

## What this is
**Eisenberg Points** is a family points-and-rewards app. Mom and Dad give or take away points from the two kids (Emmie and Dawson) for behaviors, and the kids spend points on rewards. Parents use it on their phones; the kids use it on their iPads.

Its main selling point is simplicity. Don't add features, settings or screens that weren't asked for.

### Rules the owner chose (don't change without asking)
- A kid **requests** a reward; a parent **approves** it before points come off.
- A shared **parent PIN** locks parent mode so kids can't give themselves points.
- Each kid sees **only their own** points, never their sibling's.
- **Games** (arcade, `games.js`) are played on earned game time. Game time is only earned for activities about being nice to their sibling.
- **Monthly game prize:** 10 points to the kid with the highest total score across all games for the month, parent-approved; a tie splits 5/5.
- Bottom-tab-bar layout. This app is the design model the owner's other apps follow.

## Files
| File | Purpose |
|---|---|
| `index.html` | The app: all HTML, CSS and JS inline. This is what GitHub Pages serves. |
| `games.js` | The arcade (eight original canvas games, including Fudge Flight and Fudge Dash), loaded on demand. Exposes `window.EPGames.open(opts)`. |
| `battle.js` | Two-player Fudge Fleet (battleship-style) over sync, loaded on demand. Shared verbatim with Brownie Points. |
| `pong.js` | Fudge Pong: two players on their own devices over sync, loaded on demand. Shared verbatim between both apps. |
| `icon.png` | Home-screen icon (Fudge on white with a blue "Eisenberg" band, to tell it apart from Brownie Points). |
| `fudge-token.webp` | Small Fudge cut from the mascot art, used to count points in picture mode. |
| `mascot.webp` | Fudge, the brownie mascot shown above each kid's points. Same artwork as Brownie Points. |
| `*.png` (the rest) | Screenshots from past design reviews. Not referenced by the app. |
| `docs/` | `handoff.md`, `roadmap.md`. |

No build step, framework or package.json. Keep it that way unless asked.

## Code map (`index.html`)
- `FIREBASE_CONFIG`, then `VERSION`, `KIDS`, `PARENTS`, `DEFAULTS` (starter behaviors and rewards) near the top of the script.
- Storage has two backends with the same interface: `firebaseStore(cfg)` (Firestore) and `localStore()` (this device only, used when `FIREBASE_CONFIG` is null).
- `checkUpdate()` fetches the page with a cache-buster, reads `const VERSION = '…'` out of it and reloads if it differs. **Keep that exact line format** or the update check breaks.

## Firebase
- Project `eisenberg-points`, Firebase JS SDK v10.12.0 loaded as ES modules from `gstatic.com`.
- Data: `family/main` (settings, balances, etc.), `family/main/log_<kid>` (point history), `family/main/games_<kid>` (game results).
- Balances change with `increment()`; writes are batched in `apply()`. Don't replace balance writes with whole-value sets, or two parents' phones will overwrite each other.
- No Firebase Auth. Firestore rules live in the Firebase console, not this repo.
- Testing locally against the live project changes the family's real data. Set `FIREBASE_CONFIG = null` to experiment, and change it back before committing.

## Hosting and releases
- GitHub Pages from `main` of `bjeisenberg11/Eisenberg-Points`. Publishes about a minute after a push.
- **Bump `VERSION` (`'1.54'` → `'1.55'`) on every app change.** It's shown in the app and drives Check for update.
- Push straight to `main`; no branches or PRs unless the owner asks.
