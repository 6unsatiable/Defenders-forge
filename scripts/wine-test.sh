#!/usr/bin/env bash
# Linux / Wine test path for Defender's Forge. UNTESTED on this project's machine (Windows only so far): see docs/linux-wine.md.
#
#   scripts/wine-test.sh check                       what is installed (wine, node, the Linux editor binary, prebuilt loader test programs)
#   scripts/wine-test.sh lint                        lint + test-install every package project given with --project (pure Node, no Wine needed)
#   scripts/wine-test.sh loader                      run the prebuilt loader test programs (loader/build/test/*.exe) under Wine
#   scripts/wine-test.sh editor --game <dir>         start the editor (Linux binary or node) on 127.0.0.1 against a real game folder and probe its pages
#   scripts/wine-test.sh all --game <dir>            check + loader + editor
# Options: --wine <command>   (default: wine64 or wine)       --prefix <dir>  (default: a private prefix next to the repo, never ~/.wine)
#          --port <n>     (default 8791)                      --game <dir>    (the Dungeon Defenders folder, needed by "editor")
#          --project <dir>  (repeatable, for "lint")
# It never touches the game folder except through the editor's own read of the game files, never starts the game, never uses the network,
# and only stops processes it started itself. Exit code 0 = everything run passed, 1 = a failure, 2 = bad usage, 3 = prerequisite missing.
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cmd="${1:-}"; [ $# -gt 0 ] && shift
WINE="" PREFIX="$ROOT/.wine-prefix-test" PORT=8791 GAME="" PROJECTS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --wine) WINE="${2:-}"; shift 2 ;;
    --prefix) PREFIX="${2:-}"; shift 2 ;;
    --port) PORT="${2:-}"; shift 2 ;;
    --game) GAME="${2:-}"; shift 2 ;;
    --project) PROJECTS+=("${2:-}"); shift 2 ;;
    -h|--help) sed -n 2,16p "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done
case "$PORT" in ''|*[!0-9]*) echo "--port must be a number" >&2; exit 2 ;; esac

pass=0; failn=0; PIDS=()
ok()   { echo "  ok   $*"; pass=$((pass+1)); }
bad()  { echo "  FAIL $*"; failn=$((failn+1)); }
note() { echo "  ..   $*"; }
cleanup() { for p in "${PIDS[@]:-}"; do [ -n "$p" ] && kill "$p" 2>/dev/null; done; }
trap cleanup EXIT

if [ "$(uname -s)" = "Linux" ] || [ "$(uname -s)" = "Darwin" ]; then :; else note "this is not Linux/macOS ($(uname -s)); Wine steps will be skipped if wine is missing"; fi

find_wine() {
  if [ -n "$WINE" ]; then command -v "$WINE" >/dev/null 2>&1 && echo "$WINE"; return; fi
  for c in wine64 wine; do command -v "$c" >/dev/null 2>&1 && { echo "$c"; return; }; done
}
find_node() { command -v node >/dev/null 2>&1 && echo node; }
find_editor() {
  if [ -x "$ROOT/dist/defenders-forge-linux-x64" ]; then echo "$ROOT/dist/defenders-forge-linux-x64"; return; fi
}
export WINEPREFIX="$PREFIX" WINEDEBUG="${WINEDEBUG:--all}" WINEDLLOVERRIDES="${WINEDLLOVERRIDES:-}"

