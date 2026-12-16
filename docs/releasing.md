# Releasing Defender's Forge

How a version gets from the `main` branch to a GitHub Release with downloads. Nearly everything is automated by `.github/workflows/release.yml`; you only prepare the version and push a tag.

## What the automation does

Pushing a tag `v<version>` starts the **Release** workflow:

1. **check** - the tag must equal `v` + the `VERSION` file, release notes must exist, and the tests that need no game files run (docs, pack, workshop, devtools, dashboard, links, workflow files).
2. **build-windows** - on a Windows runner: `node build-exe/build.js --ci --only win`. The program is the runner's official `node.exe` with the tool injected. The runner starts it with `--help` as a smoke test.
3. **build-linux** - on Ubuntu: `node build-exe/build.js --ci --only linux`. The build downloads the official `node-<same version>-linux-x64.tar.gz` from nodejs.org, compares its SHA-256 with nodejs.org's `SHASUMS256.txt` (a mismatch stops the build) and injects the tool. `postject` is installed from npm with `--ignore-scripts` into a temp folder.
4. **package** - `node scripts/make-release.js --verify --require-exe`: source zip, Windows zip, Linux zip, starter `.forgemod`, `SHA256SUMS` and `RELEASE-NOTES.md` (from `RELEASE-NOTES-<version>.md`, otherwise the `## <version>` section of `CHANGELOG.md`, plus a download table). Every zip is read back and checked, then `sha256sum -c SHA256SUMS` runs.
5. **publish** - `gh release create` with the `GITHUB_TOKEN` (the only job with `contents: write`). It refuses to touch a release that already exists. A version with a hyphen (`0.8.0-rc1`) becomes a pre-release.

The built Linux program has only been started with `--help` on a runner; it has never been used on a real desktop (see PROJECT_STATUS.md).

## Release checklist

1. Update `VERSION` (for example `0.7.2`).
2. Add `RELEASE-NOTES-0.7.2.md` (put `<!-- downloads -->` where the download table should go; without it the table is appended), or add a `## 0.7.2` section to `CHANGELOG.md`. Old `RELEASE-NOTES-*.md` files may stay.
3. Run the whole test suite on your PC: `node tests/all.js D:\ddwork-all` (needs the game). Rebuild the generated files you ship (docs, `packages/`, prebuilt loader) as usual.
4. Optional dry run of the packaging without the game or the tag:
   ```
   node build-exe/build.js --ci --dry-run
   node scripts/make-release.js --out <temp dir> --verify
   ```
5. Commit, push to `main`, wait for **CI** to be green on both Windows and Ubuntu.
6. Tag and push the tag:
   ```
   git tag -a v0.7.2 -m "Defender's Forge 0.7.2"
   git push origin v0.7.2
   ```
7. Watch **Actions > Release**. When it is done, open the release page, read the notes, and check one download:
   - Linux / Git Bash: `sha256sum -c SHA256SUMS --ignore-missing`
   - PowerShell: `Get-FileHash .\<file> -Algorithm SHA256`
8. The **Pages** workflow republishes the docs and package index when `docs/`, `packages/` or `VERSION` change on `main`.

## Trying the workflow without publishing

**Actions > Release > Run workflow** with "publish" off builds everything and keeps the files as the `release-files` artifact for 30 days; no release or tag is created. To publish by hand from the Actions page, tick "publish" and give the tag (it must still equal `v<VERSION>`; the release is created at the commit the run started on).

## If something fails

- *Tag does not match VERSION*: delete the tag (`git push origin :refs/tags/v0.7.2`, `git tag -d v0.7.2`), fix `VERSION`, tag again.
- *Release already exists*: the workflow never overwrites. Delete the release on GitHub (and its tag if you want to move it), then push the tag again, or bump the version.
- *Verification of the source zip fails* ("forbidden file"): `scripts/make-release.js` blocks game package files (`.upk` and similar) and secrets in the source zip. If the file is ours (for example the logo texture package in `assets/logo/`), add an explicit exception in that script rather than loosening the pattern.
- *Download or checksum failure in build-linux*: a network problem retries by re-running the job; a checksum mismatch is never ignored, do not work around it.
- *A build job needs a different Node*: the Linux program uses the same Node version as the runner (`actions/setup-node` with `node-version: 22`). To pin one exactly, pass `--node-version v22.x.y` to `build-exe/build.js` in the workflow.

## Build options (`build-exe/build.js`)

| Option | Meaning |
|---|---|
| (none) | local build: uses `%USERPROFILE%\tools` (Linux node + postject, see PROJECT_STATUS.md) or `LINUX_NODE` / `POSTJECT` / `DD_TOOLS` |
| `--ci` | download the Linux node (sha256 checked) and install postject unless you give your own |
| `--only win` / `--only linux` | build one program (the Windows program must be built on Windows) |
| `--dry-run` | print the plan, build nothing, download nothing |
| `--out DIR`, `--work DIR`, `--cache DIR` | output (default `dist/`), scratch (default `build-exe/work/`), tool cache (default temp dir) |
| `--linux-node FILE`, `--postject FILE` | use your own tools |
| `--node-version vX.Y.Z` | which Linux node to download (default: the running node) |

## Security notes

- Only official `actions/*` actions are used, pinned to a major tag; `scripts/check-workflows.js` (run by CI) fails on anything else, on `pull_request_target`, on untrusted `github.event` text inside scripts and on missing timeouts or permissions.
- Workflows default to `contents: read`; only the publish job writes (`contents: write`) and only the Pages deploy gets `pages: write` and `id-token: write`.
- Nothing is signed. The checksums protect against a damaged download, not against someone who can replace both the file and `SHA256SUMS`. Windows may show a SmartScreen warning for the unsigned program.
- The workflow files could not be run on a real runner when they were written; the first tag push is the real test (use the manual run first).

## Pages

One-time: **Settings > Pages > Build and deployment > Source = GitHub Actions**. The **Pages** workflow builds `docs/build-docs.js --check` (fails on a broken link) into `/site/` and `scripts/build-index.js` into `/site-index/`, and `/` redirects to the docs.
