# TASK: a separate "Enemy cards" set in Spell Card Studio

Finish everything; do not leave parts for later. UI text in Vietnamese. Minimal code, no extra features.
NEVER run terminal commands; only view, search and edit files. Repo has uncommitted user work: never revert or reformat existing code, never run git commands that write.

## Goal
The app edits the PLAYER cards. Add a second, fully independent card set, **enemy** cards (26, data in `assets/enemy_cards.json`),
with a muted, gloomy look. Switching sets must never read or write the other set's saved state. With the player set the app
must behave exactly as before.

## Read first
`backend/server.py`, `backend/state_store.py`, `backend/config.py`, `backend/game_sync.py` (names of functions/helpers only as needed),
`assets/enemy_cards.json`, then in `web/js/app.js` + `web/js/renderer.js`: how a card's art, background, frame, desc background,
pattern orbs, name and text are resolved from the bootstrap payload.

## Files you may change
`backend/server.py`, `backend/state_store.py`, `backend/config.py`, new `backend/enemy_cards.py`, `web/index.html`, `web/js/app.js`,
`web/js/renderer.js`, `web/styles.css`. Do NOT touch `data/`, `assets/enemy_cards.json`, `assets/workplace/enemy_art/`
(pictures are being generated there right now; some or all may be missing, handle that with a placeholder).

## Design
1. The set is a cookie `cardset` (`enemy`, anything else = player). A header toggle "Bài người chơi | Bài quái" saves pending
   changes of the current set first, sets the cookie, reloads the page.
2. `state_store.load_state/save_state` take the set. Enemy state lives in `data/studio_state_enemy.json`; when that file does not
   exist, it starts with a COPY of the player's current `paths` and `globalConfig` and empty overrides/edits. Every server code
   path (bootstrap, reload, state, asset, upload, export png) uses the request's set. Enemy PNG export goes to `<export_dir>/enemy`.
3. `backend/enemy_cards.py`:
   - `load_enemy_spells()` returns the 26 cards in the same dict shape the player bootstrap uses (id, name, code, pattern,
     patternLength, rarity "Common" except group "wizard"/"big"/"shared" -> "Legendary" for "big", "Common" otherwise,
     category, effect, cleanEffect = effect, empty 4 slots, matchedArt/matchedArtV3 pointing at `enemy_art/<name>.png` when the file
     exists, matchedBg pointing at the category background). `flavor` = the "enemy" field (who uses the card). `baseGameplay` = {}.
   - `ensure_enemy_assets(workplace_dir)`: idempotent. Creates `assets/workplace_enemy/` holding muted versions of every PNG in
     `card_frame_v2/` and of the three `Description BG *.png`, same relative paths and SAME pixel size: saturation about 0.25,
     brightness about 0.55, slight cold blue-violet tint, alpha unchanged. Also creates three backgrounds
     `assets/workplace_enemy/enemy_bg/{offensive,defensive,utility}.png` (1160x1378, procedural: dark dried-blood / murky teal /
     bruised grey-violet, soft noise and strong vignette). NEVER resize any existing image.
   - In enemy set, `/api/asset/workplace/<rel>` serves `assets/workplace_enemy/<rel>` if it exists, else the normal workplace file.
     Because the same URL differs per set, send `Cache-Control: no-store` for those images (both sets) so the browser never shows
     the other set's frame.
   - `sync_enemy_to_game(game_dir)`: writes ONLY under `<game_dir>/assets/Puppet/Card/Enemy/Studio/` plus
     `<game_dir>/data/enemy_cards_studio.json`:
     `arts/<id>.png` = byte copy of `enemy_art/<name>.png` (no resize, no re-encode), skip missing;
     `bg/{offensive,defensive,utility}.png` = copy of the backgrounds;
     `frames/*.png` and `desc_bg/*.png` = muted versions (same transform, same size) of the files in
     `<game_dir>/assets/Puppet/Card/Studio/frames/` and `.../desc_bg/` (same file names);
     the JSON = `{"version":1,"cards":{"<id>":{"name":..., "category":"offensive|defensive|utility", "art": true|false}}}`.
     Returns a dict like the player sync does so the existing toast works (`ok`, counts, message).
     `/api/sync-to-game` calls it in the enemy set and must NOT run the player sync then.
4. UI in enemy set: body class `enemy-set`; a darker, desaturated accent so it is obvious which set is open; hide controls that only
   make sense for player cards (upgrade level Lv0/+/++, art set select, rarity filter, gameplay matrix tab, Excel export).
   The card list, single view, grid view, layout inspector, save, PNG export and "Đồng bộ Game" must work.
   `spellcheck="false"` on any new input.

## IMPORTANT: no shell commands
You have NO permission to run any terminal command (the run aborts if you try). Use only your file view / search / edit tools. The caller runs all checks afterwards.

## Report
List files changed, what each change does, and anything you could not finish.
