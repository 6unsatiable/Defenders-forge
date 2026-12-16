# Next round: fix the known limits (queued after the QA workflow wu954te6a finishes)

User decisions: RustDesk password task dropped. Fix known limits where possible.

Targets (game worker chain, then review/package, then commit+push):
1. DONE 2026-12-15 (32-bit, `research/limits/frostdale.md` section 7: patched copy works, remaining blocker a modal "official map" message box; 2026-12-16 section 8: the box is dismissed with a real click, 64-bit too, no boss in the level): was: Frostdale (no GameInfo): retry with the net-driver finding and ClientTravel; try creating the game class from Lua or patching a COPY of the map package with our package writer (server/mapgen) so it gets a game type; document if impossible.
2. DONE 2026-12-15 (64-bit only, `research/limits/pets.md` section 10): was: Pet damage attribution in the damage meter: find the real pet/familiar actor classes, spawn one, verify attribution.
3. DONE (2026-12-15, see background-tick.md section 8; `Background=1`): was: bridge only serviced while the game window is foreground: investigate (D3DERR_DEVICELOST loop, bPauseOnLossOfFocus-style config or a hook) so the game ticks in the background (also helps multiplayer hosts).
4. PARTLY DONE (offline asset writers and level editor exist, 64-bit in-game results in `research/assets/05-ingame-results.md`; no real editor, no translucency, no skeletal mesh / sound): was: Map generator: new art and lighting (copy StaticMesh/Material/Texture exports from donor maps with a reference rewriter, lightmaps or better dynamic lighting, bigger kit), a visual Level editor page in the tool, runtime level scripts.
5. DONE 2026-12-15 (32-bit, `maps.lua` `scripted_victory`): was: CrystalArea1 boss completion (BossDied/FinishArea1) and scripted levels end-to-end. Runtime level scripts (`levels.lua`) exist; reading `ForgeMods\levels` needs the loader area `research/limits/proposed/levels-fs.patch.md`.
6. PARTLY DONE (loopback multiplayer, hero import, see PROJECT_STATUS.md): Remaining NOT-verified items in PROJECT_STATUS.md that can be tested now that two windows run (three-player is not possible: only 32+64 bit pair), hero import with more heroes / worn weapon and armour, real mouse wheel, 64-bit menu walks.
7. Linux exe: cannot be run here (no Linux/WSL): check whether WSL or a container can be used; otherwise document.

8. DONE for static meshes and textures in 64-bit (05-ingame-results.md): Custom assets (workflow wjjj7l2w9 builds the offline writers): game worker to run research/assets/04-ingame-test-plan.md after it finishes: load a custom mesh/texture in a generated map and as an item, then wire up custom items/props.

SPEED PLAN (user asked to speed things up): run item 3 (background ticking) FIRST, alone. If it works, run 32-bit and 64-bit game workers IN PARALLEL afterwards (separate saves/bridge/ForgeMods per build; back up both). Run full tests/all.js once per round (affected suites in between). Use cheaper models for mechanical steps (packaging, docs, repetitive checks).
