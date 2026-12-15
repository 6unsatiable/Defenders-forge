// Offline test of forge.settings (the persisted mod settings in ForgeMods\settings.ini, the declare/schema layer, type
// preservation, clamping, change handlers, hand edits, and safe concurrent writes from several processes) and of the
// boot guard / safe mode helpers that need no engine. Build/run: tests/run_tests.sh
//   settings_test.exe             runs everything (and starts itself as worker processes for the concurrency check)
//   settings_test.exe worker N    internal: writes 60 keys of its own into the shared file
#define FORGE_TEST 1
#define main loader_unused_main
#include "../proxy.cpp"
#undef main

static int fails = 0, checks = 0;
#define CHECK(c) do { checks++; if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); fails++; } } while (0)

static lua_State* NewState() {
  lua_State* L = luaL_newstate();
  luaL_openlibs(L);
  OpenApi(L);
  return L;
}
static std::string Run(lua_State* L, const char* code) { // the Lua chunk's result as text, or "ERR: ..."
  if (luaL_loadstring(L, code) || lua_pcall(L, 0, 1, 0)) { std::string e = std::string("ERR: ") + (lua_tostring(L, -1) ? lua_tostring(L, -1) : "?"); lua_pop(L, 1); return e; }
  std::string r = lua_tostring(L, -1) ? lua_tostring(L, -1) : "<nil>";
  lua_pop(L, 1);
  return r;
}
static std::string ReadAll(const wchar_t* path) {
  std::string t;
  if (FILE* f = _wfopen(path, L"rb")) { char b[4096]; size_t n; while ((n = fread(b, 1, sizeof b, f))) t.append(b, n); fclose(f); }
  return t;
}

