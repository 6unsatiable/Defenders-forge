# Repository setup (maintainers)

One-time settings that make the GitHub front page look right, and the steps for each release. Nothing here is needed to use the tool. Repository: <https://github.com/6unsatiable/Defenders-forge>

## 1. About box (Settings > General, or the gear next to "About")

**Description** (paste exactly, 160 characters or fewer):

```
Mod tool, Lua loader and 61 mods for Dungeon Defenders. Edit items and heroes, script the game, play co-op. Unofficial fan project, MIT.
```

**Website:** leave empty until GitHub Pages is on (section 4), then use the Pages address.

**Topics** (add all; GitHub allows up to 20):

```
dungeon-defenders  modding  mod-tool  game-modding  lua  lua-mods  mod-loader  game-mod  dinput8  nodejs  save-editor  tower-defense  co-op  fan-project  unreal-engine-3
```

## 2. Social preview (the card shown when the link is shared)

1. Open **Settings > General** and scroll to **Social preview**.
2. Click **Edit > Upload an image** and choose `assets/social-preview.png` (1280 x 640, under 1 MB).
3. Reload the repository page and share the link in a private chat to check the card.

The image is regenerated from `assets/gen.js` (`node assets/gen.js`); the PNG is the rendered copy of `assets/social-preview.svg`.

## 3. Discussions, labels, and issue settings

1. **Settings > General > Features:** turn on **Discussions** and **Issues**; turn off **Wiki** and **Projects** unless you use them (the docs live in the repository).
2. In Discussions create the categories **Q&A**, **Show and tell** (mods and builds), **Ideas** and **Announcements**.
3. Create the labels from `.github/labels.yml` (needs the GitHub CLI, `gh auth login` once; run in Git Bash or a Linux shell):

   ```
   node -e "for (const b of require('fs').readFileSync('.github/labels.yml','utf8').split(/^- name: /m).slice(1)) { const g = k => (b.match(new RegExp('^\\\\s*' + k + ': (.*)$','m'))||[])[1]; console.log(['gh label create', JSON.stringify(b.split('\\n')[0]), '--color', g('color'), '--description', JSON.stringify(g('description')), '--force'].join(' ')); }" > labels.sh
   sh labels.sh && rm labels.sh
   ```

4. The issue forms (bug, feature, mod submission, question) and `config.yml` are picked up automatically from `.github/ISSUE_TEMPLATE/`. Open **Issues > New issue** once to check the chooser.
5. **Settings > Code security:** enable **Private vulnerability reporting** (SECURITY.md and the Code of Conduct send reports there) and **Dependabot alerts** (the tool has no npm dependencies, so nothing will be flagged).
6. **Settings > Branches:** protect `main`: require the CI workflow to pass before merging.
7. `.github/CODEOWNERS` currently assigns nobody. Replace its comments with real handles when there are reviewers.

## 4. GitHub Pages (optional: docs and the mod index)

The documentation is built into a static site with no dependencies:

```
node docs/build-docs.js --out site-out
```

To publish it:

1. Build the site as above and the mod index from the tool's **Mod index** page (or use `docs/site-index`, which is tracked).
2. Put the output on a branch named `gh-pages` (for example in a separate clone: copy the files, commit, push).
3. **Settings > Pages:** Source **Deploy from a branch**, branch `gh-pages`, folder `/ (root)`. Save.
4. After a minute the address shown at the top of the Pages screen works. Put it in the About **Website** field.

The Workshop page can use that address as an online package index (it is opt-in and needs https).

## 5. Making a release

Check first:

```
node tests/all.js <empty work dir outside the game folder>     # all suites ok
node assets/check-links.js                                      # README, community files, issue forms
node assets/readme-gallery.js --check                           # README gallery matches docs/screenshots
```

Then:

1. Set the version in `VERSION`, `README.md` (badge and status line), `CHANGELOG.md`, and write `RELEASE-NOTES-<version>.md` (keep the `<!-- downloads -->` line: the script puts the checksum table there).
2. Build the programs if you want them in the release: `Build Executables.bat` (creates `dist/defenders-forge-win-x64.exe` and `dist/defenders-forge-linux-x64`; needs the helper tools described in PROJECT_STATUS.md). A missing program is skipped with a message; add `--require-exe` to make that an error.
3. Build the release files:

   ```
   node scripts/make-release.js --verify
   ```

   Output goes to `dist/release/<version>/`:

   | File | Contents |
   |---|---|
   | `defenders-forge-<version>-source.zip` | the sources, no build output, no `data`, no `dist` |
   | `defenders-forge-<version>-windows-x64.zip` | the Windows program, guides, loader DLLs, starter package |
   | `defenders-forge-<version>-linux-x64.zip` | the Linux program (never run on a real Linux machine: say so) |
   | `forge-starter-<n>.forgemod` | the starter package on its own |
   | `SHA256SUMS` | one SHA-256 line per file |
   | `RELEASE-NOTES.md` | your notes plus the download table |

   `--verify` reads every zip back (CRC, entry names, no personal paths, no game files, Linux execute bit) and rechecks `SHA256SUMS`. Use `--out <dir>` to build somewhere else.
4. Tag and push (maintainer): `git tag v<version>` then `git push origin v<version>`.
5. On GitHub: **Releases > Draft a new release**, choose the tag, title `Defender's Forge <version>`, paste `RELEASE-NOTES.md`, and attach every file from the output folder (zips, `.forgemod`, `SHA256SUMS`). Tick **Set as the latest release**. Publish.
   With the GitHub CLI: `gh release create v<version> dist/release/<version>/* --title "Defender's Forge <version>" --notes-file dist/release/<version>/RELEASE-NOTES.md`
6. Download one asset from the release page and compare: `sha256sum -c SHA256SUMS --ignore-missing` (Linux / Git Bash) or `Get-FileHash <file>` (PowerShell).
7. Send the new version through the Workshop index if `packages/index.json` changed.

## 6. Keeping the front page honest

- The README gallery uses `docs/screenshots/*.png` when they exist and the SVG illustrations otherwise. After adding screenshots run `node assets/readme-gallery.js`. Screenshots must show demo data only: no game item art, no personal names or paths.
- Keep the "unofficial fan project" notice in the README. Artwork must stay original: no game art, logos or names used as art.
- Run `node assets/check-links.js` before every commit that touches the README or `.github/`.
