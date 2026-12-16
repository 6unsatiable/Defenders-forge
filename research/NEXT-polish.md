# Overnight plan (user asleep, instructions: no input, best judgment, everything flawless, polished look and feel, resume after usage limits)

Order:
1. Finish workflow wuoyuax61 (known-limits game round) -> verify -> commit/push.
2. POLISH round (Workflow): 
   a. Tool UI design system: consistent spacing/typography/icons/empty states/loading states/toasts/keyboard shortcuts/focus/a11y/responsive on all pages; shared css+js components; per-page visual review with real screenshots (tools/screenshot.js via Edge headless + CDP, Node 22 global WebSocket; scratch server with demo data; NO game art in screenshots); favicon/branding; friendly error pages; first-run flow.
   b. In-game menu polish: consistent layout/themes/animations, readable text sizes, controller/mouse hints; menu pages for all mods consistent; no overlap; test in game at 1760x990 and smaller resolutions.
   c. Docs polish: docs site theme, search, navigation, tutorials (getting started, first mod, first map, multiplayer), troubleshooting; cookbook; screenshot gallery replacing illustrations where real captures exist.
   d. GitHub polish: README final, REPO-SETUP.md (description/topics/social preview instructions, release notes + zip assets in dist), issue templates check, CONTRIBUTING, CODE_OF_CONDUCT, SECURITY.md, CHANGELOG.
   e. Whole-product regression: every suite, smoke test both builds, multiplayer pair test, tool pages, exe smoke; fix everything found.
3. Commit/push after each round (tests green, no personal paths/data/dist). Version bump per round.
