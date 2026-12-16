# Community guide

How to take part: where to ask, how to share mods, packages, builds and maps in a way that is safe for the people who use them, and how we treat each other. Defender's Forge is an unofficial fan project, not affiliated with or endorsed by Trendy Entertainment, and it is made by volunteers.

## Where to go

| I want to | Go to |
|---|---|
| Ask how something works, or get unstuck | GitHub **Discussions**, category *Q&A* (first look at [Troubleshooting](troubleshooting.md) and the [FAQ](faq.md)) |
| Show what I made: a mod, a build, a map, a video | Discussions, category *Show and tell* |
| Suggest an idea and talk it over | Discussions, category *Ideas*; a concrete request goes in the *Feature request* issue form |
| Report a bug | the *Bug report* issue form, with the end of `forge.log` or a `crash-*.txt` (the **Dev tools** page bundles them without saves) |
| Offer a mod for the cookbook or the starter package | the *Mod submission* issue form |
| Report a security problem | privately, see `SECURITY.md`; never in a public issue |
| Help with the code or the docs | the [contributing guide](contributing-guide.md) |

Discussions must be switched on in the repository settings; until they are, use the *Question* issue form. Everything here follows the Code of Conduct (`CODE_OF_CONDUCT.md` in the tool folder).

## Sharing a mod

1. **Make it shareable.** One `.lua` file with a comment header: what it does, its commands and settings, your name, the game builds you tested (32-bit, 64-bit), and whether it works in multiplayer. Declare its options with `forge.settings.declare` so they show in the Settings page and the in-game menu. Keep the 32-bit and 64-bit copies identical.
2. **Test it clean.** Install it on a copy of the game, or with every other mod switched off, and read `forge.log`: `Mod <name> loaded` and no errors. Run the **Workshop** page's compatibility check on it.
3. **Package it** if it needs more than one file or has dependencies: **Mods** page, **Export package...**. Give it a stable `id` (lower-case letters, digits, `-`, `_`), a version like `1.2`, an author and a description. List other packages in `depends` and known clashes in `conflicts`. A package may hold up to 200 mods, 200 KB per file, 2 MB unpacked, 3 MB in all.
4. **Say what is in it.** Put a short note beside the download: what it changes, what it needs, how to remove it. A mod that gives items or edits heroes should say so.
5. **License it.** MIT is simplest and what the project uses. Whatever you choose, it must let others use and share the mod, and it must not contain game files.
6. **Post it.** Either in *Show and tell* with the file attached or linked, or as a *Mod submission* if you would like it considered for the cookbook or the starter package. Packages you host yourself (a repository release, your own site) are fine; the Workshop can read a package index you publish, and nothing is fetched unless a user switches that on.

**What a mod must not do** (a maintainer will decline it, and users should be wary of any that does): hide what it does with obfuscated code; carry game assets; try to reach files outside the sandbox; or touch the game's copy protection, launcher or anti-cheat. See the mod rules in `CONTRIBUTING.md`.

**Installing someone else's mod.** Mods are plain text: open the file and read it before you install it. The Workshop's install review lists the hooks and commands a package adds, overlaps with mods you already have and anything risky. Try it with a backup of your saves, and switch it off under `[Mods]` in `forge.ini` (or use safe mode) if the game acts strangely.

## Sharing a package set

A *pack* is a package that bundles several mods that work together (the starter package is one). Good packs:

- state their version and the loader format they need (`loader` in `mod.json`);
- list exactly which mods they contain (`mods`) and change nothing else;
- avoid overlapping hooks with common mods, or say which ones;
- have a short description of what a player will see.

## Sharing hero builds

On the **Builds** page you can export a hero build as a `DDF1:` share code (text you can paste anywhere) or a file, and the library keeps your own. Importing shows a dry run first and goes to a new hero or replaces one, always after a backup. A share code holds a hero's class, levels and gear stats; it holds no save file. Close the game before you import, and look at what the dry run says.

## Sharing maps

Maps are made in the **Level editor** (and by the offline generator). A built map package starts from one of the game's own maps, so **it contains game content**. Do not post or upload a built `.upk`.

Share the **level description** instead: the JSON of your level (**JSON** tab, *Copy* or *Download*; the file is `data\leveledit\levels\<name>.json`). Anyone with the game can open it in their own Level editor (**Import file...**), check it, build the map on their own install and install it. Say which sample or skeleton map it needs, the number of waves and the difficulty you tested, and which game build you tried it on. Remember that a new map must be in `CookedPCConsole` before the game starts.

The same goes for your own art: share the source files you made (OBJ meshes, PNG textures, the JSON), not a package that may include parts of the game. See [Custom assets and art](custom-assets.md).

## Sharing tips, guides and videos

Anything you make is welcome: walk-throughs, build guides, speed runs of the roguelike mode, videos of the mods. Please mark whether you used a 32-bit or a 64-bit game and which mods were on. If you write a guide that belongs in the documentation, send it as a pull request.

## Playing together

- **Agree on the mods.** The **Play** page compares a hash of the enabled mods; both sides need the same set (the host's package is the easiest way). Mods change your local game, and playing online with modded files can desync or get you removed by other players, so only play with people who agreed to it.
- **Host:** UDP port 7777; see [Host a game with a friend](tutorial-host-with-friend.md).
- **Lobbies:** an optional list you host yourself (`tools/lobby-server.js`); the project does not run one. Do not post a friend's address anywhere public.
- Keep your hero save safe: back it up before a session with mods you have not used before.

## Asking a good question

A good question gets a quick answer. Say:

- the tool version (the `VERSION` file) and the game build (32 or 64-bit);
- what you did, what you expected and what happened;
- the end of `ForgeMods\forge.log`, or the `crash-*.txt`, or the **Dev tools** bundle (it leaves your saves out);
- which mods are on and what you already tried from [Troubleshooting](troubleshooting.md).

Please leave out saves, your Steam id and personal paths.

## Code of conduct

Everyone taking part follows the Contributor Covenant in `CODE_OF_CONDUCT.md` (in the tool folder, and on the repository's front page). In short: be kind, be patient with newcomers, disagree about ideas and not about people, and do not harass anyone. This is a hobby project and everyone's time is a gift. Report a problem with someone's behaviour to the maintainers as described in the Code of Conduct.

Two project-specific rules: no requests for help with cracking, unlocking or bypassing protection, and no sharing of game files. Such posts are removed.

## For maintainers: discussion templates

The forms in `.github/DISCUSSION_TEMPLATE/` match the category slugs `q-a`, `show-and-tell` and `ideas`. They only take effect when Discussions are on and the categories have those names (see `REPO-SETUP.md`). `.github/ISSUE_TEMPLATE/config.yml` links the Discussions, the security advisory form and the documentation from the "new issue" chooser.
