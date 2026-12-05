---
name: release
description: Ship a change to Eisenberg Points — bump VERSION, update the handoff and roadmap, push to main and report the new version. Use at the end of every session that changed the app.
---

# Release

1. **Bump the version.** In `index.html`, change `const VERSION = '1.NN';` to the next number (1.54 → 1.55). Keep the line's exact format; `checkUpdate()` reads it with a regex. Skip this step only if the session changed docs alone.
2. **Sanity check.** Make sure `FIREBASE_CONFIG` is the real config, not `null`, and that the page has no syntax errors (e.g. `node -e` on the extracted script, or open it in a headless browser).
3. **Rewrite `docs/handoff.md`.** Update "Last updated", "Live version", what changed, anything half-done, known issues. Replace stale lines; don't append a log.
4. **Update `docs/roadmap.md`** if the owner decided anything: move done items out, add new decisions to "Decided against".
5. **Commit and push to `main`** with a message starting `v1.NN: <what changed>`.
6. **Tell the owner** the new version number and that GitHub Pages publishes in about a minute; he can tap Check for update in the app to load it.
