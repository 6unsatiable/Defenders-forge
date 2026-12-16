// Offline test of the infrastructure API added with the wave-4 mods: forge.fs (restricted files), forge.perf / forge.mods, the crash guard
// (decision from a crash report, state file, restore, edit-retry, limits) and the JSON reader/writer it uses. Build/run: tests/run_tests.sh
#define FORGE_TEST 1
#define main loader_unused_main
#include "../proxy.cpp"
#undef main

static int fails = 0, checks = 0;
#define CHECK(c) do { checks++; if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); fails++; } } while (0)
static lua_State* NewState() { lua_State* L = luaL_newstate(); luaL_openlibs(L); OpenApi(L); return L; }
static std::string Run(lua_State* L, const char* code) {
  if (luaL_loadstring(L, code) || lua_pcall(L, 0, 1, 0)) { std::string e = std::string("ERR: ") + (lua_tostring(L, -1) ? lua_tostring(L, -1) : "?"); lua_pop(L, 1); return e; }
  std::string r = lua_tostring(L, -1) ? lua_tostring(L, -1) : "<nil>"; lua_pop(L, 1); return r;
}
static void Put(const std::wstring& path, const std::string& t) { if (FILE* f = _wfopen(path.c_str(), L"wb")) { fwrite(t.data(), 1, t.size(), f); fclose(f); } }