do_check() {
  echo "== prerequisites"
  local w n e; w="$(find_wine)"; n="$(find_node)"; e="$(find_editor)"
  if [ -n "$w" ]; then ok "wine: $w ($($w --version 2>/dev/null || echo unknown version))"; else bad "wine not found (install wine, or pass --wine <command>)"; fi
  if [ -n "$n" ]; then ok "node: $(node --version)"; else bad "node not found (needs Node.js 22 or newer)"; fi
  [ -n "$e" ] && ok "Linux editor binary: $e" || note "no dist/defenders-forge-linux-x64 (will use node server/server.js instead)"
  local count=0 f
  for f in "$ROOT"/loader/build/test/*.exe; do [ -e "$f" ] && count=$((count+1)); done
  if [ "$count" -gt 0 ]; then ok "$count prebuilt loader test program(s) in loader/build/test"; else note "no loader/build/test/*.exe; build them on a machine with llvm-mingw: bash loader/tests/run_tests.sh"; fi
  [ -f "$ROOT/loader/build/dinput8.dll" ] && ok "32-bit loader dll present" || note "loader/build/dinput8.dll missing (bash loader/build.sh all)"
  [ -f "$ROOT/loader/build/dinput8_x64.dll" ] && ok "64-bit loader dll present" || note "loader/build/dinput8_x64.dll missing"
  [ -n "$w" ] && [ -n "$n" ]
}

do_lint() {
  echo "== mod projects (Node only)"
  [ ${#PROJECTS[@]} -gt 0 ] || { note "no --project given; nothing to lint"; return 0; }
  local p
  for p in "${PROJECTS[@]}"; do
    if node "$ROOT/tools/mod-cli.js" test "$p" >/tmp/forge-cli.$$ 2>&1; then ok "mod-cli test $p"; else bad "mod-cli test $p"; sed 's/^/       /' /tmp/forge-cli.$$; fi
  done
  rm -f /tmp/forge-cli.$$
}

do_loader() {
  echo "== loader test programs under Wine"
  local w; w="$(find_wine)"
  [ -n "$w" ] || { bad "wine not found"; return 1; }
  mkdir -p "$PREFIX"
  if [ ! -f "$PREFIX/system.reg" ]; then note "creating a private Wine prefix at $PREFIX (first run takes a minute)"; "$w" wineboot --init >/dev/null 2>&1 || note "wineboot reported a problem; continuing"; fi
  local ran=0 f name
  for f in detour_test marshal_test32 marshal_test64 legacy_test32 legacy_test64 settings_test32 settings_test64; do
    [ -f "$ROOT/loader/build/test/$f.exe" ] || { note "$f.exe not built; skipped"; continue; }
    ran=$((ran+1))
    # these programs build their own scratch files in the current folder, so run them in a private temp dir
    local d; d="$(mktemp -d)"
    if ( cd "$d" && timeout 120 "$w" "$ROOT/loader/build/test/$f.exe" >"$d/out.txt" 2>&1 ); then ok "$f.exe: $(tail -n 1 "$d/out.txt" | cut -c1-100)"; else bad "$f.exe (exit status $?)"; tail -n 8 "$d/out.txt" | sed 's/^/       /'; fi
    rm -rf "$d"
  done
  [ "$ran" -gt 0 ] || bad "no loader test program was found to run"
}

do_editor() {
  echo "== editor on 127.0.0.1:$PORT"
  [ -n "$GAME" ] || { bad "--game <Dungeon Defenders folder> is required"; return 1; }
  [ -f "$GAME/UDKGame/CookedPCConsole/Startup_INT.upk" ] || { bad "$GAME does not look like a Dungeon Defenders folder (UDKGame/CookedPCConsole/Startup_INT.upk missing)"; return 1; }
  command -v curl >/dev/null 2>&1 || { bad "curl not found"; return 3; }
  local data log e; data="$(mktemp -d)"; log="$data/server.log"; e="$(find_editor)"
  export DD_GAME="$GAME" DD_DATA="$data" PORT="$PORT" DD_IGNORE_RUNNING_GAME=1
  if [ -n "$e" ]; then "$e" --data "$data" --port "$PORT" --no-open >"$log" 2>&1 & else node --max-old-space-size=4096 "$ROOT/server/server.js" >"$log" 2>&1 & fi
  PIDS+=($!)
  local i up=0
  for i in $(seq 1 90); do
    if curl -fs "http://127.0.0.1:$PORT/api/mods" >/dev/null 2>&1; then up=1; break; fi
    kill -0 "${PIDS[0]}" 2>/dev/null || break
    sleep 1
  done
  if [ "$up" -ne 1 ]; then bad "the editor did not answer within 90 s"; tail -n 15 "$log" | sed 's/^/       /'; return 1; fi
  ok "editor answers"
  local u
  for u in / /workshop.html /balance.html /modindex.html /api/mods /api/workshop /api/balance /api/modindex /api/modindex/update; do
    if curl -fs -H "Host: 127.0.0.1:$PORT" "http://127.0.0.1:$PORT$u" >/dev/null; then ok "GET $u"; else bad "GET $u"; fi
  done
  kill "${PIDS[0]}" 2>/dev/null; wait "${PIDS[0]}" 2>/dev/null; rm -rf "$data"
}

case "$cmd" in
  check) do_check ;;
  lint) do_lint ;;
  loader) do_loader ;;
  editor) do_editor ;;
  all) do_check || { echo "prerequisites missing"; exit 3; }; do_loader; do_editor ;;
  *) sed -n 2,16p "$0"; exit 2 ;;
esac
echo "$pass ok, $failn failed"
[ "$failn" -eq 0 ]
