# Next round: fix the known limits (queued after the QA workflow wu954te6a finishes)

User decisions: RustDesk password task dropped. Fix known limits where possible.

Targets (game worker chain, then review/package, then commit+push):
1. Frostdale (no GameInfo): retry with the net-driver finding and ClientTravel; try creating the game class from Lua or patching a COPY of the map package with our package writer (server/mapgen) so it gets a game type; document if impossible.
2. Pet damage attribution in the damage meter: find the real pet/familiar actor classes, spawn one, verify attribution.
3. Bridge only serviced while the game window is foreground: investigate (D3DERR_DEVICELOST loop, bPauseOnLossOfFocus-style config or a hook) so the game ticks in the background (also helps multiplayer hosts).
4. Map generator: new art and lighting (copy StaticMesh/Material/Texture exports from donor maps with a reference rewriter, lightmaps or better dynamic lighting, bigger kit), a visual Level editor page in the tool, runtime level scripts.
5. CrystalArea1 boss completion (BossDied/FinishArea1) and scripted levels end-to-end.
6. Remaining NOT-verified items in PROJECT_STATUS.md that can be tested now that two windows run (three-player is not possible: only 32+64 bit pair), hero import with more heroes / worn weapon and armour, real mouse wheel, 64-bit menu walks.
7. Linux exe: cannot be run here (no Linux/WSL): check whether WSL or a container can be used; otherwise document.

8. Custom assets (workflow wjjj7l2w9 builds the offline writers): game worker to run research/assets/04-ingame-test-plan.md after it finishes: load a custom mesh/texture in a generated map and as an item, then wire up custom items/props.

SPEED PLAN (user asked to speed things up): run item 3 (background ticking) FIRST, alone. If it works, run 32-bit and 64-bit game workers IN PARALLEL afterwards (separate saves/bridge/ForgeMods per build; back up both). Run full tests/all.js once per round (affected suites in between). Use cheaper models for mechanical steps (packaging, docs, repetitive checks).