int main() {
  InitializeCriticalSection(&logLock);
  wchar_t tmp[MAX_PATH]; GetTempPathW(MAX_PATH, tmp);
  wchar_t dir[MAX_PATH]; swprintf(dir, MAX_PATH, L"%lsforge-infra-test", tmp);
  CreateDirectoryW(dir, nullptr);
  wcscpy(gameDir, dir);
  wchar_t fm[MAX_PATH]; swprintf(fm, MAX_PATH, L"%ls\\ForgeMods", dir); CreateDirectoryW(fm, nullptr);
  // clean state from an earlier run
  for (const wchar_t* sub : {L"replays", L"waves", L"bosses", L"heroes", L"mods", L"bridge"}) { wchar_t d[MAX_PATH]; swprintf(d, MAX_PATH, L"%ls\\%ls", fm, sub); CreateDirectoryW(d, nullptr);
    WIN32_FIND_DATAW f; wchar_t pat[MAX_PATH]; swprintf(pat, MAX_PATH, L"%ls\\*", d); HANDLE h = FindFirstFileW(pat, &f);
    if (h != INVALID_HANDLE_VALUE) { do { wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\%ls", d, f.cFileName); DeleteFileW(p); } while (FindNextFileW(h, &f)); FindClose(h); } }
  { WIN32_FIND_DATAW f; wchar_t pat[MAX_PATH]; swprintf(pat, MAX_PATH, L"%ls\\*.*", fm); HANDLE h = FindFirstFileW(pat, &f);
    if (h != INVALID_HANDLE_VALUE) { do { wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\%ls", fm, f.cFileName); if (!(f.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) DeleteFileW(p); } while (FindNextFileW(h, &f)); FindClose(h); } }
  swprintf(modsDir, MAX_PATH, L"%ls\\mods", fm);
  swprintf(bridgeDir, MAX_PATH, L"%ls\\bridge", fm);
  swprintf(iniPath, MAX_PATH, L"%ls\\forge.ini", fm);
  swprintf(settingsPath, MAX_PATH, L"%ls\\settings.ini", fm);
  swprintf(markerPath, MAX_PATH, L"%ls\\forge.booting", fm);
  Put(iniPath, "[Forge]\nBridge=0\n");
  lua_State* L = NewState();

  // ---- forge.fs
  CHECK(Run(L, "return tostring(forge.fs.write('replays','20261215-1','{\"a\":1}'))") == "true");
  CHECK(Run(L, "return forge.fs.read('replays','20261215-1')") == "{\"a\":1}");
  CHECK(Run(L, "return #forge.fs.list('replays')") == "1");
  CHECK(Run(L, "return forge.fs.list('replays')[1].name") == "20261215-1");
  CHECK(Run(L, "return forge.fs.write('replays','../evil','x')").rfind("ERR:", 0) == 0);          // no path tricks
  CHECK(Run(L, "return forge.fs.write('replays','a.b','x')").rfind("ERR:", 0) == 0);
  CHECK(Run(L, "return forge.fs.write('replays','','x')").rfind("ERR:", 0) == 0);
  CHECK(Run(L, "return forge.fs.write('mods','x','x')").rfind("ERR:", 0) == 0);                  // unknown area
  CHECK(Run(L, "return forge.fs.write('waves','x','x')").rfind("ERR:", 0) == 0);                 // read-only area
  CHECK(Run(L, "return forge.fs.read('bridge','perf')").rfind("ERR:", 0) == 0);                  // write-only area
  CHECK(Run(L, "return forge.fs.write('bridge','other','x')").rfind("ERR:", 0) == 0);            // only perf / selftest / mp
  CHECK(Run(L, "return forge.fs.list('bridge')").rfind("ERR:", 0) == 0);                          // no listing of the bridge folder
  CHECK(Run(L, "return forge.fs.read('bridge','join-abc')").rfind("ERR:", 0) == 0);              // only modset can be read
  CHECK(Run(L, "local ok, why = forge.fs.read('bridge','modset') return tostring(ok) .. ' ' .. why") == "nil the bridge folder is only read while Bridge=1");
  CHECK(Run(L, "local ok, why = forge.fs.write('bridge','perf','{}') return tostring(ok) .. ' ' .. why") == "nil the bridge folder is only written while Bridge=1");
  Put(iniPath, "[Forge]\nBridge=1\n");
  CHECK(Run(L, "return tostring(forge.fs.write('bridge','perf','{\"v\":1}'))") == "true");
  CHECK(GetFileAttributesW((std::wstring(bridgeDir) + L"\\perf.json").c_str()) != INVALID_FILE_ATTRIBUTES);
  CHECK(Run(L, "return tostring(forge.fs.write('bridge','mp','{\"schema\":1}'))") == "true");
  CHECK(GetFileAttributesW((std::wstring(bridgeDir) + L"\\mp.json").c_str()) != INVALID_FILE_ATTRIBUTES);
  CHECK(Run(L, "return tostring(forge.fs.read('bridge','modset'))") == "nil");                     // not written yet
  Put(std::wstring(bridgeDir) + L"\\modset.json", "{\"schema\":1}");
  CHECK(Run(L, "return forge.fs.read('bridge','modset')") == "{\"schema\":1}");
  CHECK(Run(L, "return tostring(forge.fs.write('replays','big', string.rep('x', 9*1024*1024)))") == "nil");   // over the cap
  Put(std::wstring(fm) + L"\\waves\\ogre_rush.json", "{\"name\":\"ogre_rush\"}");
  CHECK(Run(L, "return forge.fs.read('waves','ogre_rush')") == "{\"name\":\"ogre_rush\"}");
  CHECK(Run(L, "return forge.fs.read('waves','Ogre')").rfind("ERR:", 0) == 0);                    // waves names are lower case
  CHECK(Run(L, "return tostring(forge.fs.read('waves','missing'))") == "nil");
  CHECK(Run(L, "return tostring(forge.fs.remove('replays','20261215-1'))") == "true");
  CHECK(Run(L, "return #forge.fs.list('replays')") == "0");
  // bosses / heroes: data files "<name>.lua", read, write, list, remove
  CHECK(Run(L, "return tostring(forge.fs.write('bosses','warlord','return { name = 1 }'))") == "true");
  CHECK(Run(L, "return forge.fs.read('bosses','warlord')") == "return { name = 1 }");
  CHECK(Run(L, "return #forge.fs.list('bosses')") == "1");
  CHECK(Run(L, "return forge.fs.list('bosses')[1].name") == "warlord");
  CHECK(Run(L, "return #forge.fs.list('heroes')") == "0");
  CHECK(Run(L, "return forge.fs.write('bosses','Warlord','x')").rfind("ERR:", 0) == 0);           // lower case only
  CHECK(Run(L, "return forge.fs.write('bosses','../x','x')").rfind("ERR:", 0) == 0);
  CHECK(Run(L, "return tostring(forge.fs.write('heroes','tank','return {}'))") == "true");
  CHECK(Run(L, "return forge.fs.read('heroes','tank')") == "return {}");
  CHECK(Run(L, "return tostring(forge.fs.remove('bosses','warlord'))") == "true");
  CHECK(Run(L, "return tostring(forge.fs.remove('heroes','tank'))") == "true");
  CHECK(Run(L, "return #forge.fs.list('bosses') + #forge.fs.list('heroes')") == "0");
  CHECK(Run(L, "return tostring(forge.fs.write('bosses','big', string.rep('x', 300*1024)))") == "nil");   // over the cap
  CHECK(Run(L, "return forge.fs.remove('waves','ogre_rush')").rfind("ERR:", 0) == 0);            // waves cannot be deleted by mods
  CHECK(GetFileAttributesW((std::wstring(fm) + L"\\waves\\ogre_rush.json").c_str()) != INVALID_FILE_ATTRIBUTES);

  // ---- forge.perf / forge.mods (no game: the tables are empty but the shape is right)
  CHECK(Run(L, "local s = forge.perf.snapshot(false) return type(s.mods) .. type(s.frameMs) .. type(s.uptime)") == "tablenumbernumber");
  modStats["alpha"].frame = 2.0; modStats["alpha"].calls = 3; modStats["alpha"].errors = 1; modStats["alpha"].drawFrame = 4;
  perfFrames = 0; perfDtSum = 0;
  modInfos.push_back({"alpha", "loaded", ""}); modInfos.push_back({"beta", "failed", "boom"});
  { ModStat& m = modStats["alpha"]; m.sum += m.frame; m.mx = m.frame; m.frame = 0; m.drawSum += m.drawFrame; m.drawFrame = 0; perfFrames = 2; perfDtSum = 0.04; }
  CHECK(Run(L, "local s = forge.perf.snapshot(true) local a for _, m in ipairs(s.mods) do if m.name == 'alpha' then a = m end end "
               "return string.format('%.1f %.1f %d %d %.1f %.0f', a.avgMs, a.maxMs, a.calls, a.errors, a.drawCalls, s.fps)") == "1.0 2.0 3 1 2.0 50");
  CHECK(Run(L, "local s = forge.perf.snapshot(false) for _, m in ipairs(s.mods) do if m.name == 'alpha' then return m.calls .. ' ' .. m.avgMs end end") == "0 0.0");   // reset cleared the window
  errRing.push_back({5, "alpha", "boom", 1.0});
  CHECK(Run(L, "return #forge.perf.errors(0) .. ' ' .. #forge.perf.errors(5)") == "1 0");
  CHECK(Run(L, "local m = forge.mods() return #m .. m[1].name .. m[2].state .. m[2].error") == "2alphafailedboom");

  // ---- crash guard
  std::wstring base = ForgeBase();
  Put(std::wstring(modsDir) + L"\\good.lua", "-- ok");
  Put(std::wstring(modsDir) + L"\\bad.lua", "-- crashes");
  Put(std::wstring(modsDir) + L"\\crashguard.lua", "-- the guard itself");
  Put(std::wstring(modsDir) + L"\\other.lua", "-- other");
  long long nowT = (long long)time(nullptr);
  // the report names a mod
  Put(base + L"\\crash-20261215-120000.txt", "Forge crash report\nMost likely cause\n-----------------\nLua code from the mod \"bad\" was running (DunDefPlayer.TakeDamage hook).\n");
  GuardOnStart(nowT - 30, true);
  { std::lock_guard<std::mutex> g(guardLock); CHECK(guardDisabled.size() == 1 && guardDisabled[0].mod == "bad"); CHECK(guardDisabled[0].crash == "crash-20261215-120000.txt"); }
  CHECK(guardNote.find("\"bad\"") != std::string::npos);
  std::string json = ReadWhole(GuardPath(), 100000);
  CHECK(json.find("\"mod\": \"bad\"") != std::string::npos);
  { JV v; const char* p = json.c_str(); CHECK(JParse(p, p + json.size(), v, 0) && v.t == 'o' && v.get("disabled") && v.get("disabled")->a.size() == 1); }
  FILETIME ft{}; GetSystemTimeAsFileTime(&ft);
  { std::string why; CHECK(GuardBlocks("bad", ft, &why) && !why.empty()); CHECK(!GuardBlocks("good", ft, &why)); }
  CHECK(Run(L, "local s = forge.guard.status() return #s.disabled .. s.disabled[1].mod .. #s.history .. s.history[1].action") == "1bad1disabled");
  // a state file read back (a fresh start)
  { std::lock_guard<std::mutex> g(guardLock); GuardLoad(); CHECK(guardDisabled.size() == 1 && guardHist.size() == 1); }
  // restore
  CHECK(Run(L, "return forge.guard.restore('nothere')") == "0");
  CHECK(Run(L, "return forge.guard.restore('bad')") == "1");
  { std::string why; CHECK(!GuardBlocks("bad", ft, &why)); }
  CHECK(Run(L, "return forge.guard.disable('good') and 'y'") == "y");
  CHECK(Run(L, "return tostring(forge.guard.disable('good'))") == "false");
  CHECK(Run(L, "return forge.guard.disable('crashguard')").rfind("ERR:", 0) == 0);                // the guard never switches itself off
  CHECK(Run(L, "return forge.guard.disable('../x')").rfind("ERR:", 0) == 0);
  CHECK(Run(L, "return forge.guard.restore('all')") == "1");
  // a command: the report names the defining file
  Put(base + L"\\crash-20261215-120100.txt", "Lua code from the mod \"command boom\" was running (a console command).\nThat command is defined in: other.lua\n");
  GuardOnStart(nowT - 30, true);
  { std::lock_guard<std::mutex> g(guardLock); CHECK(guardDisabled.size() == 1 && guardDisabled[0].mod == "other"); }
  // edited after it was switched off: tried again
  { FILETIME later = ft; ULARGE_INTEGER u; u.LowPart = later.dwLowDateTime; u.HighPart = later.dwHighDateTime; u.QuadPart += 100ULL * 10000000ULL; later.dwLowDateTime = u.LowPart; later.dwHighDateTime = u.HighPart;
    std::string why; CHECK(!GuardBlocks("other", later, &why)); std::lock_guard<std::mutex> g(guardLock); CHECK(guardDisabled.empty()); }
  Put(settingsPath, "[crashguard]\nretry_on_edit=false\nmax_disabled=1\n");
  RefreshSettings(true);
  GuardOnStart(nowT - 30, true);
  { std::lock_guard<std::mutex> g(guardLock); CHECK(guardDisabled.size() == 1); }
  { FILETIME later = ft; ULARGE_INTEGER u; u.LowPart = later.dwLowDateTime; u.HighPart = later.dwHighDateTime; u.QuadPart += 100ULL * 10000000ULL; later.dwLowDateTime = u.LowPart; later.dwHighDateTime = u.HighPart;
    std::string why; CHECK(GuardBlocks("other", later, &why)); }                                  // retry_on_edit=false: stays off
  // limit reached: a second crash does not switch off another mod
  Put(base + L"\\crash-20261215-120200.txt", "Lua code from the mod \"good\" was running (x).\n");
  GuardOnStart(nowT - 30, true);
  { std::lock_guard<std::mutex> g(guardLock); CHECK(guardDisabled.size() == 1); CHECK(guardNote.find("limit") != std::string::npos); }
  // disabled in settings: nothing happens
  Put(settingsPath, "[crashguard]\nenabled=false\n");
  GuardOnStart(nowT - 30, true);
  CHECK(guardNote.find("switched off (settings.ini") != std::string::npos);
  // no crash report newer than the start: a killed start switches nothing off
  Put(settingsPath, "");
  { std::lock_guard<std::mutex> g(guardLock); guardDisabled.clear(); GuardSave(); }
  GuardOnStart(nowT + 3600, true);
  CHECK(guardNote.find("no crash report") != std::string::npos);
  { std::lock_guard<std::mutex> g(guardLock); CHECK(guardDisabled.empty()); }
  // no mod code involved: the newest mod changed since the last good start is the suspect, never crashguard itself
  Put(base + L"\\crash-20261215-120300.txt", "No mod code was running.\n");
  { std::lock_guard<std::mutex> g(guardLock); guardLastGood = 1; GuardSave(); }
  GuardOnStart(nowT - 30, true);
  { std::lock_guard<std::mutex> g(guardLock); CHECK(guardDisabled.size() == 1 && guardDisabled[0].mod != "crashguard" && guardDisabled[0].reason.find("newest") != std::string::npos); guardDisabled.clear(); guardLastGood = nowT + 100000; GuardSave(); }
  GuardOnStart(nowT - 30, true);   // every mod is older than the last good start: no suspect
  { std::lock_guard<std::mutex> g(guardLock); CHECK(guardDisabled.empty()); }
  // JSON edge cases
  { std::string bad = "{\"a\": [1, 2"; const char* p = bad.c_str(); JV v; CHECK(!JParse(p, p + bad.size(), v, 0)); }
  CHECK(JEsc("a\"b\\c\n") == "\"a\\\"b\\\\c\\u000a\"");

  lua_close(L);
  printf("infra test: %d checks, %d failed\n", checks, fails);
  return fails ? 1 : 0;
}