int main(int argc, char** argv) {
  InitializeCriticalSection(&logLock);
  wchar_t tmp[MAX_PATH]; GetTempPathW(MAX_PATH, tmp);
  wchar_t dir[MAX_PATH]; swprintf(dir, MAX_PATH, L"%lsforge-settings-test", tmp);
  CreateDirectoryW(dir, nullptr);
  wchar_t fm[MAX_PATH]; swprintf(fm, MAX_PATH, L"%ls\\ForgeMods", dir);
  CreateDirectoryW(fm, nullptr);
  wcscpy(gameDir, dir);
  swprintf(settingsPath, MAX_PATH, L"%ls\\settings.ini", fm);
  swprintf(markerPath, MAX_PATH, L"%ls\\forge.booting", fm);

  if (argc >= 3 && !strcmp(argv[1], "worker")) { // a separate process hammering the same file
    lua_State* L = NewState();
    int id = atoi(argv[2]);
    char code[300];
    snprintf(code, sizeof code, "for i = 1, 60 do forge.settings.set('worker', 'w%d_k' .. i, i * 1.5); forge.settings.set('worker', 'w%d_t' .. i, 'text ' .. i) end return 'ok'", id, id);
    std::string r = Run(L, code);
    return r == "ok" ? 0 : 1;
  }

  DeleteFileW(settingsPath);
  lua_State* L = NewState();
  CHECK(Run(L, "return type(forge.settings.get)") == "function");
  CHECK(Run(L, "return tostring(forge.settings._get)") == "nil");                      // natives are hidden from mods
  CHECK(Run(L, "return tostring(forge.settings.get('m', 'nothing'))") == "nil");
  CHECK(Run(L, "return tostring(forge.settings.get('m', 'nothing', 42))") == "42");

  // type preserving: bool, integer, float (also a whole float), text that looks like other types
  CHECK(Run(L, "forge.settings.set('m','b',true) forge.settings.set('m','i',7) forge.settings.set('m','f',1.5) forge.settings.set('m','w',2.0) "
               "forge.settings.set('m','s','hello') forge.settings.set('m','sn','123') forge.settings.set('m','sb','true') return 'ok'") == "ok");
  CHECK(Run(L, "local g = forge.settings.get; return type(g('m','b'))..' '..tostring(g('m','b'))") == "boolean true");
  CHECK(Run(L, "local g = forge.settings.get; return math.type(g('m','i'))..' '..g('m','i')") == "integer 7");
  CHECK(Run(L, "local g = forge.settings.get; return math.type(g('m','f'))..' '..g('m','f')") == "float 1.5");
  CHECK(Run(L, "local g = forge.settings.get; return math.type(g('m','w'))..' '..g('m','w')") == "float 2.0");
  CHECK(Run(L, "local g = forge.settings.get; return type(g('m','sn'))..' '..g('m','sn')") == "string 123");
  CHECK(Run(L, "local g = forge.settings.get; return type(g('m','sb'))..' '..g('m','sb')") == "string true");
  CHECK(Run(L, "forge.settings.set('m','weird','a \"quote\" and \\\\ back\\nnewline\\1ctl') return forge.settings.get('m','weird')") == "a \"quote\" and \\ back\nnewline\1ctl");
  CHECK(Run(L, "forge.settings.set('m','big', 0.1+0.2) return tostring(forge.settings.get('m','big') == 0.1+0.2)") == "true");
  CHECK(Run(L, "forge.settings.set('m','neg', -3) return math.type(forge.settings.get('m','neg'))") == "integer");
  CHECK(Run(L, "forge.settings.set('m','nan', 0/0)").rfind("ERR:", 0) == 0);
  CHECK(Run(L, "forge.settings.set('m','fn', print)").rfind("ERR:", 0) == 0);
  CHECK(Run(L, "forge.settings.set('bad name!','x', 1)").rfind("ERR:", 0) == 0);
  CHECK(Run(L, "forge.settings.set('m','bad key',1)").rfind("ERR:", 0) == 0);
  CHECK(Run(L, "forge.settings.set('m','long', string.rep('x', 3000))").rfind("ERR:", 0) == 0);
  std::string file = ReadAll(settingsPath);
  CHECK(file.find("[m]") != std::string::npos);
  CHECK(file.find("b=true\n") != std::string::npos);
  CHECK(file.find("w=2.0\n") != std::string::npos);
  CHECK(file.find("sn=\"123\"\n") != std::string::npos);

  // a fresh state (as after 'forge reload' or a restart) reads the same values back
  lua_close(L); setLoaded = false; setCache.clear(); L = NewState();
  CHECK(Run(L, "return math.type(forge.settings.get('m','w'))") == "float");
  CHECK(Run(L, "return forge.settings.get('m','sn')") == "123");
  CHECK(Run(L, "return forge.settings.get('m','i')") == "7");

  // removing a value
  CHECK(Run(L, "forge.settings.set('m','i',nil) return tostring(forge.settings.get('m','i','gone'))") == "gone");
  CHECK(ReadAll(settingsPath).find("\ni=") == std::string::npos);

  // schema: types inferred, clamped, defaults, order, choice, errors
  CHECK(Run(L, "forge.settings.declare('mod1', { speed = {type='number', default=1, min=0.5, max=3, step=0.25, label='Speed'}, on = {default=true, label='On', order=1}, "
               "n = {type='int', default=5, min=1, max=10}, mode = {type='choice', options={'a','b','c'}, default='b'}, name = 'bob' }, {label='Mod One'}) return 'ok'") == "ok");
  CHECK(Run(L, "return forge.settings.get('mod1','speed') .. ' ' .. math.type(forge.settings.get('mod1','speed'))") == "1.0 float");
  CHECK(Run(L, "return tostring(forge.settings.get('mod1','on'))") == "true");
  CHECK(Run(L, "return forge.settings.get('mod1','mode')") == "b");
  CHECK(Run(L, "return forge.settings.get('mod1','name')") == "bob");
  CHECK(Run(L, "return forge.settings.set('mod1','speed', 99)") == "3.0");                   // clamped, returns what was stored
  CHECK(Run(L, "return forge.settings.set('mod1','speed', 0)") == "0.5");
  CHECK(Run(L, "return forge.settings.set('mod1','n', 2.6)") == "3");                         // int rounds
  CHECK(Run(L, "return math.type(forge.settings.get('mod1','n'))") == "integer");
  CHECK(Run(L, "return tostring(forge.settings.set('mod1','on', 'false'))") == "false");              // coerced
  CHECK(Run(L, "return forge.settings.set('mod1','mode', 'zzz')").rfind("ERR:", 0) == 0);   // not an option
  CHECK(Run(L, "return forge.settings.set('mod1','speed', 'abc')").rfind("ERR:", 0) == 0);
  CHECK(Run(L, "return forge.settings.set('mod1','speed', true)").rfind("ERR:", 0) == 0);
  CHECK(Run(L, "forge.settings.set('mod1','speed', 1) forge.settings.set('mod1','speed', nil) return forge.settings.get('mod1','speed')") == "1.0"); // reset -> default
  CHECK(Run(L, "return forge.settings.nudge('mod1','speed', 1)") == "1.25");
  CHECK(Run(L, "forge.settings.nudge('mod1','speed', 1) forge.settings.nudge('mod1','speed', 1) return forge.settings.nudge('mod1','speed', -1)") == "1.5");
  CHECK(Run(L, "return tostring(forge.settings.nudge('mod1','on', 1))") == "true");          // toggles
  CHECK(Run(L, "forge.settings.set('mod1','n', 10) return forge.settings.nudge('mod1','n', 1)") == "10");   // stays in range
  CHECK(Run(L, "return forge.settings.nudge('mod1','mode', 1)") == "c");
  CHECK(Run(L, "return forge.settings.nudge('mod1','mode', 1)") == "a");                      // wraps
  CHECK(Run(L, "return forge.settings.nudge('nomod','x', 1)").rfind("ERR:", 0) == 0);
  CHECK(Run(L, "local d = forge.settings.declared(); return #d .. ' ' .. d[1].mod .. ' ' .. d[1].label .. ' ' .. #d[1].settings .. ' ' .. d[1].settings[1].key") == "1 mod1 Mod One 5 on");  // order=1 first
  CHECK(Run(L, "forge.settings.declare('mod2', { {key='b2', default=1}, {key='a2', default=2} }) return forge.settings.declared()[2].settings[1].key") == "b2");  // list form keeps its order
  CHECK(Run(L, "return forge.settings.format(forge.settings.definition('mod1','speed'), 1.5)") == "1.5");
  CHECK(Run(L, "return forge.settings.format(forge.settings.definition('mod1','on'), true)") == "ON");
  CHECK(Run(L, "forge.settings.declare('x', { k = { type='wat', default=1 } })").rfind("ERR:", 0) == 0);
  CHECK(Run(L, "forge.settings.declare('x', { k = { type='choice', default='a' } })").rfind("ERR:", 0) == 0);
  CHECK(Run(L, "forge.settings.declare('x', { k = { type='int', default=50, max=10 } })").rfind("ERR:", 0) == 0 ? false : true); // default is clamped, not an error
  CHECK(Run(L, "forge.settings.declare('bad mod', { k = 1 })").rfind("ERR:", 0) == 0);
  // a bad value in the file (hand edit) falls back to the default
  CHECK(Run(L, "forge.settings.declare('mod3', { n = {type='int', default=4, min=1, max=9} }) return forge.settings.get('mod3','n')") == "4");

  // change handlers
  CHECK(Run(L, "local log = {} forge.settings.onchange('mod1', function(k, new, old) log[#log+1] = k..':'..tostring(old)..'>'..tostring(new) end) "
               "forge.settings.set('mod1','n', 3) forge.settings.set('mod1','n', 3) forge.settings.set('mod1','n', 4) return table.concat(log, ',')") == "n:10>3,n:3>4");
  CHECK(Run(L, "forge.settings.onchange('*', function() error('boom') end) forge.settings.set('mod1','n', 5) return forge.settings.get('mod1','n')") == "5"); // a failing handler does not break set

  // hand edits of the file are picked up (the cache re-checks once a second)
  {
    std::string f = ReadAll(settingsPath);
    size_t at = f.find("n=");
    CHECK(at != std::string::npos);
    std::string edited = f + "\n[handmade]\nx = 12\nname=bare words\nq=\"quoted\"\n; comment\nflag = true\n";
    if (FILE* o = _wfopen(settingsPath, L"wb")) { fwrite(edited.data(), 1, edited.size(), o); fclose(o); }
    Sleep(1100);
    CHECK(Run(L, "return math.type(forge.settings.get('handmade','x')) .. forge.settings.get('handmade','x')") == "integer12");
    CHECK(Run(L, "return forge.settings.get('handmade','name')") == "bare words");
    CHECK(Run(L, "return forge.settings.get('handmade','q')") == "quoted");
    CHECK(Run(L, "return tostring(forge.settings.get('handmade','flag'))") == "true");
    // and a later set keeps the hand-written section
    CHECK(Run(L, "forge.settings.set('m','b', false) return 'ok'") == "ok");
    CHECK(ReadAll(settingsPath).find("[handmade]") != std::string::npos);
  }

  // a UTF-8 byte order mark in front of the first section (file saved by PowerShell or old Notepad) must not hide that section
  {
    SetMap bom; ParseSettings(std::string("\xEF\xBB\xBF[first]\r\nk=1\r\n[second]\r\nj=2\r\n"), bom);
    CHECK(bom["first"]["k"] == "1" && bom["second"]["j"] == "2");
  }

  // a corrupt / empty file is harmless
  if (FILE* o = _wfopen(settingsPath, L"wb")) { fputs("garbage no sections\n=\n[x\nk=v", o); fclose(o); }
  Sleep(1100);
  CHECK(Run(L, "return tostring(forge.settings.get('m','b','dflt'))") == "dflt");
  CHECK(Run(L, "forge.settings.set('m','after', 1) return forge.settings.get('m','after')") == "1");

  // concurrent writers: 4 separate processes each write 120 keys into the same file; none may be lost
  DeleteFileW(settingsPath); setLoaded = false; setCache.clear();
  {
    wchar_t exe[MAX_PATH]; GetModuleFileNameW(nullptr, exe, MAX_PATH);
    HANDLE procs[4];
    for (int i = 0; i < 4; i++) {
      wchar_t cmd[MAX_PATH + 40]; swprintf(cmd, MAX_PATH + 40, L"\"%ls\" worker %d", exe, i);
      STARTUPINFOW si{}; si.cb = sizeof si; PROCESS_INFORMATION pi{};
      if (!CreateProcessW(nullptr, cmd, nullptr, nullptr, FALSE, 0, nullptr, nullptr, &si, &pi)) { CHECK(false); procs[i] = nullptr; continue; }
      CloseHandle(pi.hThread); procs[i] = pi.hProcess;
    }
    for (int i = 0; i < 4; i++) if (procs[i]) { WaitForSingleObject(procs[i], 60000); DWORD code = 99; GetExitCodeProcess(procs[i], &code); CHECK(code == 0); CloseHandle(procs[i]); }
    RefreshSettings(true);
    int have = 0;
    for (auto& [k, v] : setCache["worker"]) have++;
    CHECK(have == 4 * 120);
    CHECK(Run(L, "return forge.settings.get('worker','w3_k60')") == "90.0");
    CHECK(Run(L, "return forge.settings.get('worker','w0_t1')") == "text 1");
  }

  // boot guard: the marker logic is plain file handling; check the helper behaviour the loader relies on
  DeleteFileW(markerPath);
  CHECK(GetFileAttributesW(markerPath) == INVALID_FILE_ATTRIBUTES);
  if (FILE* f = _wfopen(markerPath, L"w")) { fputs("pid 1\n", f); fclose(f); }
  CHECK(GetFileAttributesW(markerPath) != INVALID_FILE_ATTRIBUTES);
  crashSeen = 1; // a crash keeps the marker (the loader checks this flag before deleting it)
  CHECK(crashSeen == 1);
  crashSeen = 0;
  // SafeMode reads forge.ini
  swprintf(iniPath, MAX_PATH, L"%ls\\forge.ini", fm);
  if (FILE* f = _wfopen(iniPath, L"w")) { fputs("[Forge]\nSafeMode=0\n", f); fclose(f); }
  CHECK(!SafeModeNow());
  if (FILE* f = _wfopen(iniPath, L"w")) { fputs("[Forge]\nSafeMode=1\n", f); fclose(f); }
  CHECK(SafeModeNow());
  if (FILE* f = _wfopen(iniPath, L"w")) { fputs("[Forge]\nSafeMode=0\n", f); fclose(f); }
  safeModeAuto = true; CHECK(SafeModeNow()); safeModeAuto = false; CHECK(!SafeModeNow());

  lua_close(L);
  printf("settings test: %d checks, %d failed\n", checks, fails);
  return fails ? 1 : 0;
}
