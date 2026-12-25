# Handoff

_Rewrite this file at the end of every session. Keep it to what the next session needs: current state, anything half-done, known problems. Old detail belongs in git history, not here._

**Last updated:** 2026-12-22
**Live version:** 1.68

## Current state
- v1.68: Arcade on iPads in landscape: Fudge Flight and Fudge Dash get a wider world when the screen is sideways (`W` is now set per round in `fresh()` from the stage shape, 240–560 wide; `WIDE` set) and the empty control columns are dropped for tap-only games (`#ep-game.tap`). The other six keep their portrait boards (maze, brick wall, block well and so on are designed that way), sized to the full height with the controls at the sides. Turning the iPad mid-round keeps the current shape until the next round. bgCache now also rebuilds when W changes.
- v1.67: battle.js updated to match Brownie Points 1.25 (adds games with other families). Eisenberg Points doesn't pass `friends`, so that option doesn't show here; Fudge Fleet works as before.
- v1.66: Sound still missing on the owner's devices after 1.17 (worked before 1.15). Suspect: Fudge Fleet (1.15) added a second AudioContext plus a silent speechSynthesis 'unlock', which can leave iOS Web Audio stuck. Now games.js and battle.js share one context via `sharedAudio()` (window.__epAC); if it won't resume within 500 ms of a tap it's marked stuck and the next tap replaces it. Silent speech unlock removed; your own Fudge Fleet shot is announced inside the tap (`announce`, `heardShot`) and the engine is resumed after each spoken line. Not verifiable here (no iOS); waiting on the owner's report.
- v1.65: Every arcade game now has music: six new original 8-bar loops (`loop8()`, SONGS.flap/snake/bricks/blasters/hopper/chase; Cheese Chase still switches to the Hanukkah tune when that look is on); drums take a per-song volume. Sound unlock: iOS only lets Web Audio start from pointerup/touchend/click, not pointerdown, so `auInit` now also runs on those (likely cause of the owner's missing sound). Fudge Flight smoother: interpolated drawing (pipes and Fudge between physics steps) and no live shadowBlur on pipes. If sound is still missing, check the speaker button in a game's top bar (the mute setting `ep_mute` is shared by the arcade and Fudge Fleet).
- v1.64: Fudge Dash smoother and fairer. Smoother: drawing is interpolated between 60 Hz physics steps (loop now calls `g.draw(c, alpha)`; other games ignore it), and live canvas glow (shadowBlur) was replaced with pre-drawn spike sprites and cheap translucent strokes. Fairer: floatier jump (G .55, JV 7.2, pad 9.6), rings easier to catch, stairs steps wider, the pad pattern and two others reworked, at least 3 tiles between patterns. Checked with a script that tries every pattern pair at each speed and requires a 6-frame (100 ms) timing window for every jump: all pass (before, 6 patterns failed it and one was impossible). Test hook `g._sim.build(seq, speed)`.
- v1.63: new game **Fudge Dash** (id 'dash', par 300; Geometry Dash-style runner with an original electro track) and Fudge Fleet manual ship placement, sounds and spoken callouts. Same games.js/battle.js as Brownie Points 1.15 (games.js differs only in line 1).
- v1.62: Fudge Fleet ships redrawn as white boats carrying brownies (owner said the faced brownie squares looked like poop). Winning kid now gets 1 point (BS_PTS 1). Same battle.js as Brownie Points 1.14.
- v1.61: Battleship renamed **Fudge Fleet** (owner asked). Brownie ships in Fudge's style (rows of square brownies, Fudge face on the front; Mega Brownie 4, Fudge Cruiser 3, Choco Sub 3, Little Bite 2). Landscape: boards side by side, fits a phone without scrolling. Same battle.js as Brownie Points 1.13. Ids unchanged (`battleship`, `battles/`).
- v1.60: two-player Battleship on separate devices (`battle.js`, same file as Brownie Points). Data in `family/main/battles/<id>`. Kids need game time and it counts down while playing; winning kid gets 3 points. Parents play from Settings › Games › Play Battleship; invites show as a banner on the other device. Can be switched off in Games kids can play. Fudge Flight par raised to 300.
- v1.59: new game Fudge Flight (id 'flap', tap to flap, par 150; games.js pad type 'tap'). Settings › Games › Games kids can play lets parents switch games off (`main.gamesOff`, `kidGames()`): hidden from the kids and left out of the monthly game score; parents can still test all. Same change as Brownie Points 1.11.
- v1.58: app icon is Fudge with a blue "Eisenberg" band at the bottom, so it is easy to tell apart from Brownie Points (plain Fudge on white).
- v1.57: white app icon (owner disliked the pink one).
- v1.56: Brownie Points look (owner's choice: look and colors only; name stays Eisenberg Points, points stay "points", no tours). Kid screens: near-white pink background, chocolate text, strawberry pink (#E8577F) as the main colour, and Fudge the brownie mascot (`mascot.webp`, the owner's own artwork, shared with bjeisenberg11/Brownie-Points) above each kid's points with the name in the kid's colour. Parent screens: plain neutral. Dark mode: neutral near-black. New icon.png (Fudge on pink).
- Latest change (v1.55): Stats pages were too long to scroll, so they're split into sections with an underlined section switch under the kid switch. Per kid: Points / Activities / Game time. Both kids: Points / Games / By month / Game log. Ranges (week / month / all time) still apply where relevant.
- v1.54 added the side-by-side points table in Stats › Both kids.
- Bottom-tab-bar redesign is live and is the model for the owner's other apps.
- Six games now (Snake, Brick Breaker, Space Blasters, Road Hopper, Cheese Chase, Block Drop), not four.
- Cheese Chase has a seasonal Hanukkah look and its own original music, on automatically from a week before Hanukkah through the last day (dates in `SEASONS`, through 2030).
- Dad's monthly scores to beat start December 2026 (`DAD_START`); kids get 2 points the first time they beat each one per month.

## In progress
- Nothing half-done.

## Known issues / watch-outs
- About 45 screenshot PNGs sit in the repo root from past design reviews. The app doesn't use them. Ask the owner before deleting.
- `CLAUDE.md` says the arcade has four games; it has six.
