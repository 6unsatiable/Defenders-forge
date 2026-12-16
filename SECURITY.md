# Security policy

Defender's Forge is a local tool: a Node.js server that edits your own game files, plus a loader DLL that runs Lua mods inside your own game. This page says what it exposes, which versions get fixes, and how to report a problem privately.

## Reporting a vulnerability

**Please do not open a public issue for a security problem.**

1. Go to the repository's **Security** tab and choose **Report a vulnerability** (a private GitHub security advisory):
   <https://github.com/6unsatiable/Defenders-forge/security/advisories/new>
2. Describe what you found, the version (the contents of the `VERSION` file), your steps, and what an attacker could do.
3. Do not attach game files, saves or anything you are not allowed to share.

What to expect: an acknowledgement within about a week and a fix or a clear answer as soon as it can be verified. This is a volunteer project, so these are goals, not guarantees. You will be credited in the changelog if you want to be.

If the private reporting form is unavailable, open a public issue that says only "I have a security report, please enable a private channel" and **no details**.

## Supported versions

| Version | Security fixes |
|---|---|
| Latest release (see `VERSION`) | yes |
| Older releases | no: please update |

## What the tool exposes

- **The editor server listens on `127.0.0.1` only** (default port 8777, set with the `PORT` environment variable). It does not accept connections from other computers. Requests whose `Host` header is not `localhost` or `127.0.0.1` are refused (this blocks DNS rebinding), and writes (POST) must be JSON from the tool's own origin (this blocks other web pages from driving it).
- **It writes only inside the game folder and the tool's own `data` folder**, goes through a backup first, validates file names, and **refuses writes while the game is running**.
- **It makes no network requests on its own.** Online features are opt-in and tell you what they send: the Workshop package fetch (https address required) and the Easy connect tunnel on the Play page.
- **The test bridge** (live numbers from the game to the Dashboard) is opt-in, local, and offers a fixed whitelist of controls.
- **The loader** (`dinput8.dll`) runs Lua mods in a sandbox: no files of their own (only settings, saved data and a few narrow `forge.fs` areas), no programs, no loading other code, a time budget per hook, and a safe mode that loads no mods after a killed start. **A mod is code: only install mods you trust.**
- **Packages** (`.forgemod`) are checked for size, paths and names on import. Treat a package from a stranger like any download.
- No telemetry, no accounts, no credentials are stored.

## What is out of scope

- Issues that need an attacker who already runs code on your PC or controls your game folder.
- Cheating or desync in online play with modded files (documented in the README).
- Requests to bypass the game's copy protection or launcher: this project never does that and will not accept it.

## Handling secrets

Never paste tokens, keys, saves or personal paths into issues, pull requests or bug-report bundles. The Dev tools bug-report bundle is built to leave personal paths out; please still read it before you share it.

## Threat model, tests and supply chain

The full threat model (what each defence is, where it is tested, what is out of scope, and notes on the unsigned `dinput8.dll` loader and on checking downloads) is in [docs/security.md](docs/security.md).

Security tests that run without the game: `node tests/security-tests.js <work dir outside the game>` (Host / Origin / content-type checks on every route, file-name and package attacks, the "game is running" refusals, shell-injection markers) and `node tests/fuzz-tests.js <work dir outside the game> --quick` (hostile bodies and query strings on every route). `node scripts/audit-routes.js --runtime <work dir>` prints every HTTP route with its class (read, write, dangerous). When you report a problem, a failing case for one of these files is the most useful thing you can attach.
