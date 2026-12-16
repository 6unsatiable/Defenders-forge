// Forge loader: stands in for dinput8.dll (forwarding to the real one), hooks the
// game's script engine from inside and runs Lua mods from ForgeMods\mods\*.lua.
// Settings: Binaries\Win32 (or Win64)\ForgeMods\forge.ini. Log: ForgeMods\forge.log.
// One source, two builds: i686 (original, fixed addresses) and x86_64 (_WIN64: addresses found by
// signature scan, struct offsets checked against the live reflection data before anything is hooked).
#include <windows.h>
#include <shlobj.h>
#include <cstdarg>
#include <tlhelp32.h>
#include <cstdio>
#include <cstdint>
#include <cstring>
#include <ctime>
#include <string>
#include <vector>
#include <unordered_map>
#include <unordered_set>
#include <mutex>
#include <map>
#include <cmath>
#include <algorithm>
extern "C" {
#include "lua.h"
#include "lualib.h"
#include "lauxlib.h"
}

static HMODULE real = nullptr;
static wchar_t gameDir[MAX_PATH], modsDir[MAX_PATH], iniPath[MAX_PATH];
static wchar_t bridgeDir[MAX_PATH];                 // ForgeMods\bridge
static wchar_t markerPath[MAX_PATH];            // ForgeMods\forge.booting: present while the game is still starting up
static volatile LONG crashSeen = 0;             // a fatal error was reported this run (the boot marker then stays)
static const char* bgNote = nullptr;               // what background mode did at start (logged once the log is usable)
static bool safeModeAuto = false;               // the boot guard switched safe mode on for this run

// ================================================================ logging
static CRITICAL_SECTION logLock;
static void Log(const char* fmt, ...) {
  char text[2048];
  va_list a; va_start(a, fmt); vsnprintf(text, sizeof text, fmt, a); va_end(a);
  wchar_t path[MAX_PATH];
  swprintf(path, MAX_PATH, L"%ls\\ForgeMods\\forge.log", gameDir);
  EnterCriticalSection(&logLock);
  if (FILE* f = _wfopen(path, L"a")) {
    time_t now = time(nullptr);
    char stamp[32];
    strftime(stamp, sizeof stamp, "%H:%M:%S", localtime(&now));
    fprintf(f, "[%s] %s\n", stamp, text);
    fclose(f);
  }
  LeaveCriticalSection(&logLock);
}
static int Setting(const wchar_t* section, const wchar_t* key, int fallback) {
  return GetPrivateProfileIntW(section, key, fallback, iniPath);
}

// ================================================================ memory
// Background reads go through the OS so a table moving under us fails cleanly.
static bool Rd(uintptr_t at, void* out, size_t n) {
  SIZE_T got = 0;
  return at > 0x10000 && ReadProcessMemory(GetCurrentProcess(), (LPCVOID)at, out, n, &got) && got == n;
}
template <class T> static T R(uintptr_t at) { T v{}; Rd(at, &v, sizeof v); return v; }
// An unaligned pointer-sized load (the 64-bit engine packs structs to 4 bytes).
static inline uintptr_t P(uintptr_t at) { uintptr_t v; memcpy(&v, (const void*)at, sizeof v); return v; }
static std::string Lower(std::string s) { for (char& c : s) c = (char)tolower((unsigned char)c); return s; }

// ================================================================ engine layout
// The offline tests (FORGE_TEST) point the engine addresses at synthetic memory; the shipped build keeps them const.
#ifdef FORGE_TEST
#define LC inline
#else
#define LC const
#endif
#ifndef _WIN64
// Measured on this build (32-bit, no ASLR) and checked again at runtime.
namespace L {
  LC uintptr_t GNames = 0x1166254, GObjects = 0x117858c;
  const int ArrNum = 4;                            // TArray: Data @0, Num @ArrNum
  const int NameText = 0x10;                       // FNameEntry: ANSI text
  const int Outer = 0x28, Name = 0x2c, Class = 0x34;
  const int Super = 0x3c;                          // UStruct::SuperField
  const int ArrayDim = 0x44, ElementSize = 0x48;   // UProperty
  const int PropOffset = 0x64, PropExtra = 0x84;   // Offset; Struct / BitMask / PropertyClass
  const int Func = 0xac;                           // UFunction::Func
  const int FuncFlags = 0x90, ParmsSize = 0xa2;    // UFunction
  const int PropFlags = 0x4c;                      // UProperty::PropertyFlags (low word)
  LC uintptr_t ProcessEvent = 0x486430;            // UObject::ProcessEvent (vtable slot 65)
  LC uintptr_t GMalloc = 0x10f5a38;                // FMalloc* (thread-safe proxy); Malloc is vtable slot 1
  LC uintptr_t GMallocMalloc = 0xc6fe30;
  // Realloc(Original, Count, Align) is vtable slot 2. Checked against the engine's own appRealloc stub (0x44aed0),
  // which loads GMalloc, takes [vtable+8] and calls it with (Original, Count, Align) as thiscall.
  LC uintptr_t GMallocRealloc = 0xc6fec0;
  const uint8_t ProcessEventStart[10] = {0x55, 0x8b, 0xec, 0x6a, 0xff, 0x68, 0xa0, 0xf1, 0xd5, 0x00};
  const int FrameNode = 0x10, FrameLocals = 0x1c;  // FFrame
}
#else
// 64-bit build (image base 0x140000000, 4-byte struct packing). Addresses are found at startup by
// signature scan (RVA fallbacks are verified against the same signatures); Super and PropExtra are
// derived from the live reflection data and replace the defaults below when they differ.
namespace L {
  inline uintptr_t GNames = 0, GObjects = 0, GMalloc = 0, GErrorHist = 0, ProcessEvent = 0, ProcessInternal = 0;
  inline uintptr_t ImageBase = 0, ImageSize = 0;
  const int ArrNum = 8;                            // TArray: Data @0, Num @8, Max @0xC
  const int NameText = 0x14;                       // FNameEntry: text (ANSI unless the wide bit at +8 is set)
  const int Outer = 0x40, Name = 0x48, Class = 0x50;
  inline int Super = 0x60;                         // UStruct::SuperField (checked at runtime)
  const int ArrayDim = 0x70, ElementSize = 0x74;   // UProperty
  const int PropOffset = 0x94;
  inline int PropExtra = 0xD0;                     // Struct / Inner / PropertyClass / BitMask (checked at runtime)
  const int Func = 0x108;                          // UFunction::Func
  const int ParmsSize = 0xFA;                      // UFunction (FuncFlags 0xE8 unused)
  const int PropFlags = 0x78;                      // UProperty::PropertyFlags (low dword)
  const int FrameNode = 0x14, FrameLocals = 0x2C;  // FFrame
}
#endif

// Text of an FNameEntry into a 96-byte buffer.
static bool ReadNameText(uintptr_t entry, char (&buf)[96]) {
#ifdef _WIN64
  if (entry < 0x10000) return false;
  if (R<int32_t>(entry + 8) & 1) { // wide entry: UTF-16 text, narrowed here
    wchar_t w[96] = {};
    if (!Rd(entry + L::NameText, w, sizeof w - sizeof(wchar_t))) return false;
    for (int i = 0; i < 95 && w[i]; i++) buf[i] = w[i] < 128 ? (char)w[i] : '?';
    return true;
  }
#endif
  return Rd(entry + L::NameText, buf, sizeof buf - 1);
}
static std::string NameAtSafe(uintptr_t names, int count, int index) {
  if (index < 0 || index >= count) return "";
  uintptr_t entry = R<uintptr_t>(names + index * sizeof(uintptr_t));
  char buf[96] = {};
  if (!ReadNameText(entry, buf)) return "";
  return buf;
}

// A snapshot of the engine's reflection data, rebuilt as levels load more classes.
struct Reflection {
  uintptr_t names = 0; int nameCount = 0;
  std::vector<uintptr_t> objs;
  std::vector<std::string> text;                                                   // FName index -> text
  std::unordered_map<uintptr_t, std::unordered_map<std::string, uintptr_t>> props; // owner -> lowercase name -> property
  std::unordered_map<std::string, std::vector<uintptr_t>> functions;               // lowercase name -> functions
  std::unordered_map<std::string, std::vector<uintptr_t>> classes;                 // lowercase name -> classes
  std::unordered_map<std::string, int> nameIndex;                                  // lowercase text -> FName index
  std::unordered_map<std::string, std::vector<int>> nameAll;                       // lowercase text -> every FName index with that text (names that differ only in letter case)
  std::vector<int32_t> objName;                                                    // objs[i] -> its FName index, filled by the first forge.find (one read per object, once)
  std::string Name(uintptr_t o) const {
    int i = R<int32_t>(o + L::Name);
    return i >= 0 && i < (int)text.size() ? text[i] : "";
  }
};
static Reflection* volatile refl = nullptr;
static int indexOff = -1; // where a UObject stores its own slot in GObjects
static std::vector<std::pair<DWORD, Reflection*>> retired; // freed a minute after being replaced

static bool BuildReflection() {
  auto* r = new Reflection();
  r->names = R<uintptr_t>(L::GNames);
  r->nameCount = R<int32_t>(L::GNames + L::ArrNum);
  uintptr_t objects = R<uintptr_t>(L::GObjects);
  int count = R<int32_t>(L::GObjects + L::ArrNum);
  if (r->nameCount < 1000 || r->nameCount > 2000000 || count < 1000 || count > 5000000 ||
      NameAtSafe(r->names, r->nameCount, 0) != "None") { delete r; return false; }
  r->objs.assign(count, 0);
  if (!Rd(objects, r->objs.data(), count * sizeof(uintptr_t))) { delete r; return false; }
  if (indexOff < 0) { // the offset where almost every object holds its own slot number
    for (int off = 4; off < 0x40 && indexOff < 0; off += 4) {
      int hit = 0, seen = 0;
      for (int i = 0; i < 400 && i < count; i++) {
        if (!r->objs[i]) continue;
        seen++;
        if (R<int32_t>(r->objs[i] + off) == i) hit++;
      }
      if (seen > 300 && hit > seen * 95 / 100) indexOff = off;
    }
    if (indexOff < 0) { delete r; return false; }
  }
  std::vector<uintptr_t> entries(r->nameCount);
  Rd(r->names, entries.data(), entries.size() * sizeof(uintptr_t));
  r->text.resize(r->nameCount);
  for (int i = 0; i < r->nameCount; i++) {
    char buf[96] = {};
    if (entries[i] && ReadNameText(entries[i], buf)) r->text[i] = buf;
    if (!r->text[i].empty()) { r->nameIndex.emplace(Lower(r->text[i]), i); r->nameAll[Lower(r->text[i])].push_back(i); }
  }
  std::unordered_map<uintptr_t, std::string> kindOf;
  for (uintptr_t o : r->objs) {
    if (!o) continue;
    uintptr_t cls = R<uintptr_t>(o + L::Class);
    auto it = kindOf.find(cls);
    if (it == kindOf.end()) it = kindOf.emplace(cls, r->Name(cls)).first;
    const std::string& kind = it->second;
    if (kind.size() > 8 && kind.compare(kind.size() - 8, 8, "Property") == 0)
      r->props[R<uintptr_t>(o + L::Outer)][Lower(r->Name(o))] = o;
    else if (kind == "Function") r->functions[Lower(r->Name(o))].push_back(o);
    else if (kind == "Class") r->classes[Lower(r->Name(o))].push_back(o);
  }
  r->objName.assign(r->objs.size(), -1);   // for forge.find: every object's name index, read once here instead of during a mod's call
  for (size_t i = 0; i < r->objs.size(); i++) if (r->objs[i]) r->objName[i] = R<int32_t>(r->objs[i] + L::Name);
  if (Reflection* old = refl) retired.push_back({GetTickCount(), old});
  refl = r;
  for (auto it = retired.begin(); it != retired.end();) {
    if (GetTickCount() - it->first > 15000) { delete it->second; it = retired.erase(it); } else ++it;
  }
  return true;
}

// Direct (fast) accessors for the game thread, where the objects are live.
static uintptr_t ClassOf(uintptr_t o) { return P(o + L::Class); }
static uintptr_t SuperOf(uintptr_t s) { return P(s + L::Super); }
// An FName created after the snapshot (a level makes the names of its own Kismet events when it initialises) is past the snapshot: read it from the live name table.
static std::string NameLive(int index) {
  uintptr_t names = R<uintptr_t>(L::GNames);
  int n = R<int32_t>(L::GNames + L::ArrNum);
  if (!names || n < 1000 || n > 2000000) return "";
  return NameAtSafe(names, n, index);
}
static std::string NameOf(uintptr_t o) {
  Reflection* r = refl;
  int i = *(int32_t*)(o + L::Name);
  if (r && i >= 0 && i < (int)r->text.size() && !r->text[i].empty()) return r->text[i];
  return NameLive(i);
}
static std::string PathOf(uintptr_t o) {
  std::string p;
  for (int i = 0; o && i < 12; i++, o = P(o + L::Outer)) p = i ? NameOf(o) + "." + p : NameOf(o);
  return p;
}
static bool IsAny(uintptr_t obj, const std::vector<uintptr_t>& classes) {
  for (uintptr_t c = ClassOf(obj); c; c = SuperOf(c))
    for (uintptr_t k : classes) if (c == k) return true;
  return false;
}
static const std::vector<uintptr_t>& ClassesNamed(const std::string& lowerName) {
  static const std::vector<uintptr_t> none;
  Reflection* r = refl;
  if (!r) return none;
  auto it = r->classes.find(lowerName);
  return it == r->classes.end() ? none : it->second;
}
static uintptr_t FindProp(uintptr_t owner, const std::string& lowerName) {
  Reflection* r = refl;
  if (!r) return 0;
  for (uintptr_t s = owner; s; s = SuperOf(s)) {
    auto it = r->props.find(s);
    if (it == r->props.end()) continue;
    auto p = it->second.find(lowerName);
    if (p != it->second.end()) return p->second;
  }
  return 0;
}

// ================================================================ hooks
static uintptr_t scriptFunc = 0;     // UObject::ProcessInternal
#ifdef _WIN64
using NativeFn = void(*)(void* self, uint8_t* stack, void* result);        // rcx, rdx, r8
#else
using NativeFn = void(__fastcall*)(void*, void*, uint8_t*, void*);
#endif
static NativeFn original = nullptr;  // trampoline back into it

struct HookSpec {                    // registered by a mod (game thread only)
  std::string cls, fn;               // lowercase; cls empty = any class
  bool post;
  int ref;                           // Lua callback
  std::string mod;
  int errors = 0;
};
static std::vector<HookSpec> specs;
static std::mutex specLock;          // guards `wanted`
static std::vector<std::pair<std::string, std::string>> wanted;
static volatile LONG wantedChanged = 0;

// functions some mod hooks, with their lowercase class and name
struct Target { std::string cls, fn; };
using HookMap = std::unordered_map<uintptr_t, Target>;
static HookMap* volatile hookMap = new HookMap();
static std::vector<HookMap*> oldMaps; // never freed: the game may still be reading one

static volatile uintptr_t tickFn = 0, consoleFn = 0; // DunDefViewportClient.PostRender, Console.ConsoleCommand
static volatile int consoleArg = -1;

static void ResolveHooks() { // background thread
  Reflection* r = refl;
  if (!r) return;
  std::vector<std::pair<std::string, std::string>> want;
  { std::lock_guard<std::mutex> g(specLock); want = wanted; }
  auto* next = new HookMap();
  for (auto& [cls, fn] : want) {
    auto it = r->functions.find(fn);
    if (it == r->functions.end()) continue;
    for (uintptr_t f : it->second) {
      std::string owner = Lower(r->Name(R<uintptr_t>(f + L::Outer)));
      if (!cls.empty() && owner != cls) continue;
      if (R<uintptr_t>(f + L::Func) == scriptFunc) (*next)[f] = {owner, fn}; // natives don't pass through here
    }
  }
  oldMaps.push_back((HookMap*)hookMap);
  hookMap = next;
  auto pr = r->functions.find("postrender");
  if (pr != r->functions.end())
    for (uintptr_t f : pr->second) if (r->Name(R<uintptr_t>(f + L::Outer)) == "DunDefViewportClient") tickFn = f;
  auto cc = r->functions.find("consolecommand");
  if (cc != r->functions.end())
    for (uintptr_t f : cc->second)
      if (r->Name(R<uintptr_t>(f + L::Outer)) == "Console" && R<uintptr_t>(f + L::Func) == scriptFunc) {
        auto p = r->props.find(f);
        if (p == r->props.end()) continue;
        auto c = p->second.find("command");
        if (c == p->second.end()) continue;
        consoleArg = R<int32_t>(c->second + L::PropOffset);
        MemoryBarrier();                       // the argument offset must be visible before the function
        consoleFn = f;
      }
}

// ================================================================ Lua
static lua_State* Lua = nullptr;
static std::string currentMod = "forge";

// ---- crash report state: cheap to keep, only read when something goes wrong
struct TraceEntry { uintptr_t fn, self; };
static TraceEntry traceRing[64];
static volatile LONG traceHead = 0;
static char luaMod[100] = "";            // the mod whose Lua code is running right now
static char luaWhat[200] = "";           // and what it was called for, e.g. "DunDefPlayer.TakeDamage hook"
static volatile LONG luaActive = 0;
static uintptr_t lastCallFn = 0, lastCallObj = 0;   // the last game function a mod called with forge.call
static volatile LONG reloadWanted = 1;
static std::unordered_map<std::string, int> commands;   // lowercase name -> Lua ref
static std::vector<int> ticks;                          // Lua refs called every frame
struct Call { uintptr_t self, fn; uint8_t* locals; bool blocked; bool hasRet; uint32_t ret; };
static int depth = 0;
static bool loadingMods = false; // hooks, commands and per-frame code can only be registered while loading
struct DepthGuard { bool& flag; int& d; DepthGuard(int& dd, bool& f) : flag(f), d(dd) { d++; } ~DepthGuard() { d--; flag = false; } };

static std::string* bridgeOut = nullptr; // set while a bridge request runs

// ---- per-mod cost (forge.perf): time spent in each mod's hooks, per-frame code, timers and commands, measured around every Lua call.
// Time spent in a nested hook of another mod is charged to that mod, not to the caller.
struct ModStat { double sum = 0, mx = 0, frame = 0, drawSum = 0, allMs = 0; int calls = 0, errors = 0, draws = 0, drawFrame = 0, allCalls = 0; };
static std::unordered_map<std::string, ModStat> modStats;
static const std::string* statOwner = nullptr;       // the mod whose Lua code runs right now (for counting canvas draws)
static double childMs = 0;                           // time of nested Lua calls inside the call being timed
static int perfFrames = 0; static double perfDtSum = 0, perfWindowStart = 0, perfLastFrame = 0, perfStartTime = 0;
struct ErrRec { long seq; std::string mod, msg; double t; };
static std::vector<ErrRec> errRing; static long errSeq = 0;      // the last 40 errors raised by mod code
static std::vector<std::string> tickMods;                        // the mod of every per-frame callback (parallel to `ticks`)
static std::unordered_map<std::string, std::string> cmdOwner;    // console command -> the mod that registered it
struct ModInfo { std::string name, state, error; int hooks = 0, ticks = 0, commands = 0; double loadMs = 0; };
static std::vector<ModInfo> modInfos;                            // what the last (re)load did with each mod file
static double QpcSeconds() { static LARGE_INTEGER f{}; if (!f.QuadPart) QueryPerformanceFrequency(&f); LARGE_INTEGER n; QueryPerformanceCounter(&n); return double(n.QuadPart) / double(f.QuadPart); }
static const char* OBJ = "Forge.Object";
static const char* CALL = "Forge.Call";

struct ObjRef { uintptr_t a, cls; int32_t name, slot; };
static void PushObj(lua_State* L, uintptr_t a) {
  if (!a) { lua_pushnil(L); return; }
  auto* o = (ObjRef*)lua_newuserdatauv(L, sizeof(ObjRef), 0);
  o->a = a; o->cls = ClassOf(a); o->name = *(int32_t*)(a + L::Name); o->slot = *(int32_t*)(a + indexOff);
  luaL_setmetatable(L, OBJ);
}
// a handle is only used while it still is the same object
// (the object table is the game's own memory in this process and an object that is still listed in it is a live block: plain reads, not six ReadProcessMemory calls,
// which were most of the 8 us of every obj:get / forge.call)
static bool ObjAlive(const ObjRef* o) {
  bool alive = false;
  int count = *(volatile int32_t*)(L::GObjects + L::ArrNum);
  uintptr_t table = P(L::GObjects);
  if (table && o->slot >= 0 && o->slot < count && P(table + o->slot * sizeof(uintptr_t)) == o->a)
    alive = P(o->a + L::Class) == o->cls && *(int32_t*)(o->a + L::Name) == o->name && *(int32_t*)(o->a + indexOff) == o->slot;
  return alive;
}
static uintptr_t CheckObj(lua_State* L, int i) {
  auto* o = (ObjRef*)luaL_checkudata(L, i, OBJ);
  if (!ObjAlive(o)) luaL_error(L, "this object no longer exists in the game");
  return o->a;
}

static std::string FString(uint8_t* at) {
  wchar_t* data = (wchar_t*)P((uintptr_t)at); int n = *(int32_t*)(at + L::ArrNum);
  std::string s;
  for (int i = 0; data && i < n - 1 && i < 4096; i++) s += data[i] < 128 ? (char)data[i] : '?';
  return s;
}

#ifdef FORGE_TEST
struct TestAlloc { void* (*alloc)(size_t); void* (*realloc)(void*, size_t); };
static TestAlloc* testAlloc = nullptr; // the offline tests stand in for the engine allocator
#endif
static void* EngineMalloc(size_t bytes) {
#ifdef FORGE_TEST
  if (testAlloc) return testAlloc->alloc(bytes);
#endif
  uintptr_t g = R<uintptr_t>(L::GMalloc);
  uintptr_t vt = g ? R<uintptr_t>(g) : 0;
#ifdef _WIN64
  // FMalloc::Malloc is vtable slot 1 (Count in edx, Alignment in r8d); it must live in the exe's code.
  uintptr_t fn = vt ? R<uintptr_t>(vt + 8) : 0;
  if (!fn || fn < L::ImageBase || fn >= L::ImageBase + L::ImageSize) return nullptr;
  using Malloc = void*(*)(void* self, uint32_t count, uint32_t align);
  return ((Malloc)fn)((void*)g, (uint32_t)bytes, 8);
#else
  if (!vt || R<uintptr_t>(vt + 4) != L::GMallocMalloc) return nullptr;
  using Malloc = void*(__fastcall*)(void* self, void* edx, uint32_t count, uint32_t align);
  return ((Malloc)L::GMallocMalloc)((void*)g, nullptr, (uint32_t)bytes, 8);
#endif
}

// FMalloc::Realloc (vtable slot 2: this, Original, Count, Align). Memory that grows goes through here so the engine
// can free it later. Original must not be null (use EngineMalloc then).
static void* EngineRealloc(void* old, size_t bytes) {
#ifdef FORGE_TEST
  if (testAlloc) return testAlloc->realloc(old, bytes);
#endif
  uintptr_t g = R<uintptr_t>(L::GMalloc);
  uintptr_t vt = g ? R<uintptr_t>(g) : 0;
#ifdef _WIN64
  uintptr_t fn = vt ? R<uintptr_t>(vt + 16) : 0;
  if (!fn || fn < L::ImageBase || fn >= L::ImageBase + L::ImageSize) return nullptr;
  using Realloc = void*(*)(void* self, void* original, uint32_t count, uint32_t align);
  return ((Realloc)fn)((void*)g, old, (uint32_t)bytes, 8);
#else
  if (!vt || R<uintptr_t>(vt + 8) != L::GMallocRealloc) return nullptr;
  using Realloc = void*(__fastcall*)(void* self, void* edx, void* original, uint32_t count, uint32_t align);
  return ((Realloc)L::GMallocRealloc)((void*)g, nullptr, old, (uint32_t)bytes, 8);
#endif
}

static int PushValue(lua_State* L, uintptr_t prop, uint8_t* at) {
  // the property class (and the struct type) are looked at by name once; the answer is kept per class pointer (this was most of the 8 us of obj:get)
  static std::unordered_map<uintptr_t, int> kinds, structKinds;
  enum { K_INT, K_FLOAT, K_BYTE, K_BOOL, K_NAME, K_OBJ, K_STR, K_STRUCT, K_ARRAY, K_OTHER };
  uintptr_t pcls = ClassOf(prop);
  auto kit = kinds.find(pcls);
  if (kit == kinds.end()) {
    std::string t = NameOf(pcls);
    int k = t == "IntProperty" ? K_INT : t == "FloatProperty" ? K_FLOAT : t == "ByteProperty" ? K_BYTE : t == "BoolProperty" ? K_BOOL : t == "NameProperty" ? K_NAME
      : (t == "ObjectProperty" || t == "ClassProperty" || t == "ComponentProperty" || t == "InterfaceProperty") ? K_OBJ : t == "StrProperty" ? K_STR : t == "StructProperty" ? K_STRUCT : t == "ArrayProperty" ? K_ARRAY : K_OTHER;
    kit = kinds.emplace(pcls, k).first;
  }
  switch (kit->second) {
    case K_INT: lua_pushinteger(L, *(int32_t*)at); return 1;
    case K_FLOAT: lua_pushnumber(L, *(float*)at); return 1;
    case K_BYTE: lua_pushinteger(L, *at); return 1;
    case K_BOOL: lua_pushboolean(L, (*(uint32_t*)at & *(uint32_t*)(prop + L::PropExtra)) != 0); return 1;
    case K_OBJ: PushObj(L, P((uintptr_t)at)); return 1;
    case K_ARRAY: lua_pushinteger(L, *(int32_t*)(at + L::ArrNum)); return 1;   // length, for now
    case K_STRUCT: {
      uintptr_t sc = P(prop + L::PropExtra);
      auto sit = structKinds.find(sc);
      if (sit == structKinds.end()) { std::string n = NameOf(sc); sit = structKinds.emplace(sc, n == "Vector" ? 1 : n == "Rotator" ? 2 : n == "LinearColor" ? 3 : 0).first; }
      if (sit->second == 1) { lua_createtable(L, 0, 3); const char* k[] = {"x", "y", "z"}; for (int i = 0; i < 3; i++) { lua_pushnumber(L, ((float*)at)[i]); lua_setfield(L, -2, k[i]); } }
      else if (sit->second == 2) { lua_createtable(L, 0, 3); const char* k[] = {"pitch", "yaw", "roll"}; for (int i = 0; i < 3; i++) { lua_pushinteger(L, ((int32_t*)at)[i]); lua_setfield(L, -2, k[i]); } }
      else if (sit->second == 3) { lua_createtable(L, 0, 4); const char* k[] = {"r", "g", "b", "a"}; for (int i = 0; i < 4; i++) { lua_pushnumber(L, ((float*)at)[i]); lua_setfield(L, -2, k[i]); } }
      else lua_pushnil(L);
      return 1;
    }
    default: break;
  }
  std::string type = NameOf(pcls);
  if (type == "IntProperty") lua_pushinteger(L, *(int32_t*)at);
  else if (type == "FloatProperty") lua_pushnumber(L, *(float*)at);
  else if (type == "ByteProperty") lua_pushinteger(L, *at);
  else if (type == "BoolProperty") lua_pushboolean(L, (*(uint32_t*)at & *(uint32_t*)(prop + L::PropExtra)) != 0);
  else if (type == "NameProperty") lua_pushstring(L, NameOf((uintptr_t)at - L::Name).c_str());
  else if (type == "ObjectProperty" || type == "ClassProperty" || type == "ComponentProperty" || type == "InterfaceProperty") PushObj(L, P((uintptr_t)at));
  else if (type == "StrProperty") lua_pushstring(L, FString(at).c_str());
  else if (type == "StructProperty") {
    std::string st = NameOf(P(prop + L::PropExtra));
    if (st == "Vector") {
      lua_createtable(L, 0, 3);
      const char* k[] = {"x", "y", "z"};
      for (int i = 0; i < 3; i++) { lua_pushnumber(L, ((float*)at)[i]); lua_setfield(L, -2, k[i]); }
    } else if (st == "Rotator") {
      lua_createtable(L, 0, 3);
      const char* k[] = {"pitch", "yaw", "roll"};
      for (int i = 0; i < 3; i++) { lua_pushinteger(L, ((int32_t*)at)[i]); lua_setfield(L, -2, k[i]); }
    } else if (st == "LinearColor") {
      lua_createtable(L, 0, 4);
      const char* k[] = {"r", "g", "b", "a"};
      for (int i = 0; i < 4; i++) { lua_pushnumber(L, ((float*)at)[i]); lua_setfield(L, -2, k[i]); }
    } else lua_pushnil(L);
  } else if (type == "ArrayProperty") lua_pushinteger(L, *(int32_t*)(at + L::ArrNum)); // length, for now
  else lua_pushnil(L);
  return 1;
}

// ================================================================ structs and arrays
// Everything below reads and writes the game's memory through one checked path:
//  * CanAccess() asks the OS (VirtualQuery) before any pointer that came out of engine memory is used;
//  * list headers must satisfy 0 <= Num <= Max <= kMaxArray and a readable buffer;
//  * values are walked at most kMaxDepth levels deep and at most kWorkLimit values per call;
//  * a live struct/list handle stores the owner object plus the PATH (property, index, ...) that leads to the
//    value, and re-walks that path on every use, so a list that moved or shrank can never leave it dangling.
// Memory that grows (list buffers, text) comes from the engine allocator. Old text and old nested lists of
// replaced or removed items are NOT freed (a leak of a few bytes, never a double free); list buffers are only
// reallocated (the engine's own Realloc frees the old block) and never shrunk.
enum class Kind { Unknown, Int, Float, Byte, Bool, Name, Object, Class, Component, Interface, Str, Struct, Array, Pod };
static std::unordered_map<uintptr_t, Kind> kindCache; // property class -> kind (core classes never unload)
static Kind KindOfClass(uintptr_t cls) {
  auto it = kindCache.find(cls);
  if (it != kindCache.end()) return it->second;
  std::string n = NameOf(cls);
  if (n.empty()) return Kind::Unknown;
  Kind k = Kind::Unknown;
  if (n == "IntProperty") k = Kind::Int;
  else if (n == "FloatProperty") k = Kind::Float;
  else if (n == "ByteProperty") k = Kind::Byte;
  else if (n == "BoolProperty") k = Kind::Bool;
  else if (n == "NameProperty") k = Kind::Name;
  else if (n == "ObjectProperty") k = Kind::Object;
  else if (n == "ClassProperty") k = Kind::Class;
  else if (n == "ComponentProperty") k = Kind::Component;
  else if (n == "InterfaceProperty") k = Kind::Interface;
  else if (n == "StrProperty") k = Kind::Str;
  else if (n == "StructProperty") k = Kind::Struct;
  else if (n == "ArrayProperty") k = Kind::Array;
  else if (n == "DelegateProperty" || n == "PointerProperty") k = Kind::Pod; // plain data: can be copied as bytes
  kindCache[cls] = k;
  return k;
}
struct Info { uintptr_t prop; Kind kind; int32_t off, dim, esize; uintptr_t extra; uint32_t mask; };
static Info InfoOf(uintptr_t p) {
  Info i{};
  i.prop = p; i.kind = KindOfClass(ClassOf(p));
  i.off = *(int32_t*)(p + L::PropOffset); i.dim = *(int32_t*)(p + L::ArrayDim); i.esize = *(int32_t*)(p + L::ElementSize);
  if (i.kind == Kind::Bool) i.mask = *(uint32_t*)(p + L::PropExtra); else i.extra = P(p + L::PropExtra); // Struct / Inner / class
  if (i.dim < 1 || i.dim > 65536 || i.esize < 1 || i.esize > (1 << 24)) i.kind = Kind::Unknown;
  return i;
}

// forge.ini [Forge] Structs=1 (default 0, read when mods load): live struct handles, lists, forge.callx and struct/list
// arguments. Off, every call behaves exactly as it did before they existed.
static bool structsOn = false;
static void RequireStructs(lua_State* L) {
  if (!structsOn) luaL_error(L, "struct and list access is switched off: set Structs=1 under [Forge] in forge.ini, then type 'forge reload'");
}
static const int kMaxDepth = 6;                  // nested struct/list levels
static const int32_t kMaxArray = 1000000;        // items in one list
static const size_t kMaxArrayBytes = 256u << 20; // bytes in one list
static const int32_t kMaxText = 1 << 22;         // characters in one text value
static const int kMaxSteps = 8;                  // levels a live handle can keep
static const long kWorkLimit = 200000;           // values converted by one call
static long workLeft = kWorkLimit;
// true while writing into a call frame (hook arguments, forge.call arguments): such lists may share their buffer or
// their items' memory with the caller, so they are never reallocated in place, only replaced by a fresh buffer
static bool frameMem = false;
static void FreshBudget() { workLeft = kWorkLimit; frameMem = false; }
static void Spend(lua_State* L, long n = 1) {
  if ((workLeft -= n) < 0) luaL_error(L, "too much data for one call (limit %d values)", (int)kWorkLimit);
}

// ---- checked memory
static bool ProtOk(DWORD p, bool write) {
  if (p & (PAGE_NOACCESS | PAGE_GUARD)) return false;
  DWORD b = p & 0xFF;
  if (write) return b == PAGE_READWRITE || b == PAGE_WRITECOPY || b == PAGE_EXECUTE_READWRITE || b == PAGE_EXECUTE_WRITECOPY;
  return b == PAGE_READONLY || b == PAGE_READWRITE || b == PAGE_WRITECOPY || b == PAGE_EXECUTE_READ || b == PAGE_EXECUTE_READWRITE || b == PAGE_EXECUTE_WRITECOPY;
}
static bool CanAccess(uintptr_t at, size_t n, bool write) {
  if (at < 0x10000 || at + n < at) return false;
  uintptr_t end = at + n;
  while (at < end) {
    MEMORY_BASIC_INFORMATION m;
    if (!VirtualQuery((LPCVOID)at, &m, sizeof m) || m.State != MEM_COMMIT || !ProtOk(m.Protect, write)) return false;
    uintptr_t next = (uintptr_t)m.BaseAddress + m.RegionSize;
    if (next <= at) return false;
    at = next;
  }
  return true;
}
// An object pointer found in engine memory: null, or a registered live object.
static bool ObjPtrOk(uintptr_t a) {
  if (!a) return true;
  if (indexOff < 0 || !CanAccess(a, std::max<size_t>(L::Class + sizeof(uintptr_t), (size_t)indexOff + 4), false)) return false;
  int slot = *(int32_t*)(a + indexOff);
  int count = R<int32_t>(L::GObjects + L::ArrNum);
  return slot >= 0 && slot < count && R<uintptr_t>(R<uintptr_t>(L::GObjects) + slot * sizeof(uintptr_t)) == a;
}
static ObjRef MakeRef(uintptr_t a) {
  ObjRef r{};
  r.a = a; r.cls = ClassOf(a); r.name = *(int32_t*)(a + L::Name); r.slot = *(int32_t*)(a + indexOff);
  return r;
}

// ---- text: FString is {wchar* Data, Num (with the terminator), Max}
static bool ReadText(const uint8_t* at, std::string& out) {
  out.clear();
  uintptr_t d; int32_t n;
  memcpy(&d, at, sizeof d); memcpy(&n, at + L::ArrNum, sizeof n);
  if (n < 0 || n > kMaxText) return false;
  if (n <= 1) return true;
  if (!d || !CanAccess(d, (size_t)n * sizeof(wchar_t), false)) return false;
  int need = WideCharToMultiByte(CP_UTF8, 0, (const wchar_t*)d, n - 1, nullptr, 0, nullptr, nullptr);
  out.resize(need);
  if (need) WideCharToMultiByte(CP_UTF8, 0, (const wchar_t*)d, n - 1, &out[0], need, nullptr, nullptr);
  return true;
}

// ---- dynamic arrays: TArray is {Data, Num, Max}
struct Arr { uint8_t* hdr; uint8_t* data; int32_t num, max, esize; };
static size_t ArrHeaderSize() { return L::ArrNum + 8; }
static void ArrLoad(lua_State* L, uint8_t* hdr, int32_t esize, Arr& a, bool write) {
  if (!CanAccess((uintptr_t)hdr, ArrHeaderSize(), write)) luaL_error(L, "this list is not %s", write ? "writable" : "readable");
  uintptr_t d;
  memcpy(&d, hdr, sizeof d); memcpy(&a.num, hdr + L::ArrNum, 4); memcpy(&a.max, hdr + L::ArrNum + 4, 4);
  a.hdr = hdr; a.data = (uint8_t*)d; a.esize = esize;
  if (a.num < 0 || a.max < a.num || a.max > kMaxArray || (a.max > 0 && !d))
    luaL_error(L, "this list looks damaged (count %d, capacity %d)", a.num, a.max);
  if (a.max == 0) { a.data = nullptr; d = 0; } // no capacity means no buffer, whatever Data says: never handed to the allocator
  // reading needs the items; writing may grow into the spare capacity, so all of it must be there
  if ((write ? a.max : a.num) > 0 && !CanAccess(d, (size_t)(write ? a.max : a.num) * esize, write)) luaL_error(L, "the memory of this list is not %s", write ? "writable" : "readable");
}
static void ArrStore(Arr& a) {
  uintptr_t d = (uintptr_t)a.data;
  memcpy(a.hdr, &d, sizeof d); memcpy(a.hdr + L::ArrNum, &a.num, 4); memcpy(a.hdr + L::ArrNum + 4, &a.max, 4);
}
static void ArrReserve(lua_State* L, Arr& a, int32_t need) {
  if (need < 0 || need > kMaxArray) luaL_error(L, "lists are limited to %d items", kMaxArray);
  if (need <= a.max) return;
  int64_t nm = std::max<int64_t>(need, (int64_t)a.max + a.max / 2 + 4);
  if (nm > kMaxArray) nm = kMaxArray;
  size_t bytes = (size_t)nm * a.esize;
  if (bytes > kMaxArrayBytes) luaL_error(L, "this list would be larger than %d MB", (int)(kMaxArrayBytes >> 20));
  void* nd = a.data ? EngineRealloc(a.data, bytes) : EngineMalloc(bytes);
  if (!nd) luaL_error(L, "the game could not allocate memory for the list (or this game build cannot grow lists)");
  memset((uint8_t*)nd + (size_t)a.max * a.esize, 0, (size_t)(nm - a.max) * a.esize); // the new tail is clean
  a.data = (uint8_t*)nd; a.max = (int32_t)nm;
  ArrStore(a); // Data and Max are in the engine's hands from here on; Num is unchanged
}
// a brand-new zeroed buffer for n items; the old buffer (and everything inside it) is left alone, never freed
static void ArrFresh(lua_State* L, Arr& a, int32_t n) {
  if (n < 0 || n > kMaxArray) luaL_error(L, "lists are limited to %d items", kMaxArray);
  size_t bytes = std::max<size_t>(1, (size_t)n) * a.esize;
  if (bytes > kMaxArrayBytes) luaL_error(L, "this list would be larger than %d MB", (int)(kMaxArrayBytes >> 20));
  void* nd = EngineMalloc(bytes);
  if (!nd) luaL_error(L, "the game could not allocate memory for the list");
  memset(nd, 0, bytes);
  a.data = (uint8_t*)nd; a.num = 0; a.max = std::max<int32_t>(1, n);
  ArrStore(a);
}
// n items, new ones zero-initialised
static void ArrSetNum(lua_State* L, Arr& a, int32_t n) {
  ArrReserve(L, a, n);
  if (n > 0 && !CanAccess((uintptr_t)a.data, (size_t)n * a.esize, true)) luaL_error(L, "the memory of this list is not writable");
  if (n > a.num) memset(a.data + (size_t)a.num * a.esize, 0, (size_t)(n - a.num) * a.esize);
  a.num = n;
  ArrStore(a);
}

// ---- where a live value is: the owner object plus the properties/indices leading to it
struct Step { ObjRef prop; int32_t index; int32_t elem; }; // elem 0: member `prop` (fixed-array slot `index`); 1: item `index` of list `prop`
struct Loc { ObjRef root; int32_t n; Step st[kMaxSteps]; };
static const char* STRUCT_MT = "Forge.Struct";
static const char* ARRAY_MT = "Forge.Array";
static Loc RootLoc(uintptr_t o) { Loc l{}; l.root = MakeRef(o); return l; }
static Loc Extend(lua_State* L, const Loc& base, uintptr_t prop, int index, bool elem) {
  if (base.n >= kMaxSteps) luaL_error(L, "this value is nested too deeply to keep a live handle (read it with get or list instead)");
  Loc c = base;
  Step& s = c.st[c.n++];
  s.prop = MakeRef(prop); s.index = index; s.elem = elem ? 1 : 0;
  return c;
}
static void NewProxy(lua_State* L, const Loc& l, const char* mt) {
  auto* p = (Loc*)lua_newuserdatauv(L, sizeof(Loc), 0);
  *p = l;
  luaL_setmetatable(L, mt);
}

static Info InnerInfo(lua_State* L, const Info& arr) {
  uintptr_t in = arr.extra;
  if (!in || !ObjPtrOk(in)) luaL_error(L, "the item type of this list cannot be read");
  Info ii = InfoOf(in);
  if (ii.kind == Kind::Array) luaL_error(L, "lists of lists are not supported");
  return ii;
}
struct Spot { uint8_t* at; Info info; Info arr; bool elem; }; // info: the value; arr: its list when elem
static Spot Resolve(lua_State* L, const Loc& loc) {
  if (!ObjAlive(&loc.root)) luaL_error(L, "this object no longer exists in the game");
  Spot t{};
  uint8_t* at = (uint8_t*)loc.root.a;
  for (int i = 0; i < loc.n; i++) {
    const Step& s = loc.st[i];
    if (!ObjAlive(&s.prop)) luaL_error(L, "this value no longer exists in the game");
    Info pi = InfoOf(s.prop.a);
    if (!s.elem) {
      if (s.index < 0 || s.index >= pi.dim) luaL_error(L, "index %d out of range (0 to %d)", s.index, pi.dim - 1);
      at += pi.off + (size_t)s.index * pi.esize;
      if (!CanAccess((uintptr_t)at, pi.esize, false)) luaL_error(L, "this value is not readable");
      t.info = pi; t.elem = false;
    } else {
      if (pi.kind != Kind::Array) luaL_error(L, "this value changed type");
      Info ii = InnerInfo(L, pi);
      Arr a; ArrLoad(L, at, ii.esize, a, false);
      if (s.index < 0 || s.index >= a.num) luaL_error(L, "item %d is gone (the list now has %d item(s))", s.index + 1, a.num);
      at = a.data + (size_t)s.index * ii.esize;
      t.info = ii; t.arr = pi; t.elem = true;
    }
  }
  t.at = at;
  return t;
}

// ---- the three structs that stay plain tables
static int VecLike(uintptr_t st) { // 1 Vector, 2 Rotator, 3 LinearColor
  std::string n = NameOf(st);
  return n == "Vector" ? 1 : n == "Rotator" ? 2 : n == "LinearColor" ? 3 : 0;
}

// ---- members of a struct (own and inherited), in memory order
static std::vector<uintptr_t> MembersOf(uintptr_t st) {
  std::vector<uintptr_t> out, chain;
  Reflection* r = refl;
  if (!r) return out;
  for (uintptr_t s = st; s && chain.size() < 16; s = SuperOf(s)) chain.push_back(s);
  for (auto c = chain.rbegin(); c != chain.rend(); ++c) {
    auto f = r->props.find(*c);
    if (f != r->props.end()) for (auto& kv : f->second) out.push_back(kv.second);
  }
  auto key = [](uintptr_t p) { return std::make_pair(*(int32_t*)(p + L::PropOffset), KindOfClass(ClassOf(p)) == Kind::Bool ? *(uint32_t*)(p + L::PropExtra) : 0u); };
  std::sort(out.begin(), out.end(), [&](uintptr_t a, uintptr_t b) { auto ka = key(a), kb = key(b); return ka != kb ? ka < kb : NameOf(a) < NameOf(b); });
  return out;
}
struct Member { Info info; int index; bool hadIndex; uint8_t* at; };
// "Name" or "Name[2]" (fixed-array slot, 0-based like the game) inside the struct `st` (size bytes) at base
static Member FindMember(lua_State* L, uintptr_t st, int32_t size, uint8_t* base, const char* key) {
  Member m{};
  uintptr_t prop;
  { // scope: the strings are gone before any error is raised
    std::string lk = Lower(key);
    if (size_t b = lk.find('['); b != std::string::npos) { m.index = atoi(lk.c_str() + b + 1); m.hadIndex = true; lk.resize(b); }
    prop = FindProp(st, lk);
  }
  if (!prop) luaL_error(L, "%s has no member \"%s\"", NameOf(st).c_str(), key);
  m.info = InfoOf(prop);
  if (m.index < 0 || m.index >= m.info.dim) luaL_error(L, "index %d out of range (0 to %d)", m.index, m.info.dim - 1);
  if ((int64_t)m.info.off < 0 || (int64_t)m.info.off + (int64_t)m.info.esize * m.info.dim > size)
    luaL_error(L, "member \"%s\" does not fit inside %s (the memory layout does not match)", key, NameOf(st).c_str());
  m.at = base + m.info.off + (size_t)m.index * m.info.esize;
  return m;
}

static void PushTyped(lua_State* L, const Info& mi, uint8_t* at, const Loc* loc, int depth);
static void StructToTable(lua_State* L, uintptr_t st, int32_t size, uint8_t* at, int depth) {
  luaL_checkstack(L, 8, "values nested too deeply");
  if (depth > kMaxDepth) luaL_error(L, "values nested more than %d levels deep", kMaxDepth);
  if (!st || !ObjPtrOk(st)) luaL_error(L, "this struct type cannot be read");
  if (!CanAccess((uintptr_t)at, size, false)) luaL_error(L, "this struct is not readable");
  std::vector<uintptr_t> members = MembersOf(st);
  lua_createtable(L, 0, (int)members.size());
  for (uintptr_t p : members) {
    Spend(L);
    Info mi = InfoOf(p);
    if ((int64_t)mi.off < 0 || (int64_t)mi.off + (int64_t)mi.esize * mi.dim > size) luaL_error(L, "the memory layout of %s does not match", NameOf(st).c_str());
    if (mi.dim == 1) PushTyped(L, mi, at + mi.off, nullptr, depth + 1);
    else {
      lua_createtable(L, mi.dim, 0);
      for (int i = 0; i < mi.dim; i++) { PushTyped(L, mi, at + mi.off + (size_t)i * mi.esize, nullptr, depth + 1); lua_rawseti(L, -2, i + 1); }
    }
    lua_setfield(L, -2, NameOf(p).c_str());
  }
}
static void ArrayToTable(lua_State* L, const Info& arr, uint8_t* hdr, int depth) {
  luaL_checkstack(L, 8, "values nested too deeply");
  if (depth > kMaxDepth) luaL_error(L, "values nested more than %d levels deep", kMaxDepth);
  Info ii = InnerInfo(L, arr);
  Arr a; ArrLoad(L, hdr, ii.esize, a, false);
  Spend(L, a.num);
  lua_createtable(L, a.num, 0);
  for (int32_t i = 0; i < a.num; i++) { PushTyped(L, ii, a.data + (size_t)i * ii.esize, nullptr, depth + 1); lua_rawseti(L, -2, i + 1); }
}
// Pushes the value at `at`. loc != null: struct and list values become live handles (loc leads to this value);
// loc == null: they become Lua tables copied out of the engine's memory.
static void PushTyped(lua_State* L, const Info& mi, uint8_t* at, const Loc* loc, int depth) {
  switch (mi.kind) {
    case Kind::Int: case Kind::Float: case Kind::Byte: case Kind::Bool: case Kind::Name:
      PushValue(L, mi.prop, at); return;
    case Kind::Object: case Kind::Class: case Kind::Component: case Kind::Interface: {
      uintptr_t a; memcpy(&a, at, sizeof a);
      if (!ObjPtrOk(a)) lua_pushnil(L); else PushObj(L, a);
      return;
    }
    case Kind::Str: {
      std::string s;
      if (!ReadText(at, s)) luaL_error(L, "this text value looks damaged");
      lua_pushlstring(L, s.data(), s.size());
      return;
    }
    case Kind::Struct: {
      if (!mi.extra) luaL_error(L, "this struct type cannot be read");
      if (VecLike(mi.extra)) { PushValue(L, mi.prop, at); return; } // plain table, as ever
      if (!ObjPtrOk(mi.extra)) luaL_error(L, "this struct type cannot be read");
      if (loc) NewProxy(L, *loc, STRUCT_MT); else StructToTable(L, mi.extra, mi.esize, at, depth);
      return;
    }
    case Kind::Array:
      if (loc) NewProxy(L, *loc, ARRAY_MT); else ArrayToTable(L, mi, at, depth);
      return;
    default: lua_pushnil(L); return;
  }
}

// ---- writing
static void Assign(lua_State* L, const Info& mi, uint8_t* at, int v, int depth, bool dry);
static void RawCopyValue(lua_State* L, const Info& mi, uint8_t* dst, const uint8_t* src, int depth, bool dry);

// one scalar; `dry` checks the Lua value and changes nothing
static void AssignScalar(lua_State* L, uintptr_t prop, uint8_t* at, int v, bool dry) {
  switch (KindOfClass(ClassOf(prop))) {   // the common numbers need no class name (a copy of a string per call was most of the cost of a forge.call argument)
    case Kind::Int: { int32_t x = (int32_t)luaL_checkinteger(L, v); if (!dry) memcpy(at, &x, 4); return; }
    case Kind::Float: { float x = (float)luaL_checknumber(L, v); if (!dry) memcpy(at, &x, 4); return; }
    case Kind::Byte: { uint8_t x = (uint8_t)luaL_checkinteger(L, v); if (!dry) *at = x; return; }
    case Kind::Bool: { uint32_t mask = *(uint32_t*)(prop + L::PropExtra); bool on = lua_toboolean(L, v) != 0; if (!dry) { uint32_t w; memcpy(&w, at, 4); if (on) w |= mask; else w &= ~mask; memcpy(at, &w, 4); } return; }
    default: break;
  }
  std::string type = NameOf(ClassOf(prop));
  if (type == "IntProperty") { int32_t x = (int32_t)luaL_checkinteger(L, v); if (!dry) memcpy(at, &x, 4); }
  else if (type == "FloatProperty") { float x = (float)luaL_checknumber(L, v); if (!dry) memcpy(at, &x, 4); }
  else if (type == "ByteProperty") { uint8_t x = (uint8_t)luaL_checkinteger(L, v); if (!dry) *at = x; }
  else if (type == "BoolProperty") {
    uint32_t mask = *(uint32_t*)(prop + L::PropExtra);
    bool on = lua_toboolean(L, v) != 0;
    if (!dry) { uint32_t w; memcpy(&w, at, 4); if (on) w |= mask; else w &= ~mask; memcpy(at, &w, 4); }
  } else if (type == "NameProperty") {
    Reflection* r = refl;
    auto it = r->nameIndex.find(Lower(luaL_checkstring(L, v)));
    if (it == r->nameIndex.end()) luaL_error(L, "the game has no name \"%s\"", lua_tostring(L, v));
    if (!dry) { int32_t x[2] = {it->second, 0}; memcpy(at, x, 8); }
  } else if (type == "ObjectProperty" || type == "ClassProperty" || type == "ComponentProperty") {
    uintptr_t target = lua_isnil(L, v) ? 0 : CheckObj(L, v);
    if (target && type == "ClassProperty" && NameOf(ClassOf(target)) != "Class") luaL_error(L, "this property takes a class");
    if (target && type != "ClassProperty") {
      uintptr_t want = P(prop + L::PropExtra); // PropertyClass
      bool ok = false;
      for (uintptr_t c = ClassOf(target); c && !ok; c = SuperOf(c)) ok = c == want;
      if (want && !ok) luaL_error(L, "this property takes a %s", NameOf(want).c_str());
    }
    if (!dry) memcpy(at, &target, sizeof target);
  } else if (type == "StrProperty") {
    // Strings must come from the engine's allocator: the engine frees them.
    std::string s = luaL_checkstring(L, v);
    if (dry) return;
    int n = MultiByteToWideChar(CP_UTF8, 0, s.c_str(), -1, nullptr, 0);
    auto* w = (wchar_t*)EngineMalloc(n * sizeof(wchar_t));
    if (!w) luaL_error(L, "text values cannot be set on this game build");
    MultiByteToWideChar(CP_UTF8, 0, s.c_str(), -1, w, n);
    memcpy(at, &w, sizeof w); memcpy(at + L::ArrNum, &n, 4); memcpy(at + L::ArrNum + 4, &n, 4);
  } else luaL_error(L, "%s values cannot be set yet", type.c_str());
}
// Vector {x,y,z}, Rotator {pitch,yaw,roll}, LinearColor {r,g,b,a}: lenient tables, as ever
static void AssignVecLike(lua_State* L, int which, uint8_t* at, int v, bool dry) {
  luaL_checktype(L, v, LUA_TTABLE);
  if (dry) return;
  auto field = [&](const char* k, auto apply) { lua_getfield(L, v, k); if (!lua_isnil(L, -1)) apply(); lua_pop(L, 1); };
  if (which == 1) { const char* k[] = {"x", "y", "z"}; for (int i = 0; i < 3; i++) field(k[i], [&] { ((float*)at)[i] = (float)lua_tonumber(L, -1); }); }
  else if (which == 2) { const char* k[] = {"pitch", "yaw", "roll"}; for (int i = 0; i < 3; i++) field(k[i], [&] { ((int32_t*)at)[i] = (int32_t)lua_tointeger(L, -1); }); }
  else { const char* k[] = {"r", "g", "b", "a"}; for (int i = 0; i < 4; i++) field(k[i], [&] { ((float*)at)[i] = (float)lua_tonumber(L, -1); }); }
}

// one member (a table value may fill all slots of a fixed array)
static void AssignMember(lua_State* L, const Member& m, int v, int depth, bool dry) {
  v = lua_absindex(L, v);
  if (m.info.dim > 1 && !m.hadIndex && lua_type(L, v) == LUA_TTABLE) {
    size_t n = lua_rawlen(L, v);
    if ((int64_t)n > m.info.dim) luaL_error(L, "%s holds %d item(s), got %d", NameOf(m.info.prop).c_str(), m.info.dim, (int)n);
    luaL_checkstack(L, 4, "values nested too deeply");
    for (size_t i = 0; i < n; i++) {
      lua_rawgeti(L, v, (lua_Integer)i + 1);
      Assign(L, m.info, m.at + i * m.info.esize, lua_gettop(L), depth, dry);
      lua_pop(L, 1);
    }
    return;
  }
  Assign(L, m.info, m.at, v, depth, dry);
}

static void RawCopyStruct(lua_State* L, uintptr_t st, int32_t size, uint8_t* dst, const uint8_t* src, int depth, bool dry) {
  if (depth > kMaxDepth) luaL_error(L, "values nested more than %d levels deep", kMaxDepth);
  if (!st || !ObjPtrOk(st)) luaL_error(L, "this struct type cannot be read");
  if (!CanAccess((uintptr_t)src, size, false)) luaL_error(L, "the source struct is not readable");
  if (!dry && !CanAccess((uintptr_t)dst, size, true)) luaL_error(L, "this struct is not writable");
  if (dst == src) return;
  std::vector<uintptr_t> members = MembersOf(st);
  for (uintptr_t p : members) {
    Info mi = InfoOf(p);
    if ((int64_t)mi.off < 0 || (int64_t)mi.off + (int64_t)mi.esize * mi.dim > size) luaL_error(L, "the memory layout of %s does not match", NameOf(st).c_str());
    for (int i = 0; i < mi.dim; i++) { Spend(L); RawCopyValue(L, mi, dry ? nullptr : dst + mi.off + (size_t)i * mi.esize, src + mi.off + (size_t)i * mi.esize, depth, dry); }
  }
}
static bool SameElement(const Info& a, const Info& b) { return a.kind == b.kind && a.esize == b.esize && (a.kind != Kind::Struct || a.extra == b.extra); }
// dst list := deep copy of src list (every nested text and list gets its own engine memory)
static void RawCopyArray(lua_State* L, const Info& di, uint8_t* dstHdr, const Info& si, uint8_t* srcHdr, int depth, bool dry) {
  if (depth > kMaxDepth) luaL_error(L, "values nested more than %d levels deep", kMaxDepth);
  if (!SameElement(di, si)) luaL_error(L, "these lists hold different kinds of items");
  if (di.kind == Kind::Unknown) luaL_error(L, "lists of this item type cannot be copied");
  Arr s; ArrLoad(L, srcHdr, si.esize, s, false);
  if (dry || dstHdr == srcHdr) return;
  Arr d; ArrLoad(L, dstHdr, di.esize, d, true);
  if (s.num > 0) { if (frameMem) ArrFresh(L, d, s.num); else ArrReserve(L, d, s.num); } // may move d's buffer; s's buffer is untouched
  if (s.num > 0) {
    if (!CanAccess((uintptr_t)d.data, (size_t)s.num * di.esize, true)) luaL_error(L, "the memory of this list is not writable");
    memset(d.data, 0, (size_t)s.num * di.esize); // old items' nested memory is left alone (leaked, never freed)
  }
  d.num = s.num; ArrStore(d);
  for (int32_t i = 0; i < s.num; i++) { Spend(L); RawCopyValue(L, di, d.data + (size_t)i * di.esize, s.data + (size_t)i * si.esize, depth, false); }
}
static void RawCopyValue(lua_State* L, const Info& mi, uint8_t* dst, const uint8_t* src, int depth, bool dry) {
  switch (mi.kind) {
    case Kind::Bool:
      if (!dry) { uint32_t d, s; memcpy(&d, dst, 4); memcpy(&s, src, 4); d = (d & ~mi.mask) | (s & mi.mask); memcpy(dst, &d, 4); }
      return;
    case Kind::Str: {
      uintptr_t sd; int32_t n;
      memcpy(&sd, src, sizeof sd); memcpy(&n, src + L::ArrNum, 4);
      if (n < 0 || n > kMaxText || (n > 0 && (!sd || !CanAccess(sd, (size_t)n * sizeof(wchar_t), false)))) luaL_error(L, "this text value looks damaged");
      if (dry) return;
      if (n == 0) { uintptr_t z = 0; int32_t zero[2] = {0, 0}; memcpy(dst, &z, sizeof z); memcpy(dst + L::ArrNum, zero, 8); return; } // old buffer left alone
      auto* w = (wchar_t*)EngineMalloc((size_t)n * sizeof(wchar_t));
      if (!w) luaL_error(L, "text values cannot be set on this game build");
      memcpy(w, (const void*)sd, (size_t)n * sizeof(wchar_t)); w[n - 1] = 0;
      memcpy(dst, &w, sizeof w); memcpy(dst + L::ArrNum, &n, 4); memcpy(dst + L::ArrNum + 4, &n, 4);
      return;
    }
    case Kind::Struct: RawCopyStruct(L, mi.extra, mi.esize, dst, src, depth + 1, dry); return;
    case Kind::Array: {
      Info ii = InnerInfo(L, mi);
      RawCopyArray(L, ii, dst, ii, (uint8_t*)src, depth + 1, dry); // same element type: both sides share this property
      return;
    }
    case Kind::Int: case Kind::Float: case Kind::Byte: case Kind::Name: case Kind::Object: case Kind::Class:
    case Kind::Component: case Kind::Interface: case Kind::Pod:
      if (!dry) memcpy(dst, src, (size_t)mi.esize);
      return;
    default: luaL_error(L, "%s values cannot be copied", NameOf(ClassOf(mi.prop)).c_str());
  }
}

// a Lua table or another handle of the same struct type -> the struct at `at`
static void AssignStruct(lua_State* L, const Info& mi, uint8_t* at, int v, int depth, bool dry) {
  uintptr_t st = mi.extra;
  if (!st) luaL_error(L, "this struct type cannot be written");
  int vec = VecLike(st); // Vector, Rotator and LinearColor keep the old, unchecked path
  if (!vec && !ObjPtrOk(st)) luaL_error(L, "this struct type cannot be written");
  v = lua_absindex(L, v);
  Loc* src = (Loc*)luaL_testudata(L, v, STRUCT_MT);
  Spot t{};
  if (src) { t = Resolve(L, *src); if (t.info.kind != Kind::Struct) luaL_error(L, "this struct handle is no longer valid"); }
  if (vec) {
    if (src) {
      if (t.info.extra != st) luaL_error(L, "expected a %s but got a different struct", NameOf(st).c_str());
      PushValue(L, t.info.prop, t.at); lua_replace(L, v); // the handle's plain table form
    }
    AssignVecLike(L, vec, at, v, dry);
    return;
  }
  if (!dry && !CanAccess((uintptr_t)at, mi.esize, true)) luaL_error(L, "this struct is not writable");
  if (src) {
    if (t.info.extra != st) luaL_error(L, "expected a %s but got a different struct", NameOf(st).c_str());
    RawCopyStruct(L, st, mi.esize, at, t.at, depth + 1, dry);
    return;
  }
  if (lua_type(L, v) != LUA_TTABLE) luaL_error(L, "expected a table or a %s handle", NameOf(st).c_str());
  luaL_checkstack(L, 8, "values nested too deeply");
  lua_pushnil(L);
  while (lua_next(L, v)) {
    if (lua_type(L, -2) != LUA_TSTRING) luaL_error(L, "%s: members are named, got a %s key", NameOf(st).c_str(), luaL_typename(L, -2));
    Spend(L);
    Member m = FindMember(L, st, mi.esize, at, lua_tostring(L, -2));
    AssignMember(L, m, lua_gettop(L), depth + 1, dry);
    lua_pop(L, 1);
  }
}
// a Lua sequence or another list handle -> the list at `hdr` (whole content replaced)
static void AssignArray(lua_State* L, const Info& mi, uint8_t* hdr, int v, int depth, bool dry) {
  Info ii = InnerInfo(L, mi);
  v = lua_absindex(L, v);
  if (Loc* src = (Loc*)luaL_testudata(L, v, ARRAY_MT)) {
    Spot t = Resolve(L, *src);
    if (t.info.kind != Kind::Array || t.elem) luaL_error(L, "this list handle is no longer valid");
    RawCopyArray(L, ii, hdr, InnerInfo(L, t.info), t.at, depth + 1, dry);
    return;
  }
  luaL_checktype(L, v, LUA_TTABLE);
  size_t n = lua_rawlen(L, v);
  if (n > (size_t)kMaxArray) luaL_error(L, "lists are limited to %d items", kMaxArray);
  luaL_checkstack(L, 6, "values nested too deeply");
  if (dry) {
    for (size_t i = 0; i < n; i++) { Spend(L); lua_rawgeti(L, v, (lua_Integer)i + 1); Assign(L, ii, nullptr, lua_gettop(L), depth + 1, true); lua_pop(L, 1); }
    return;
  }
  Arr a; ArrLoad(L, hdr, ii.esize, a, true);
  if (n > 0) { if (frameMem) ArrFresh(L, a, (int32_t)n); else ArrReserve(L, a, (int32_t)n); }
  if (n > 0) {
    if (!CanAccess((uintptr_t)a.data, n * ii.esize, true)) luaL_error(L, "the memory of this list is not writable");
    memset(a.data, 0, n * ii.esize); // old items' nested memory is left alone (leaked, never freed)
  }
  a.num = (int32_t)n; ArrStore(a);
  for (size_t i = 0; i < n; i++) { Spend(L); lua_rawgeti(L, v, (lua_Integer)i + 1); Assign(L, ii, a.data + i * ii.esize, lua_gettop(L), depth + 1, false); lua_pop(L, 1); }
}
static void Assign(lua_State* L, const Info& mi, uint8_t* at, int v, int depth, bool dry) {
  if (depth > kMaxDepth) luaL_error(L, "values nested more than %d levels deep", kMaxDepth);
  switch (mi.kind) {
    case Kind::Struct: AssignStruct(L, mi, at, v, depth, dry); break;
    case Kind::Array: AssignArray(L, mi, at, v, depth, dry); break;
    default: AssignScalar(L, mi.prop, at, v, dry);
  }
}

// frame: `at` is in a call frame (not in an object): lists there are replaced, never resized in place
static void SetValue(lua_State* L, uintptr_t prop, uint8_t* at, int v, bool frame = false) {
  Info mi = InfoOf(prop);
  if (!structsOn && (mi.kind == Kind::Array || (mi.kind == Kind::Struct && !(mi.extra && VecLike(mi.extra))))) { // as before the feature existed
    if (mi.kind == Kind::Struct) { luaL_checktype(L, v, LUA_TTABLE); luaL_error(L, "%s values cannot be set yet", NameOf(mi.extra).c_str()); }
    luaL_error(L, "ArrayProperty values cannot be set yet");
  }
  if (mi.kind == Kind::Struct || mi.kind == Kind::Array) {
    FreshBudget();
    Assign(L, mi, at, v, 0, true);   // check everything first, so a bad value changes nothing
    frameMem = frame;
    Assign(L, mi, at, v, 0, false);
    frameMem = false;
  } else AssignScalar(L, prop, at, v, false);
}

// "Name" or "Name[2]" inside owner's layout at base
// property lookups are remembered per (class, name as written): the class chain walk and the lower-casing were most of the cost of obj:get (6 us)
struct PropHit { uintptr_t prop; int dim, size, off; };
static uint8_t* Locate(lua_State* L, uintptr_t owner, uint8_t* base, int keyIndex, uintptr_t* propOut, int* indexOut = nullptr) {
  static Reflection* hitRefl = nullptr;
  static std::unordered_map<uintptr_t, std::unordered_map<std::string, PropHit>> hits;
  if (hitRefl != refl) { hits.clear(); hitRefl = refl; }
  size_t klen; const char* kraw = luaL_checklstring(L, keyIndex, &klen);
  auto& byName = hits[owner];
  auto hit = byName.find(std::string(kraw, klen));
  if (hit != byName.end()) { *propOut = hit->second.prop; if (indexOut) *indexOut = 0; return base + hit->second.off; }
  std::string key = Lower(kraw);
  int index = 0;
  if (size_t b = key.find('['); b != std::string::npos) { index = atoi(key.c_str() + b + 1); key.resize(b); }
  uintptr_t prop = FindProp(owner, key);
  if (!prop) luaL_error(L, "no property \"%s\" here", lua_tostring(L, keyIndex));
  int dim = *(int32_t*)(prop + L::ArrayDim), size = *(int32_t*)(prop + L::ElementSize);
  if (index < 0 || index >= dim) luaL_error(L, "index %d out of range (0 to %d)", index, dim - 1);
  *propOut = prop;
  if (indexOut) *indexOut = index;
  if (!strchr(kraw, '[') && dim >= 1 && byName.size() < 4096) byName[std::string(kraw, klen)] = { prop, dim, size, *(int32_t*)(prop + L::PropOffset) };
  return base + *(int32_t*)(prop + L::PropOffset) + index * size;
}

// ---- live handles for structs
static uintptr_t TypeOfLast(const Loc& l, bool* isListHandle) { // for tostring; never raises
  if (l.n == 0 || !ObjAlive(&l.root) || !ObjAlive(&l.st[l.n - 1].prop)) return 0;
  const Step& s = l.st[l.n - 1];
  Info pi = InfoOf(s.prop.a);
  *isListHandle = pi.kind == Kind::Array && !s.elem;
  if (pi.kind == Kind::Array) {
    uintptr_t in = pi.extra;
    if (!in || !ObjPtrOk(in)) return 0;
    if (!s.elem) return in; // the list's item property
    Info ii = InfoOf(in);
    return ii.kind == Kind::Struct && ii.extra && ObjPtrOk(ii.extra) ? ii.extra : 0;
  }
  return pi.kind == Kind::Struct && pi.extra && ObjPtrOk(pi.extra) ? pi.extra : 0;
}
static std::string TypeLabel(const Loc& l) {
  bool listHandle = false;
  uintptr_t t = TypeOfLast(l, &listHandle);
  if (!t) return "?";
  if (!listHandle) return NameOf(t);
  Info ii = InfoOf(t); // the item property
  if (ii.kind == Kind::Struct && ii.extra && ObjPtrOk(ii.extra)) return NameOf(ii.extra);
  std::string n = NameOf(ClassOf(t));
  if (n.size() > 8 && n.compare(n.size() - 8, 8, "Property") == 0) n.resize(n.size() - 8);
  return n;
}
struct StructCtx { Loc* loc; Spot t; };
static StructCtx CheckStruct(lua_State* L) {
  StructCtx c;
  c.loc = (Loc*)luaL_checkudata(L, 1, STRUCT_MT);
  FreshBudget();
  c.t = Resolve(L, *c.loc);
  if (c.t.info.kind != Kind::Struct || !c.t.info.extra || !ObjPtrOk(c.t.info.extra)) luaL_error(L, "this struct handle is no longer valid");
  return c;
}
// the member as a Lua value: struct and list members become live handles (forceHandle: Vector and friends too)
static void PushMember(lua_State* L, const Loc& parent, const Member& m, bool forceHandle) {
  bool vec = m.info.kind == Kind::Struct && m.info.extra && ObjPtrOk(m.info.extra) && VecLike(m.info.extra);
  if (m.info.kind == Kind::Array || (m.info.kind == Kind::Struct && (!vec || forceHandle))) {
    Loc c = Extend(L, parent, m.info.prop, m.index, false);
    if (forceHandle && m.info.kind == Kind::Struct) NewProxy(L, c, STRUCT_MT); else PushTyped(L, m.info, m.at, &c, 0);
  } else PushTyped(L, m.info, m.at, nullptr, 0);
}
static int st_get(lua_State* L) {
  StructCtx c = CheckStruct(L);
  Member m = FindMember(L, c.t.info.extra, c.t.info.esize, c.t.at, luaL_checkstring(L, 2));
  PushMember(L, *c.loc, m, false);
  return 1;
}
static int st_set(lua_State* L) {
  StructCtx c = CheckStruct(L);
  Member m = FindMember(L, c.t.info.extra, c.t.info.esize, c.t.at, luaL_checkstring(L, 2));
  luaL_checkany(L, 3);
  if (!CanAccess((uintptr_t)m.at, (size_t)m.info.esize * (m.hadIndex ? 1 : m.info.dim), true)) luaL_error(L, "this value is not writable");
  AssignMember(L, m, 3, 0, true);
  AssignMember(L, m, 3, 0, false);
  return 0;
}
static int st_members(lua_State* L) {
  StructCtx c = CheckStruct(L);
  std::vector<uintptr_t> ms = MembersOf(c.t.info.extra);
  lua_createtable(L, (int)ms.size(), 0);
  for (size_t i = 0; i < ms.size(); i++) { lua_pushstring(L, NameOf(ms[i]).c_str()); lua_rawseti(L, -2, (lua_Integer)i + 1); }
  return 1;
}
static int st_as(lua_State* L, Kind want, const char* what) { // :array("Member") / :struct("Member")
  StructCtx c = CheckStruct(L);
  Member m = FindMember(L, c.t.info.extra, c.t.info.esize, c.t.at, luaL_checkstring(L, 2));
  if (m.info.kind != want) luaL_error(L, "%s is not %s", lua_tostring(L, 2), what);
  PushMember(L, *c.loc, m, true);
  return 1;
}
static int st_array(lua_State* L) { return st_as(L, Kind::Array, "a list"); }
static int st_struct(lua_State* L) { return st_as(L, Kind::Struct, "a struct"); }
static int st_tostring(lua_State* L) {
  Loc* l = (Loc*)luaL_checkudata(L, 1, STRUCT_MT);
  lua_pushfstring(L, "Struct<%s>", TypeLabel(*l).c_str());
  return 1;
}
static int st_index(lua_State* L) { // methods first, then members: entry.MaxWaveOverride
  if (lua_type(L, 2) == LUA_TSTRING) { lua_pushvalue(L, 2); lua_rawget(L, lua_upvalueindex(1)); if (!lua_isnil(L, -1)) return 1; lua_pop(L, 1); }
  return st_get(L);
}
static int st_eq(lua_State* L) { // two handles are equal when they lead to the same place
  Loc* a = (Loc*)luaL_testudata(L, 1, STRUCT_MT); Loc* b = (Loc*)luaL_testudata(L, 2, STRUCT_MT);
  bool same = a && b && a->n == b->n && a->root.a == b->root.a && a->root.slot == b->root.slot;
  for (int i = 0; same && i < a->n; i++) same = a->st[i].prop.a == b->st[i].prop.a && a->st[i].index == b->st[i].index && a->st[i].elem == b->st[i].elem;
  lua_pushboolean(L, same);
  return 1;
}

// ---- live handles for lists
struct ArrayCtx { Loc* loc; Spot t; Info ii; Arr a; };
static ArrayCtx CheckArray(lua_State* L, bool write) {
  ArrayCtx c;
  c.loc = (Loc*)luaL_checkudata(L, 1, ARRAY_MT);
  FreshBudget();
  c.t = Resolve(L, *c.loc);
  if (c.t.info.kind != Kind::Array || c.t.elem) luaL_error(L, "this list handle is no longer valid");
  c.ii = InnerInfo(L, c.t.info);
  ArrLoad(L, c.t.at, c.ii.esize, c.a, write);
  return c;
}
// item i0 (0-based) as a Lua value: struct items are live handles
static void PushItem(lua_State* L, ArrayCtx& c, int32_t i0) {
  uint8_t* at = c.a.data + (size_t)i0 * c.ii.esize;
  if (c.ii.kind == Kind::Struct && c.ii.extra && ObjPtrOk(c.ii.extra) && !VecLike(c.ii.extra)) {
    Loc el = Extend(L, *c.loc, c.t.info.prop, i0, true);
    PushTyped(L, c.ii, at, &el, 0);
  } else PushTyped(L, c.ii, at, nullptr, 0);
}
static int32_t CheckIndex(lua_State* L, int arg, int32_t lo, int32_t hi, const char* what) { // 1-based
  lua_Integer i = luaL_checkinteger(L, arg);
  if (i < lo || i > hi) luaL_error(L, "%s %I is out of range (%d to %d)", what, (lua_Integer)i, lo, hi);
  return (int32_t)i;
}
static int ar_len(lua_State* L) { ArrayCtx c = CheckArray(L, false); lua_pushinteger(L, c.a.num); return 1; }
static int ar_get(lua_State* L) {
  ArrayCtx c = CheckArray(L, false);
  int32_t i = CheckIndex(L, 2, 1, c.a.num, "index");
  PushItem(L, c, i - 1);
  return 1;
}
static int ar_set(lua_State* L) {
  ArrayCtx c = CheckArray(L, true);
  int32_t i = CheckIndex(L, 2, 1, c.a.num, "index");
  luaL_checkany(L, 3);
  uint8_t* at = c.a.data + (size_t)(i - 1) * c.ii.esize;
  Assign(L, c.ii, nullptr, 3, 0, true);
  Assign(L, c.ii, at, 3, 0, false);
  return 0;
}
// shared by add/insert: append a zeroed item, fill it from argument `arg` when given, then (insert) rotate it into
// place. Filling happens before anything moves, so a handle to another item of this list in `arg` still means
// the item the caller saw.
static void OpenSlot(lua_State* L, ArrayCtx& c, int32_t i0, int arg) {
  bool given = lua_gettop(L) >= arg;
  if (given) Assign(L, c.ii, nullptr, arg, 0, true);
  else if (c.ii.kind != Kind::Struct) luaL_error(L, "a value is needed");
  if (c.a.num >= kMaxArray) luaL_error(L, "lists are limited to %d items", kMaxArray);
  int32_t old = c.a.num;
  ArrReserve(L, c.a, old + 1);
  if (!CanAccess((uintptr_t)c.a.data, (size_t)(old + 1) * c.ii.esize, true)) luaL_error(L, "the memory of this list is not writable");
  uint8_t* slot = c.a.data + (size_t)old * c.ii.esize;
  memset(slot, 0, c.ii.esize);
  c.a.num = old + 1; ArrStore(c.a);
  if (given) Assign(L, c.ii, slot, arg, 0, false);
  if (i0 < old) { // move the new item down to i0 (a pure move: nobody owns anything twice)
    std::vector<uint8_t> item(slot, slot + c.ii.esize);
    uint8_t* at = c.a.data + (size_t)i0 * c.ii.esize;
    memmove(at + c.ii.esize, at, (size_t)(old - i0) * c.ii.esize);
    memcpy(at, item.data(), c.ii.esize);
  }
}
static int ar_add(lua_State* L) {
  ArrayCtx c = CheckArray(L, true);
  OpenSlot(L, c, c.a.num, 2);
  lua_pushinteger(L, c.a.num);
  return 1;
}
static int ar_insert(lua_State* L) {
  ArrayCtx c = CheckArray(L, true);
  int32_t i = CheckIndex(L, 2, 1, c.a.num + 1, "index");
  OpenSlot(L, c, i - 1, 3);
  return 0;
}
static int ar_remove(lua_State* L) {
  ArrayCtx c = CheckArray(L, true);
  int32_t i = CheckIndex(L, 2, 1, c.a.num, "index");
  int32_t count = lua_isnoneornil(L, 3) ? 1 : CheckIndex(L, 3, 1, c.a.num - i + 1, "count");
  uint8_t* slot = c.a.data + (size_t)(i - 1) * c.ii.esize;
  // the removed items' own text/lists are left allocated (leaked, never freed)
  memmove(slot, slot + (size_t)count * c.ii.esize, (size_t)(c.a.num - (i - 1) - count) * c.ii.esize);
  c.a.num -= count; ArrStore(c.a);
  return 0;
}
static int ar_clear(lua_State* L) { ArrayCtx c = CheckArray(L, true); c.a.num = 0; ArrStore(c.a); return 0; }
static int ar_resize(lua_State* L) {
  ArrayCtx c = CheckArray(L, true);
  lua_Integer n = luaL_checkinteger(L, 2);
  if (n < 0 || n > kMaxArray) luaL_error(L, "lists hold 0 to %d items", kMaxArray);
  ArrSetNum(L, c.a, (int32_t)n);
  return 0;
}
static int ar_list(lua_State* L) {
  ArrayCtx c = CheckArray(L, false);
  luaL_checkstack(L, 8, "values nested too deeply");
  Spend(L, c.a.num);
  lua_createtable(L, c.a.num, 0);
  for (int32_t i = 0; i < c.a.num; i++) { PushItem(L, c, i); lua_rawseti(L, -2, i + 1); }
  return 1;
}
static int ar_tostring(lua_State* L) {
  Loc* l = (Loc*)luaL_checkudata(L, 1, ARRAY_MT);
  lua_pushfstring(L, "Array<%s>", TypeLabel(*l).c_str());
  return 1;
}
static bool IntKey(lua_State* L, int i, lua_Integer* out) { int ok = 0; *out = lua_tointegerx(L, i, &ok); return ok && lua_type(L, i) == LUA_TNUMBER; }
static int ar_index(lua_State* L) {
  lua_Integer k;
  if (IntKey(L, 2, &k)) {
    ArrayCtx c = CheckArray(L, false);
    if (k < 1 || k > c.a.num) { lua_pushnil(L); return 1; } // so ipairs ends
    PushItem(L, c, (int32_t)k - 1);
    return 1;
  }
  if (lua_type(L, 2) == LUA_TSTRING) { lua_pushvalue(L, 2); lua_rawget(L, lua_upvalueindex(1)); return 1; }
  lua_pushnil(L);
  return 1;
}
static int ar_newindex(lua_State* L) {
  lua_Integer k;
  if (!IntKey(L, 2, &k)) luaL_error(L, "lists are indexed by number (1 to #list + 1)");
  ArrayCtx c = CheckArray(L, true);
  if (k == (lua_Integer)c.a.num + 1) { OpenSlot(L, c, c.a.num, 3); return 0; } // list[#list + 1] = v appends
  if (k < 1 || k > c.a.num) luaL_error(L, "index %I is out of range (1 to %d)", (lua_Integer)k, c.a.num + 1);
  luaL_checkany(L, 3);
  uint8_t* at = c.a.data + (size_t)(k - 1) * c.ii.esize;
  Assign(L, c.ii, nullptr, 3, 0, true);
  Assign(L, c.ii, at, 3, 0, false);
  return 0;
}

// obj:list("Prop") -> table of the items (struct items are live handles)
static int PushList(lua_State* L, uintptr_t owner, uintptr_t prop, int index) {
  Info mi = InfoOf(prop);
  if (mi.kind != Kind::Array) luaL_error(L, "not a list");
  FreshBudget();
  Loc loc = Extend(L, RootLoc(owner), prop, index, false);
  Spot t = Resolve(L, loc);
  Info ii = InnerInfo(L, t.info);
  Arr a; ArrLoad(L, t.at, ii.esize, a, false);
  ArrayCtx c{&loc, t, ii, a};
  Spend(L, a.num);
  lua_createtable(L, a.num, 0);
  for (int32_t i = 0; i < a.num; i++) { PushItem(L, c, i); lua_rawseti(L, -2, i + 1); }
  return 1;
}

// ---- object methods
static int obj_get(lua_State* L) {
  uintptr_t o = CheckObj(L, 1), p; int idx; uint8_t* at = Locate(L, ClassOf(o), (uint8_t*)o, 2, &p, &idx);
  Info mi = InfoOf(p);
  if (structsOn && mi.kind == Kind::Struct && mi.extra && !VecLike(mi.extra)) { // any struct but Vector/Rotator/LinearColor: a live handle
    NewProxy(L, Extend(L, RootLoc(o), p, idx, false), STRUCT_MT);
    return 1;
  }
  return PushValue(L, p, at);
}
static int obj_set(lua_State* L) { uintptr_t o = CheckObj(L, 1), p; uint8_t* at = Locate(L, ClassOf(o), (uint8_t*)o, 2, &p); SetValue(L, p, at, 3); return 0; }
// the list reader of before structs and lists existed (used while Structs=0)
static int PushListLegacy(lua_State* L, uintptr_t prop, uint8_t* at) {
  if (NameOf(ClassOf(prop)) != "ArrayProperty") luaL_error(L, "not a list");
  uintptr_t inner = P(prop + L::PropExtra);
  uint8_t* data = (uint8_t*)P((uintptr_t)at); int count = *(int32_t*)(at + L::ArrNum), size = *(int32_t*)(inner + L::ElementSize);
  lua_createtable(L, count > 0 ? count : 0, 0);
  for (int i = 0; data && i < count && i < 100000; i++) { PushValue(L, inner, data + i * size); lua_rawseti(L, -2, i + 1); }
  return 1;
}
static int obj_list(lua_State* L) {
  uintptr_t o = CheckObj(L, 1), p; int idx; uint8_t* at = Locate(L, ClassOf(o), (uint8_t*)o, 2, &p, &idx);
  return structsOn ? PushList(L, o, p, idx) : PushListLegacy(L, p, at);
}
static int obj_as(lua_State* L, Kind want, const char* what) { // obj:array("Prop") / obj:struct("Prop"): live handles
  RequireStructs(L);
  uintptr_t o = CheckObj(L, 1), p; int idx; Locate(L, ClassOf(o), (uint8_t*)o, 2, &p, &idx);
  if (InfoOf(p).kind != want) luaL_error(L, "%s is not %s", lua_tostring(L, 2), what);
  NewProxy(L, Extend(L, RootLoc(o), p, idx, false), want == Kind::Array ? ARRAY_MT : STRUCT_MT);
  return 1;
}
static int obj_array(lua_State* L) { return obj_as(L, Kind::Array, "a list"); }
static int obj_struct(lua_State* L) { return obj_as(L, Kind::Struct, "a struct"); }
static int obj_isa(lua_State* L) { uintptr_t o = CheckObj(L, 1); lua_pushboolean(L, IsAny(o, ClassesNamed(Lower(luaL_checkstring(L, 2))))); return 1; }
static int obj_name(lua_State* L) { lua_pushstring(L, NameOf(CheckObj(L, 1)).c_str()); return 1; }
static int obj_class(lua_State* L) { lua_pushstring(L, NameOf(ClassOf(CheckObj(L, 1))).c_str()); return 1; }
// obj:id(): the object's address as an integer. Two live objects of one class can have the same path (every player controller and every pawn
// in a multiplayer game print as "<Level>.TheWorld.PersistentLevel.DunDefPlayerController"), so path() cannot tell them apart; id() can (valid while the object lives).
static int obj_id(lua_State* L) { lua_pushinteger(L, (lua_Integer)CheckObj(L, 1)); return 1; }
static int obj_path(lua_State* L) { lua_pushstring(L, PathOf(CheckObj(L, 1)).c_str()); return 1; }
static int obj_eq(lua_State* L) {
  auto* a = (ObjRef*)luaL_testudata(L, 1, OBJ); auto* b = (ObjRef*)luaL_testudata(L, 2, OBJ);
  lua_pushboolean(L, a && b && a->a == b->a);
  return 1;
}
static int obj_str(lua_State* L) { uintptr_t a = CheckObj(L, 1); lua_pushfstring(L, "%s'%s'", NameOf(ClassOf(a)).c_str(), PathOf(a).c_str()); return 1; }

// ---- call methods (valid only inside the hook callback)
static Call* CheckCall(lua_State* L) {
  Call** c = (Call**)luaL_checkudata(L, 1, CALL);
  if (!*c) luaL_error(L, "a call can only be used inside its hook");
  return *c;
}
static int call_get(lua_State* L) {
  Call* c = CheckCall(L); uintptr_t p; uint8_t* at = Locate(L, c->fn, c->locals, 2, &p);
  Info mi = InfoOf(p);
  if (structsOn && mi.kind == Kind::Struct && mi.extra && !VecLike(mi.extra)) { FreshBudget(); PushTyped(L, mi, at, nullptr, 0); return 1; } // a copy: the frame is temporary
  return PushValue(L, p, at);
}
static int call_list(lua_State* L) { // a copy of a list argument as a table (the frame is temporary)
  RequireStructs(L);
  Call* c = CheckCall(L); uintptr_t p; uint8_t* at = Locate(L, c->fn, c->locals, 2, &p);
  Info mi = InfoOf(p);
  if (mi.kind != Kind::Array) luaL_error(L, "not a list");
  FreshBudget(); PushTyped(L, mi, at, nullptr, 0);
  return 1;
}
static int call_set(lua_State* L) { Call* c = CheckCall(L); uintptr_t p; uint8_t* at = Locate(L, c->fn, c->locals, 2, &p); SetValue(L, p, at, 3, true); return 0; }
// call:block() stops the original; call:block(true) / call:block(false) / call:block(n) also sets the value it returns
// (for a function whose result is a bool or an int), e.g. Console.InputKey returning true = "I handled that key".
static int call_block(lua_State* L) {
  Call* c = CheckCall(L);
  c->blocked = true;
  if (lua_type(L, 2) == LUA_TBOOLEAN) { c->hasRet = true; c->ret = lua_toboolean(L, 2) ? 1 : 0; }
  else if (lua_type(L, 2) == LUA_TNUMBER) { c->hasRet = true; c->ret = (uint32_t)(int32_t)lua_tointeger(L, 2); }
  return 0;
}
static int call_self(lua_State* L) { PushObj(L, CheckCall(L)->self); return 1; }
static int call_name(lua_State* L) { Call* c = CheckCall(L); lua_pushstring(L, (NameOf(P(c->fn + L::Outer)) + "." + NameOf(c->fn)).c_str()); return 1; }

// ---- forge.*
static int f_log(lua_State* L) {
  std::string s;
  for (int i = 1, n = lua_gettop(L); i <= n; i++) { if (i > 1) s += " "; s += luaL_tolstring(L, i, nullptr); lua_pop(L, 1); }
  if (bridgeOut) *bridgeOut += s + "\n";
  else Log("[%s] %s", currentMod.c_str(), s.c_str());
  return 0;
}
static void RequireLoading(lua_State* L) {
  if (!loadingMods) luaL_error(L, "register hooks, commands and per-frame code at the top of the file, not while the game runs");
}
static int AddHook(lua_State* L, bool post) {
  RequireLoading(L);
  std::string t = Lower(luaL_checkstring(L, 1));
  luaL_checktype(L, 2, LUA_TFUNCTION);
  HookSpec s;
  size_t dot = t.rfind('.');
  s.cls = dot == std::string::npos ? "" : t.substr(0, dot);
  s.fn = dot == std::string::npos ? t : t.substr(dot + 1);
  if (s.cls == "*") s.cls.clear();
  s.post = post; s.mod = currentMod;
  lua_pushvalue(L, 2);
  s.ref = luaL_ref(L, LUA_REGISTRYINDEX);
  specs.push_back(s);
  { std::lock_guard<std::mutex> g(specLock); wanted.emplace_back(s.cls, s.fn); }
  InterlockedExchange(&wantedChanged, 1);
  return 0;
}
static int f_hook(lua_State* L) { return AddHook(L, false); }
static int f_after(lua_State* L) { return AddHook(L, true); }
static int f_command(lua_State* L) {
  RequireLoading(L);
  std::string name = Lower(luaL_checkstring(L, 1));
  luaL_checktype(L, 2, LUA_TFUNCTION);
  lua_pushvalue(L, 2);
  commands[name] = luaL_ref(L, LUA_REGISTRYINDEX);
  cmdOwner[name] = currentMod;
  return 0;
}
static int f_tick(lua_State* L) {
  RequireLoading(L);
  luaL_checktype(L, 1, LUA_TFUNCTION);
  lua_pushvalue(L, 1);
  ticks.push_back(luaL_ref(L, LUA_REGISTRYINDEX));
  tickMods.push_back(currentMod);
  return 0;
}
// every live object of a class (and its subclasses), templates excluded
// The scan is the cost of every forge.all (about 7 ms for 240000 objects); per object the expensive part was walking the class chain through game memory,
// so the answer "does this class match" is remembered per class pointer (classes never go away) for each requested name, until the reflection snapshot is replaced.
static int f_all(lua_State* L) {
  double t0 = QpcSeconds();
  const auto& classes = ClassesNamed(Lower(luaL_checkstring(L, 1)));
  lua_newtable(L);
  if (classes.empty()) return 1;
  static Reflection* memoRefl = nullptr;
  static std::unordered_map<const void*, std::unordered_map<uintptr_t, char>> memo;
  if (memoRefl != refl) { memo.clear(); memoRefl = refl; }
  auto& match = memo[&classes];
  uintptr_t objects = P(L::GObjects);
  int count = *(int32_t*)(L::GObjects + L::ArrNum), n = 0;
  uintptr_t lastCls = 0; char lastHit = 0;
  for (int i = 0; i < count; i++) {
    uintptr_t o = ((uintptr_t*)objects)[i];
    if (!o) continue;
    uintptr_t cls = ClassOf(o);
    char hit;
    if (cls == lastCls) hit = lastHit;
    else {
      auto m = match.find(cls);
      if (m == match.end()) m = match.emplace(cls, IsAny(o, classes) ? 1 : 0).first;
      hit = m->second; lastCls = cls; lastHit = hit;
    }
    if (!hit) continue;
    if (NameOf(o).rfind("Default__", 0) == 0) continue;
    if (P(o + L::Outer) && NameOf(ClassOf(P(o + L::Outer))) == "Package") continue; // archetypes
    PushObj(L, o);
    lua_rawseti(L, -2, ++n);
  }
  if (statOwner) { ModStat& st = modStats[*statOwner]; st.allCalls++; st.allMs += (QpcSeconds() - t0) * 1000.0; }
  return 1;
}
static int f_find(lua_State* L) {
  std::string want = luaL_checkstring(L, 1);
  Reflection* r = refl;
  if (r) {
    std::string last = Lower(want.substr(want.rfind('.') + 1)), lwant = Lower(want);
    // fast path: compare the object's name index (an int) instead of building a string for each of the ~240000 objects (was about 0.16 s per call)
    auto ni = r->nameAll.find(last);
    if (ni != r->nameAll.end() && r->objName.size() == r->objs.size()) {
      for (size_t i = 0; i < r->objs.size(); i++) {
        int n = r->objName[i];
        if (n < 0 || std::find(ni->second.begin(), ni->second.end(), n) == ni->second.end()) continue;
        if (Lower(PathOf(r->objs[i])) == lwant) { PushObj(L, r->objs[i]); return 1; }
      }
    }
  }
  lua_pushnil(L);
  return 1;
}

// ---- calling the game's own functions
#ifdef _WIN64
using ProcessEventFn = void(*)(void* self, uintptr_t fn, void* parms, void* result);
static void CallProcessEvent(void* self, uintptr_t fn, void* parms) { ((ProcessEventFn)L::ProcessEvent)(self, fn, parms, nullptr); }
#else
using ProcessEventFn = void(__fastcall*)(void* self, void* edx, uintptr_t fn, void* parms, void* result);
static void CallProcessEvent(void* self, uintptr_t fn, void* parms) { ((ProcessEventFn)L::ProcessEvent)(self, nullptr, fn, parms, nullptr); }
#endif
static bool canCall = false;

// The function `name` as seen from obj's class (most derived first).
static uintptr_t FindFunction(uintptr_t obj, const std::string& lowerName) {
  Reflection* r = refl;
  if (!r) return 0;
  auto it = r->functions.find(lowerName);
  if (it == r->functions.end()) return 0;
  for (uintptr_t c = ClassOf(obj); c; c = SuperOf(c))
    for (uintptr_t f : it->second) if (P(f + L::Outer) == c) return f;
  return 0;
}

// A struct or list result is copied into a Lua table (the call's memory is temporary); Vector, Rotator and
// LinearColor stay the small tables they always were.
static void PushSnap(lua_State* L, uintptr_t prop, uint8_t* at) {
  Info mi = InfoOf(prop);
  if (structsOn && ((mi.kind == Kind::Struct && mi.extra && !VecLike(mi.extra)) || mi.kind == Kind::Array)) PushTyped(L, mi, at, nullptr, 0);
  else PushValue(L, prop, at);
}
// An out parameter of struct or list type that was passed as a table or handle gets the call's result written back into it.
static void WriteBack(lua_State* L, int a, uintptr_t prop, uint8_t* at) {
  if (!structsOn) return;
  Info mi = InfoOf(prop);
  if (!((mi.kind == Kind::Struct && mi.extra && !VecLike(mi.extra)) || mi.kind == Kind::Array)) return;
  if (lua_type(L, a) == LUA_TUSERDATA) {
    if (Loc* l = (Loc*)luaL_testudata(L, a, mi.kind == Kind::Struct ? STRUCT_MT : ARRAY_MT)) {
      Spot t = Resolve(L, *l);
      if (mi.kind == Kind::Struct) RawCopyStruct(L, mi.extra, mi.esize, t.at, at, 1, false);
      else { Info ii = InnerInfo(L, mi); RawCopyArray(L, ii, t.at, ii, at, 1, false); }
    }
    return;
  }
  if (lua_type(L, a) != LUA_TTABLE) return;
  PushTyped(L, mi, at, nullptr, 0);                // the result as a fresh table, merged into the caller's table
  int fresh = lua_gettop(L);
  if (mi.kind == Kind::Array) for (lua_Unsigned i = lua_rawlen(L, a), n = lua_rawlen(L, fresh); i > n; i--) { lua_pushnil(L); lua_rawseti(L, a, (lua_Integer)i); }
  lua_pushnil(L);
  while (lua_next(L, fresh)) { lua_pushvalue(L, -2); lua_insert(L, -2); lua_rawset(L, a); }
  lua_pop(L, 1);
}

// forge.call(obj, "Function", args...) -> return value
// forge.callx(obj, "Function", args...) -> return value (nil if none), then every out parameter in order
// What a call needs to know about a game function (its parameter list, return value and size) is worked out once per function, and the function found
// for a (class, name) pair is remembered, until the reflection snapshot is replaced: this was about 10 us of every forge.call.
struct FnInfo { std::vector<std::pair<int, uintptr_t>> params; uintptr_t ret = 0; size_t size = 0; char isDraw = 0; };
static int DoCall(lua_State* L, bool extended) {
  uintptr_t obj = CheckObj(L, 1);
  size_t nlen; const char* nraw = luaL_checklstring(L, 2, &nlen);
  if (!canCall) luaL_error(L, "calling game functions is not available on this game build");
  static Reflection* infoRefl = nullptr;
  static std::unordered_map<uintptr_t, FnInfo> infos;
  static std::unordered_map<uintptr_t, std::unordered_map<std::string, uintptr_t>> byClass;
  if (infoRefl != refl) { infos.clear(); byClass.clear(); infoRefl = refl; }
  std::string name(nraw, nlen);
  auto& names = byClass[ClassOf(obj)];
  uintptr_t fn = 0;
  auto nf = names.find(name);
  if (nf != names.end()) fn = nf->second;
  else { fn = FindFunction(obj, Lower(name)); if (fn && names.size() < 2048) names[name] = fn; }
  if (!fn) luaL_error(L, "%s has no function %s", NameOf(ClassOf(obj)).c_str(), name.c_str());
  Reflection* r = refl;
  auto fi = infos.find(fn);
  if (fi == infos.end()) {
    FnInfo info;
    auto p = r->props.find(fn);
    if (p != r->props.end())
      for (auto& [n, prop] : p->second) {
        uint32_t flags = *(uint32_t*)(prop + L::PropFlags);
        if (flags & 0x400) info.ret = prop;                       // CPF_ReturnParm
        else if (flags & 0x80) info.params.push_back({*(int32_t*)(prop + L::PropOffset), prop}); // CPF_Parm
      }
    std::sort(info.params.begin(), info.params.end());
    info.size = *(uint16_t*)(fn + L::ParmsSize);
    info.isDraw = Lower(NameOf(fn)).compare(0, 4, "draw") == 0 ? 1 : 0;
    fi = infos.emplace(fn, std::move(info)).first;
  }
  const FnInfo fin = fi->second;   // a copy: a nested call may replace the caches (reflection snapshot) while this call runs
  const auto& params = fin.params; const uintptr_t ret = fin.ret;
  int given = lua_gettop(L) - 2;
  if (given > (int)params.size()) luaL_error(L, "%s takes %d argument(s)", name.c_str(), (int)params.size());
  size_t size = fin.size;
  uint8_t stackParms[320];
  std::vector<uint8_t> heapParms;
  uint8_t* parmsData = stackParms;
  if (size + 16 <= sizeof stackParms) memset(stackParms, 0, size + 16);
  else { heapParms.assign(size + 16, 0); parmsData = heapParms.data(); }
  for (int i = 0; i < given; i++)
    if (!lua_isnil(L, 3 + i)) SetValue(L, params[i].second, parmsData + params[i].first, 3 + i, true);
  lastCallFn = fn; lastCallObj = obj;
  if (statOwner && fin.isDraw) modStats[*statOwner].drawFrame++;   // a canvas draw call is counted for the mod that made it
  CallProcessEvent((void*)obj, fn, parmsData);
  luaL_checkstack(L, (int)params.size() + 8, "too many values");
  for (int i = 0; i < given; i++) // out parameters that were handed in as tables or handles get the result written back
    if (!lua_isnil(L, 3 + i) && (*(uint32_t*)(params[i].second + L::PropFlags) & 0x100)) WriteBack(L, 3 + i, params[i].second, parmsData + params[i].first);
  FreshBudget();
  int results = 0;
  if (ret) { PushSnap(L, ret, parmsData + *(int32_t*)(ret + L::PropOffset)); results++; }
  else if (extended) { lua_pushnil(L); results++; }
  if (extended)
    for (auto& pr : params)
      if (*(uint32_t*)(pr.second + L::PropFlags) & 0x100) { PushSnap(L, pr.second, parmsData + pr.first); results++; }
  return results;
}
static int f_call(lua_State* L) { return DoCall(L, false); }
static int f_callx(lua_State* L) { RequireStructs(L); return DoCall(L, true); }

static bool CallLua(int ref, int args, const char* what, const std::string* owner = nullptr, const std::string* statName = nullptr);
// ---- timers: forge.timer(seconds, fn) once, forge.every(seconds, fn) repeating, forge.cancel(id)
struct Timer { int id; double due, every; int ref; std::string mod; bool dead; };
static std::vector<Timer> timers;
static int nextTimerId = 1;
static double NowSeconds() { LARGE_INTEGER n, f; QueryPerformanceCounter(&n); QueryPerformanceFrequency(&f); return double(n.QuadPart) / double(f.QuadPart); }
static int AddTimer(lua_State* L, bool repeat) {
  double secs = luaL_checknumber(L, 1);
  luaL_checktype(L, 2, LUA_TFUNCTION);
  if (secs < 0.01) secs = 0.01;
  if (timers.size() >= 500) luaL_error(L, "too many timers");
  lua_pushvalue(L, 2);
  timers.push_back({nextTimerId, NowSeconds() + secs, repeat ? secs : 0, luaL_ref(L, LUA_REGISTRYINDEX), currentMod, false});
  lua_pushinteger(L, nextTimerId++);
  return 1;
}
// forge.crashtest(): for testing the crash report only. Does nothing unless CrashTest=1 is set in forge.ini [Forge].
static int f_crashtest(lua_State* L) {
  if (!Setting(L"Forge", L"CrashTest", 0)) luaL_error(L, "forge.crashtest needs CrashTest=1 in forge.ini");
  *(volatile int*)(uintptr_t)0x3D4 = 1; // invalid write: crashes the game on purpose
  return 0;
}
static int f_timer(lua_State* L) { return AddTimer(L, false); }
static int f_every(lua_State* L) { return AddTimer(L, true); }
static int f_cancel(lua_State* L) {
  int id = (int)luaL_checkinteger(L, 1);
  for (auto& t : timers) if (t.id == id) t.dead = true;
  return 0;
}
static int f_time(lua_State* L) { lua_pushnumber(L, NowSeconds()); return 1; }
static void RunTimers() {
  double now = NowSeconds();
  for (size_t i = 0, n = timers.size(); i < n && i < timers.size(); i++) {
    if (timers[i].dead || timers[i].due > now) continue;
    int ref = timers[i].ref; std::string mod = timers[i].mod;
    if (timers[i].every > 0) timers[i].due = now + timers[i].every; else timers[i].dead = true;
    lua_rawgeti(Lua, LUA_REGISTRYINDEX, ref);
    currentMod = mod;
    CallLua(ref, 0, "a timer");
  }
  timers.erase(std::remove_if(timers.begin(), timers.end(), [](const Timer& t) { return t.dead; }), timers.end());
}

// ---- stored data: forge.store("key", table_or_value) / forge.recall("key", default)
// kept as readable Lua text in ForgeMods\\data\\<mod>-<key>.lua
static bool Serialize(lua_State* L, int idx, std::string& out, int depth) {
  if (depth > 8 || out.size() > 262144) return false;
  idx = lua_absindex(L, idx);
  switch (lua_type(L, idx)) {
    case LUA_TNIL: out += "nil"; return true;
    case LUA_TBOOLEAN: out += lua_toboolean(L, idx) ? "true" : "false"; return true;
    case LUA_TNUMBER: {
      char b[64];
      if (lua_isinteger(L, idx)) snprintf(b, sizeof b, "%lld", (long long)lua_tointeger(L, idx));
      else snprintf(b, sizeof b, "%.17g", lua_tonumber(L, idx));
      out += b; return true;
    }
    case LUA_TSTRING: {
      size_t n; const char* t = lua_tolstring(L, idx, &n);
      out += '"';
      for (size_t i = 0; i < n; i++) {
        unsigned char c = (unsigned char)t[i];
        if (c == '"' || c == '\\') { out += '\\'; out += (char)c; }
        else if (c < 32 || c > 126) { char b[8]; snprintf(b, sizeof b, "\\%03d", c); out += b; }
        else out += (char)c;
      }
      out += '"'; return true;
    }
    case LUA_TTABLE: {
      out += '{';
      lua_pushnil(L);
      while (lua_next(L, idx)) {
        int kt = lua_type(L, -2);
        if (kt != LUA_TSTRING && kt != LUA_TNUMBER) { lua_pop(L, 2); return false; }
        out += '[';
        if (!Serialize(L, -2, out, depth + 1)) { lua_pop(L, 2); return false; }
        out += "]=";
        if (!Serialize(L, -1, out, depth + 1)) { lua_pop(L, 2); return false; }
        out += ',';
        lua_pop(L, 1);
      }
      out += '}'; return true;
    }
  }
  return false; // functions, userdata (game objects) cannot be stored
}
static std::wstring DataFile(lua_State* L, int keyIdx) {
  std::string key = luaL_checkstring(L, keyIdx);
  for (char c : key) if (!isalnum((unsigned char)c) && c != '_' && c != '-') luaL_error(L, "stored names may use letters, digits, - and _ only");
  if (key.empty() || key.size() > 60) luaL_error(L, "bad stored name");
  std::string mod; for (char c : currentMod) if (isalnum((unsigned char)c) || c == '_' || c == '-') mod += c;
  wchar_t dir[MAX_PATH], path[MAX_PATH];
  std::wstring base(modsDir); base = base.substr(0, base.rfind(L'\\'));
  swprintf(dir, MAX_PATH, L"%ls\\data", base.c_str());
  CreateDirectoryW(dir, nullptr);
  swprintf(path, MAX_PATH, L"%ls\\%hs-%hs.lua", dir, mod.c_str(), key.c_str());
  return path;
}
static int f_store(lua_State* L) {
  std::wstring path = DataFile(L, 1);
  luaL_checkany(L, 2);
  std::string text = "return ";
  if (!Serialize(L, 2, text, 0)) luaL_error(L, "only numbers, text, booleans and tables of them can be stored (up to 256 KB)");
  std::wstring tmp = path + L".tmp";
  if (FILE* f = _wfopen(tmp.c_str(), L"wb")) { fwrite(text.data(), 1, text.size(), f); fclose(f); MoveFileExW(tmp.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING); }
  else luaL_error(L, "could not write the stored data");
  return 0;
}
static int f_recall(lua_State* L) {
  std::wstring path = DataFile(L, 1);
  std::string code;
  if (FILE* f = _wfopen(path.c_str(), L"rb")) { char buf[4096]; size_t n; while ((n = fread(buf, 1, sizeof buf, f))) code.append(buf, n); fclose(f); }
  if (code.empty() || luaL_loadbufferx(L, code.c_str(), code.size(), "=stored", "t")) { if (!code.empty()) lua_pop(L, 1); lua_settop(L, 2); return lua_gettop(L) >= 2 ? 1 : (lua_pushnil(L), 1); }
  lua_newtable(L);                 // an empty environment: stored data cannot call anything
  lua_setupvalue(L, -2, 1);
  if (lua_pcall(L, 0, 1, 0)) { lua_pop(L, 1); lua_settop(L, 2); return 1; }
  return 1;
}


// ---- forge.netdriver([which]): which network driver the engine picks for listen / connect (multiplayer research).
// The engine keeps one global "use the Steamworks net driver" flag (default on in this game). While it is on, hosting and
// joining use OnlineSubsystemSteamWorks.SteamWorksNetDriver (Steam's own sockets), which an offline Steam layer does not provide, so no port is opened.
// forge.netdriver() -> "steam" | "ip" | nil (not found); forge.netdriver("ip") makes the engine use Engine.Engine.NetworkDevice (IpDrv.TcpNetDriver: UDP, port 7777);
// forge.netdriver("steam") restores the default. The flag is found by its code pattern (where the engine chooses between the two class names), verified on read; nothing else is touched.
static volatile int* FindNetDriverFlag() {
  static volatile int* cached = nullptr; static bool tried = false;
  if (tried) return cached;
  tried = true;
  auto* base = (uint8_t*)GetModuleHandleW(nullptr);
  auto* dos = (IMAGE_DOS_HEADER*)base; auto* nt = (IMAGE_NT_HEADERS*)(base + dos->e_lfanew);
  size_t imgSize = nt->OptionalHeader.SizeOfImage;
  const wchar_t* iniName = L"engine-ini:Engine.Engine.NetworkDevice";
  auto isIniString = [&](uintptr_t va) {
    if (va < (uintptr_t)base || va + 80 > (uintptr_t)base + imgSize) return false;
    return wcsncmp((const wchar_t*)va, iniName, wcslen(iniName)) == 0;
  };
  auto* sec = IMAGE_FIRST_SECTION(nt);
  for (int i = 0; i < nt->FileHeader.NumberOfSections; i++) {
    if (!(sec[i].Characteristics & IMAGE_SCN_CNT_CODE)) continue;
    const uint8_t* t = base + sec[i].VirtualAddress; size_t n = sec[i].Misc.VirtualSize;
    std::map<uintptr_t, int> votes;
#ifdef _WIN64
    for (size_t k = 0; k + 7 <= n; k++) {          // cmp dword ptr [rip+d], 0   next to  lea reg, [rip+ini string]
      if (t[k] != 0x83 || t[k + 1] != 0x3D || t[k + 6] != 0x00) continue;
      uintptr_t flag = (uintptr_t)(t + k + 7) + *(const int32_t*)(t + k + 2);
      bool near_ = false;
      for (long j = (long)k - 40; j < (long)k + 40 && !near_; j++) {
        if (j < 0 || (size_t)j + 7 > n) continue;
        if ((t[j] == 0x48 || t[j] == 0x4C) && t[j + 1] == 0x8D && (t[j + 2] & 0xC7) == 0x05)
          if (isIniString((uintptr_t)(t + j + 7) + *(const int32_t*)(t + j + 3))) near_ = true;
      }
      if (near_) votes[flag]++;
    }
#else
    for (size_t k = 0; k + 12 <= n; k++) {          // cmp dword ptr [flag], reg ; jne +5 ; mov edi, <ini string>
      if (t[k] != 0x39 || (t[k + 1] & 0xC7) != 0x05 || t[k + 6] != 0x75 || t[k + 7] != 0x05 || t[k + 8] != 0xBF) continue;
      if (!isIniString(*(const uint32_t*)(t + k + 9))) continue;
      votes[*(const uint32_t*)(t + k + 2)]++;
    }
#endif
    uintptr_t best = 0; int bn = 0;
    for (auto& [a, c] : votes) if (c > bn && a >= (uintptr_t)base && a < (uintptr_t)base + imgSize) { best = a; bn = c; }
    if (best) { cached = (volatile int*)best; Log("net driver flag at %p (%d code sites)", (void*)best, bn); return cached; }
  }
  Log("net driver flag not found");
  return nullptr;
}
static int f_netdriver(lua_State* L) {
  volatile int* f = FindNetDriverFlag();
  if (!f) { lua_pushnil(L); return 1; }
  if (lua_gettop(L) >= 1 && lua_type(L, 1) == LUA_TSTRING) {
    std::string w = Lower(lua_tostring(L, 1));
    if (w != "ip" && w != "steam") luaL_error(L, "forge.netdriver: use \"ip\" or \"steam\"");
    DWORD old; VirtualProtect((void*)f, 4, PAGE_READWRITE, &old);
    *f = (w == "steam") ? 1 : 0;
    VirtualProtect((void*)f, 4, old, &old);
    Log("net driver set to %s", w.c_str());
  }
  lua_pushstring(L, *f ? "steam" : "ip");
  return 1;
}

// ---- forge.describe(objOrClassName): lines describing the functions and properties of a class chain (for reverse engineering)
static int f_describe(lua_State* L) {
  Reflection* r = refl;
  if (!r) luaL_error(L, "the engine tables are not ready yet");
  std::vector<uintptr_t> chain;
  if (lua_type(L, 1) == LUA_TSTRING) {
    const auto& cs = ClassesNamed(Lower(lua_tostring(L, 1)));
    if (cs.empty()) luaL_error(L, "no class named %s", lua_tostring(L, 1));
    for (uintptr_t c = cs[0]; c && chain.size() < 40; c = SuperOf(c)) chain.push_back(c);
  } else {
    uintptr_t o = CheckObj(L, 1);
    for (uintptr_t c = ClassOf(o); c && chain.size() < 40; c = SuperOf(c)) chain.push_back(c);
  }
  std::vector<std::string> lines;
  for (uintptr_t c : chain) {
    auto pi = r->props.find(c);
    if (pi != r->props.end()) for (auto& [n, prop] : pi->second) {
      std::string k = NameOf(ClassOf(prop));
      if (k.size() > 8) k.resize(k.size() - 8);
      char b[64]; snprintf(b, sizeof b, " [%dx @%d]", *(int32_t*)(prop + L::ArrayDim), *(int32_t*)(prop + L::PropOffset));
      lines.push_back("prop " + NameOf(c) + "." + NameOf(prop) + ": " + k + b);
    }
  }
  for (auto& [n, fns] : r->functions) for (uintptr_t f : fns) {
    uintptr_t outer = P(f + L::Outer);
    if (std::find(chain.begin(), chain.end(), outer) == chain.end()) continue;
    std::string s = "fn " + NameOf(outer) + "." + NameOf(f) + "(";
    std::vector<std::pair<int, uintptr_t>> ps; uintptr_t ret = 0;
    auto p = r->props.find(f);
    if (p != r->props.end()) for (auto& [pn, prop] : p->second) {
      uint32_t fl = *(uint32_t*)(prop + L::PropFlags);
      if (fl & 0x400) ret = prop; else if (fl & 0x80) ps.push_back({*(int32_t*)(prop + L::PropOffset), prop});
    }
    std::sort(ps.begin(), ps.end());
    for (size_t i = 0; i < ps.size(); i++) {
      std::string k = NameOf(ClassOf(ps[i].second)); if (k.size() > 8) k.resize(k.size() - 8);
      s += (i ? ", " : "") + std::string((*(uint32_t*)(ps[i].second + L::PropFlags) & 0x100) ? "out " : "") + k + " " + NameOf(ps[i].second);
    }
    s += ")";
    if (ret) { std::string k = NameOf(ClassOf(ret)); if (k.size() > 8) k.resize(k.size() - 8); s += " -> " + k; }
    lines.push_back(s);
  }
  std::sort(lines.begin(), lines.end());
  if (lines.size() > 4000) lines.resize(4000);
  lua_createtable(L, (int)lines.size(), 0);
  for (size_t i = 0; i < lines.size(); i++) { lua_pushstring(L, lines[i].c_str()); lua_rawseti(L, -2, (lua_Integer)i + 1); }
  return 1;
}

// ---- forge.cursor(): the operating system's mouse pointer relative to the game window's client area
// (the game does not expose its own pointer position to script: PlayerInput only has movement deltas)
struct WinSearch { DWORD pid; HWND best; long area; };
static BOOL CALLBACK FindGameWindow(HWND w, LPARAM lp) {
  WinSearch* s = (WinSearch*)lp;
  DWORD pid = 0; GetWindowThreadProcessId(w, &pid);
  if (pid != s->pid || !IsWindowVisible(w) || GetWindow(w, GW_OWNER)) return TRUE;
  RECT rc; if (!GetClientRect(w, &rc)) return TRUE;
  long area = (rc.right - rc.left) * (rc.bottom - rc.top);
  if (area > s->area) { s->area = area; s->best = w; }
  return TRUE;
}
static HWND GameWindow() {
  WinSearch s{GetCurrentProcessId(), nullptr, 0};
  EnumWindows(FindGameWindow, (LPARAM)&s);
  return s.best;
}
static int f_cursor(lua_State* L) {
  HWND w = GameWindow();
  if (!w) { lua_pushnil(L); return 1; }
  POINT pt{}; GetCursorPos(&pt); ScreenToClient(w, &pt);
  RECT rc{}; GetClientRect(w, &rc);
  CURSORINFO ci{}; ci.cbSize = sizeof ci; GetCursorInfo(&ci);
  lua_createtable(L, 0, 6);
  lua_pushinteger(L, pt.x); lua_setfield(L, -2, "x");
  lua_pushinteger(L, pt.y); lua_setfield(L, -2, "y");
  lua_pushinteger(L, rc.right - rc.left); lua_setfield(L, -2, "w");
  lua_pushinteger(L, rc.bottom - rc.top); lua_setfield(L, -2, "h");
  lua_pushboolean(L, GetForegroundWindow() == w); lua_setfield(L, -2, "focused");
  lua_pushboolean(L, (ci.flags & CURSOR_SHOWING) != 0); lua_setfield(L, -2, "visible");
  return 1;
}

// ---- forge.settings: persistent mod settings in ForgeMods\settings.ini
//   [modname]
//   key=true | key=12.5 | key=7 | key="text"       (the form of the value keeps its type: bool, float, integer, text)
// The file is re-read when it changes (checked once a second) and rewritten atomically under a named mutex, so two
// programs changing it at the same time do not lose each other's keys. The Lua side (see SettingsPrelude) adds schemas.
static wchar_t settingsPath[MAX_PATH];
using SetMap = std::map<std::string, std::map<std::string, std::string>>;
static SetMap setCache;
static bool setLoaded = false;
static DWORD setChecked = 0;
static ULONGLONG setStamp = 0;
static HANDLE setMutex = nullptr;
static std::string TrimText(const std::string& s) {
  size_t a = 0, b = s.size();
  while (a < b && (s[a] == ' ' || s[a] == '\t' || s[a] == '\r' || s[a] == '\n')) a++;
  while (b > a && (s[b - 1] == ' ' || s[b - 1] == '\t' || s[b - 1] == '\r' || s[b - 1] == '\n')) b--;
  return s.substr(a, b - a);
}
static ULONGLONG SettingsStamp() {
  WIN32_FILE_ATTRIBUTE_DATA d;
  if (!GetFileAttributesExW(settingsPath, GetFileExInfoStandard, &d)) return 0;
  return ((ULONGLONG)d.ftLastWriteTime.dwHighDateTime << 32 | d.ftLastWriteTime.dwLowDateTime) ^ ((ULONGLONG)d.nFileSizeLow << 7) ^ 1;
}
static void ParseSettings(const std::string& text, SetMap& out) {
  std::string section;
  size_t pos = text.compare(0, 3, "\xEF\xBB\xBF") == 0 ? 3 : 0;   // a file saved with a UTF-8 byte order mark (Windows PowerShell, old Notepad)
  while (pos <= text.size()) {
    size_t e = text.find('\n', pos); if (e == std::string::npos) e = text.size();
    std::string line = TrimText(text.substr(pos, e - pos));
    pos = e + 1;
    if (line.empty() || line[0] == ';' || line[0] == '#') continue;
    if (line[0] == '[') { size_t c = line.find(']'); section = c == std::string::npos ? "" : TrimText(line.substr(1, c - 1)); continue; }
    size_t eq = line.find('=');
    if (eq == std::string::npos || section.empty()) continue;
    std::string k = TrimText(line.substr(0, eq));
    if (!k.empty()) out[section][k] = TrimText(line.substr(eq + 1));
  }
}
static void LoadSettingsFile(SetMap& out) {
  std::string text;
  if (FILE* f = _wfopen(settingsPath, L"rb")) { char buf[4096]; size_t n; while ((n = fread(buf, 1, sizeof buf, f)) && text.size() < (8u << 20)) text.append(buf, n); fclose(f); }
  ParseSettings(text, out);
}
static bool WriteSettingsFile(const SetMap& m) {
  std::string t = "; Forge mod settings. Written by the game; hand edits are picked up within a second.\n"
                  "; Values: true / false, numbers (1 or 1.5), \"text\" in quotes.\n";
  for (auto& [sec, kv] : m) {
    if (kv.empty()) continue;
    t += "\n[" + sec + "]\n";
    for (auto& [k, v] : kv) t += k + "=" + v + "\n";
  }
  std::wstring tmp = std::wstring(settingsPath) + L".tmp";
  FILE* f = _wfopen(tmp.c_str(), L"wb");
  if (!f) return false;
  bool ok = fwrite(t.data(), 1, t.size(), f) == t.size();
  ok = (fclose(f) == 0) && ok;
  if (!ok) { DeleteFileW(tmp.c_str()); return false; }
  return MoveFileExW(tmp.c_str(), settingsPath, MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH) != 0;
}
static void RefreshSettings(bool force) {
  DWORD now = GetTickCount();
  if (setLoaded && !force && now - setChecked < 1000) return;
  setChecked = now;
  ULONGLONG st = SettingsStamp();
  if (setLoaded && !force && st == setStamp) return;
  SetMap m; LoadSettingsFile(m);
  setCache.swap(m); setStamp = st; setLoaded = true;
}
struct SetLock {
  bool ok = false;
  SetLock() {
    if (!setMutex) {
      unsigned h = 2166136261u;
      for (const wchar_t* c = settingsPath; *c; c++) h = (h ^ (unsigned)towlower(*c)) * 16777619u;
      wchar_t name[64]; swprintf(name, 64, L"Local\\ForgeSettings_%08x", h);
      setMutex = CreateMutexW(nullptr, FALSE, name);
    }
    if (setMutex) { DWORD r = WaitForSingleObject(setMutex, 3000); ok = r == WAIT_OBJECT_0 || r == WAIT_ABANDONED; }
  }
  ~SetLock() { if (ok) ReleaseMutex(setMutex); }
};
static bool GoodSettingName(const char* s, bool isMod) {
  size_t n = strlen(s);
  if (n == 0 || n > 60) return false;
  for (size_t i = 0; i < n; i++) { unsigned char c = (unsigned char)s[i]; if (!(isalnum(c) || c == '_' || c == '-' || (!isMod && c == '.'))) return false; }
  return true;
}
static bool EncodeSetting(lua_State* L, int idx, std::string& raw, const char*& err) {
  switch (lua_type(L, idx)) {
    case LUA_TBOOLEAN: raw = lua_toboolean(L, idx) ? "true" : "false"; return true;
    case LUA_TNUMBER: {
      char b[64];
      if (lua_isinteger(L, idx)) snprintf(b, sizeof b, "%lld", (long long)lua_tointeger(L, idx));
      else {
        double v = lua_tonumber(L, idx);
        if (v != v || std::isinf(v)) { err = "a setting cannot be NaN or infinite"; return false; }
        snprintf(b, sizeof b, "%.15g", v);
        if (strtod(b, nullptr) != v) snprintf(b, sizeof b, "%.17g", v);
        if (!strpbrk(b, ".eEn")) strcat(b, ".0");   // keep it a float
      }
      raw = b; return true;
    }
    case LUA_TSTRING: {
      size_t n; const char* t = lua_tolstring(L, idx, &n);
      if (n > 2000) { err = "a text setting can have at most 2000 characters"; return false; }
      raw = "\"";
      for (size_t i = 0; i < n; i++) {
        unsigned char c = (unsigned char)t[i];
        if (c == '"' || c == '\\') { raw += '\\'; raw += (char)c; }
        else if (c < 32 || c == 127) { char b[8]; snprintf(b, sizeof b, "\\%03d", c); raw += b; }
        else raw += (char)c;
      }
      raw += '"'; return true;
    }
  }
  err = "a setting can hold a boolean, a number or text"; return false;
}
static void PushSetting(lua_State* L, const std::string& raw) {
  if (raw.size() >= 2 && raw[0] == '"' && raw.back() == '"') {
    std::string out;
    for (size_t i = 1; i + 1 < raw.size(); i++) {
      if (raw[i] == '\\' && i + 2 < raw.size()) {
        if (isdigit((unsigned char)raw[i + 1]) && i + 3 < raw.size() + 0 && isdigit((unsigned char)raw[i + 2]) && isdigit((unsigned char)raw[i + 3])) { out += (char)atoi(raw.substr(i + 1, 3).c_str()); i += 3; }
        else { out += raw[i + 1]; i++; }
      } else out += raw[i];
    }
    lua_pushlstring(L, out.data(), out.size()); return;
  }
  if (raw == "true") { lua_pushboolean(L, 1); return; }
  if (raw == "false") { lua_pushboolean(L, 0); return; }
  if (lua_stringtonumber(L, raw.c_str()) == raw.size() + 1) return;   // pushed a number
  lua_pushlstring(L, raw.data(), raw.size());                          // a hand-written bare word is text
}
static int s_get(lua_State* L) {
  const char* mod = luaL_checkstring(L, 1); const char* key = luaL_checkstring(L, 2);
  if (!GoodSettingName(mod, true) || !GoodSettingName(key, false)) luaL_error(L, "forge.settings: names may use letters, digits, - and _ (and . in a key), up to 60 characters");
  RefreshSettings(false);
  auto m = setCache.find(mod);
  if (m == setCache.end()) { lua_pushnil(L); return 1; }
  auto k = m->second.find(key);
  if (k == m->second.end()) { lua_pushnil(L); return 1; }
  PushSetting(L, k->second);
  return 1;
}
static int s_set(lua_State* L) {
  const char* mod = luaL_checkstring(L, 1); const char* key = luaL_checkstring(L, 2);
  if (!GoodSettingName(mod, true) || !GoodSettingName(key, false)) luaL_error(L, "forge.settings: names may use letters, digits, - and _ (and . in a key), up to 60 characters");
  std::string raw; const char* err = nullptr;
  bool remove = lua_isnil(L, 3);
  if (!remove && !EncodeSetting(L, 3, raw, err)) luaL_error(L, "forge.settings.set: %s", err);
  std::string smod = mod, skey = key;
  const char* fail = nullptr;
  {
    SetLock lock;
    if (!lock.ok) fail = "the settings file is busy (another program holds it)";
    else {
      SetMap disk; LoadSettingsFile(disk);             // merge with whatever others wrote since we last looked
      auto& sec = disk[smod];
      auto it = sec.find(skey);
      bool same = remove ? it == sec.end() : (it != sec.end() && it->second == raw);
      if (!same) {
        size_t total = 0; for (auto& kv : disk) total += kv.second.size();
        if (remove) { if (it != sec.end()) sec.erase(it); if (sec.empty()) disk.erase(smod); }
        else if (it == sec.end() && total >= 5000) fail = "too many settings stored (5000)";
        else sec[skey] = raw;
        if (!fail && !WriteSettingsFile(disk)) fail = "could not write settings.ini";
      }
      if (!fail) { setCache.swap(disk); setStamp = SettingsStamp(); setLoaded = true; setChecked = GetTickCount(); }
    }
  }
  if (fail) luaL_error(L, "forge.settings.set: %s", fail);
  return 0;
}
static int s_keys(lua_State* L) { // keys of one mod, or the mods that have any when no name is given
  RefreshSettings(false);
  lua_newtable(L);
  int n = 0;
  if (lua_isnoneornil(L, 1)) { for (auto& [sec, kv] : setCache) if (!kv.empty()) { lua_pushstring(L, sec.c_str()); lua_rawseti(L, -2, ++n); } }
  else { auto m = setCache.find(luaL_checkstring(L, 1)); if (m != setCache.end()) for (auto& [k, v] : m->second) { lua_pushstring(L, k.c_str()); lua_rawseti(L, -2, ++n); } }
  return 1;
}
static const char* SettingsPrelude = R"LUA(
local forge = forge
local S = forge.settings
local rawget_, rawset_, rawkeys = S._get, S._set, S._keys
S._get, S._set, S._keys = nil, nil, nil
local schema = {}     -- mod -> { label, list = {def...}, by = {key -> def} }
local handlers = {}   -- mod ("*" = every mod) -> { fn... }
local TYPES = { bool = "bool", boolean = "bool", int = "int", integer = "int", number = "number", float = "number",
                string = "string", text = "string", choice = "choice", enum = "choice" }
local function isnum(v) return type(v) == "number" and v == v and v ~= math.huge and v ~= -math.huge end
local function norm(def, v)   -- the value as the setting's type allows it, or nil and why not
  local t = def.type
  if t == "bool" then
    if type(v) == "boolean" then return v end
    if v == 1 or v == "true" then return true end
    if v == 0 or v == "false" then return false end
    return nil, "needs true or false"
  elseif t == "int" or t == "number" then
    if type(v) == "string" then v = tonumber(v) end
    if not isnum(v) then return nil, "needs a number" end
    if def.min and v < def.min then v = def.min end
    if def.max and v > def.max then v = def.max end
    if t == "int" then return math.floor(v + 0.5) end
    return v + 0.0
  elseif t == "string" then
    if type(v) == "number" or type(v) == "boolean" then v = tostring(v) end
    if type(v) ~= "string" then return nil, "needs text" end
    if #v > 200 then v = v:sub(1, 200) end
    return v
  elseif t == "choice" then
    v = tostring(v)
    for _, o in ipairs(def.options) do if o == v then return v end end
    return nil, "is not one of the options"
  end
  return nil, "unknown type"
end
local function niceStep(lo, hi)
  local raw = (hi - lo) / 20
  if raw <= 0 then return 1 end
  local p = 10 ^ math.floor(math.log(raw, 10))
  local m = raw / p
  return p * (m >= 5 and 5 or m >= 2 and 2 or 1)
end

-- forge.settings.declare("mymod", { key = { type="bool|int|number|string|choice", default=, min=, max=, step=, label=, options={...}, desc= } })
-- A setting can also be given as just its default value (the type follows), or the table can be a list of { key="x", ... }.
function S.declare(mod, defs, opts)
  if type(mod) ~= "string" or not mod:match("^[%w_%-]+$") or #mod > 60 then error("forge.settings.declare: the mod name may use letters, digits, - and _", 2) end
  if type(defs) ~= "table" then error("forge.settings.declare: the second argument is a table of settings", 2) end
  local list, by = {}, {}
  local function add(key, d, seq)
    if type(key) ~= "string" or not key:match("^[%w_%.%-]+$") or #key > 60 then error("forge.settings.declare: bad setting name '" .. tostring(key) .. "'", 3) end
    if type(d) ~= "table" then d = { default = d } end
    local def = { key = key, label = d.label ~= nil and tostring(d.label) or key, desc = d.desc ~= nil and tostring(d.desc) or nil, order = tonumber(d.order), seq = seq }
    local t = d.type ~= nil and TYPES[tostring(d.type):lower()]
    if d.type ~= nil and not t then error("forge.settings.declare: " .. key .. ": unknown type '" .. tostring(d.type) .. "' (use bool, int, number, string or choice)", 3) end
    if not t then
      local dv = d.default
      if type(dv) == "boolean" then t = "bool"
      elseif math.type(dv) == "integer" then t = "int"
      elseif type(dv) == "number" then t = "number"
      elseif type(dv) == "string" then t = d.options and "choice" or "string"
      else error("forge.settings.declare: " .. key .. " needs a type or a default value", 3) end
    end
    def.type = t
    if t == "choice" then
      if type(d.options) ~= "table" or #d.options == 0 then error("forge.settings.declare: " .. key .. ": a choice needs a list of options", 3) end
      def.options = {}
      for i, o in ipairs(d.options) do def.options[i] = tostring(o) end
    end
    if t == "int" or t == "number" then
      def.min, def.max = tonumber(d.min), tonumber(d.max)
      def.step = tonumber(d.step)
      if not def.step or def.step <= 0 then def.step = t == "int" and 1 or (def.min and def.max and niceStep(def.min, def.max) or 0.1) end
    end
    local dv = d.default
    if dv == nil then dv = (t == "bool" and false) or (t == "string" and "") or (t == "choice" and def.options[1]) or (def.min or 0) end
    local nv, why = norm(def, dv)
    if nv == nil then error("forge.settings.declare: " .. key .. ": the default " .. why, 3) end
    def.default = nv
    list[#list + 1] = def; by[key] = def
  end
  for i, d in ipairs(defs) do
    if type(d) == "table" and type(d.key) == "string" then add(d.key, d, i) end
  end
  for k, d in pairs(defs) do if type(k) == "string" then add(k, d, nil) end end
  table.sort(list, function(a, b)
    local ao, bo = a.order or math.huge, b.order or math.huge
    if ao ~= bo then return ao < bo end
    local as, bs = a.seq or math.huge, b.seq or math.huge
    if as ~= bs then return as < bs end
    return a.key < b.key
  end)
  schema[mod] = { label = opts and opts.label and tostring(opts.label) or mod, list = list, by = by }
end

function S.get(mod, key, default)
  local v = rawget_(mod, key)
  local sc = schema[mod]
  local def = sc and sc.by[key]
  if def then
    if v ~= nil then local nv = norm(def, v); if nv ~= nil then return nv end end
    if default ~= nil then return default end
    return def.default
  end
  if v == nil then return default end
  return v
end

local function fire(mod, key, new, old)
  for _, who in ipairs({ mod, "*" }) do
    for _, fn in ipairs(handlers[who] or {}) do
      local ok, err = pcall(fn, key, new, old, mod)
      if not ok then forge.log("settings handler: " .. tostring(err)) end
    end
  end
end

-- forge.settings.set(mod, key, value) stores it (checked against the declaration if there is one) and returns what was stored.
-- set(mod, key, nil) removes the stored value (back to the default).
function S.set(mod, key, value)
  local def = schema[mod] and schema[mod].by[key]
  if value ~= nil then
    if def then
      local nv, why = norm(def, value)
      if nv == nil then error(("forge.settings.set(%s, %s): the value %s"):format(tostring(mod), tostring(key), why), 2) end
      value = nv
    elseif type(value) ~= "boolean" and type(value) ~= "number" and type(value) ~= "string" then
      error("forge.settings.set: a setting can hold a boolean, a number or text", 2)
    end
  end
  local old = S.get(mod, key)
  rawset_(mod, key, value)
  local new = S.get(mod, key)
  if new ~= old then fire(mod, key, new, old) end
  return new
end
function S.reset(mod, key) return S.set(mod, key, nil) end

-- forge.settings.onchange("mymod", function(key, new, old, mod) ... end)   ("*" = every mod). Runs when a setting changes through set / the menu.
function S.onchange(mod, fn)
  if type(fn) ~= "function" then error("forge.settings.onchange needs a function", 2) end
  handlers[mod] = handlers[mod] or {}
  table.insert(handlers[mod], fn)
end

-- the declared settings of every mod, with their current values: { { mod=, label=, settings = { { key, type, default, min, max, step, label, options, value } } } }
function S.declared()
  local out = {}
  for mod, sc in pairs(schema) do
    local entry = { mod = mod, label = sc.label, settings = {} }
    for i, def in ipairs(sc.list) do
      local c = {}
      for k, v in pairs(def) do c[k] = v end
      c.value = S.get(mod, def.key)
      entry.settings[i] = c
    end
    out[#out + 1] = entry
  end
  table.sort(out, function(a, b) return a.label:lower() < b.label:lower() end)
  return out
end
function S.definition(mod, key) local sc = schema[mod]; return sc and sc.by[key] end

-- one step up (dir = 1) or down (dir = -1): toggles a bool, cycles a choice, moves a number by its step and keeps it inside min/max
function S.nudge(mod, key, dir)
  local def = schema[mod] and schema[mod].by[key]
  if not def then error("forge.settings.nudge: " .. tostring(mod) .. "." .. tostring(key) .. " is not declared", 2) end
  local cur = S.get(mod, key)
  if def.type == "bool" then return S.set(mod, key, not cur) end
  if def.type == "choice" then
    local idx = 1
    for i, o in ipairs(def.options) do if o == cur then idx = i end end
    idx = ((idx - 1 + (dir < 0 and -1 or 1)) % #def.options) + 1
    return S.set(mod, key, def.options[idx])
  end
  if def.type == "int" or def.type == "number" then
    local v = cur + (dir < 0 and -1 or 1) * def.step
    if def.type == "number" then v = math.floor(v * 1e6 + 0.5) / 1e6 end
    return S.set(mod, key, v)
  end
  return cur
end

-- how a value is shown: ON / off, numbers without trailing zeros, text as is
function S.format(def, v)
  if v == nil then v = def.default end
  if def.type == "bool" then return v and "ON" or "off" end
  if def.type == "int" then return tostring(math.floor(v)) end
  if def.type == "number" then return (string.format("%.4f", v):gsub("0+$", ""):gsub("%.$", "")) end
  return tostring(v)
end
)LUA";
static void OpenSettings(lua_State* L) { // forge.settings: natives first, then the Lua part that hides them
  lua_getglobal(L, "forge");
  lua_newtable(L);
  lua_pushcfunction(L, s_get); lua_setfield(L, -2, "_get");
  lua_pushcfunction(L, s_set); lua_setfield(L, -2, "_set");
  lua_pushcfunction(L, s_keys); lua_setfield(L, -2, "_keys");
  lua_setfield(L, -2, "settings");
  lua_pop(L, 1);
  if (luaL_loadbufferx(L, SettingsPrelude, strlen(SettingsPrelude), "=settings", "t") || lua_pcall(L, 0, 0, 0)) {
    Log("forge.settings failed to start: %s", lua_tostring(L, -1) ? lua_tostring(L, -1) : "?");
    lua_pop(L, 1);
  }
}

// ================================================================ crash guard, files, per-mod cost (forge.guard, forge.fs, forge.perf, forge.mods)
// Crash guard: when the previous start crashed inside the boot window (forge.booting left behind AND a crash report written after
// that start), the mod blamed by the report (or, with no mod code involved, the newest mod file changed since the last good start) is
// switched off for the next runs. State: ForgeMods\crashguard.json. Settings (settings.ini [crashguard]): enabled, max_disabled, retry_on_edit.
static long long EpochOf(const FILETIME& ft) { return (long long)(((ULONGLONG)ft.dwHighDateTime << 32 | ft.dwLowDateTime) / 10000000ULL) - 11644473600LL; }
static std::wstring ForgeBase() { std::wstring b(modsDir); return b.substr(0, b.rfind(L'\\')); }

struct JV { char t = 'n'; std::string s; double n = 0; std::vector<JV> a; std::vector<std::pair<std::string, JV>> o;
  const JV* get(const char* k) const { for (auto& kv : o) if (kv.first == k) return &kv.second; return nullptr; } };
static void JSkip(const char*& p, const char* e) { while (p < e && (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n')) p++; }
static bool JStr(const char*& p, const char* e, std::string& out) {
  if (p >= e || *p != '"') return false;
  p++;
  while (p < e && *p != '"') {
    if (*p == '\\' && p + 1 < e) {
      p++;
      if (*p == 'n') out += '\n'; else if (*p == 't') out += '\t'; else if (*p == 'r') out += '\r';
      else if (*p == 'u' && p + 4 < e) { unsigned v = 0; for (int i = 1; i <= 4; i++) { char c = p[i]; v = v * 16 + (c >= 'a' ? c - 'a' + 10 : c >= 'A' ? c - 'A' + 10 : c - '0'); } out += v < 128 ? (char)v : '?'; p += 4; }
      else out += *p;
      p++;
    } else out += *p++;
  }
  if (p >= e) return false;
  p++;
  return out.size() < 4000;
}
static bool JParse(const char*& p, const char* e, JV& v, int depth) {
  if (depth > 8) return false;
  JSkip(p, e);
  if (p >= e) return false;
  if (*p == '{') {
    v.t = 'o'; p++; JSkip(p, e);
    if (p < e && *p == '}') { p++; return true; }
    for (;;) {
      JSkip(p, e); std::string k; if (!JStr(p, e, k)) return false;
      JSkip(p, e); if (p >= e || *p != ':') return false; p++;
      JV c; if (!JParse(p, e, c, depth + 1)) return false;
      v.o.emplace_back(k, std::move(c)); if (v.o.size() > 400) return false;
      JSkip(p, e); if (p < e && *p == ',') { p++; continue; }
      if (p < e && *p == '}') { p++; return true; }
      return false;
    }
  }
  if (*p == '[') {
    v.t = 'a'; p++; JSkip(p, e);
    if (p < e && *p == ']') { p++; return true; }
    for (;;) {
      JV c; if (!JParse(p, e, c, depth + 1)) return false;
      v.a.push_back(std::move(c)); if (v.a.size() > 400) return false;
      JSkip(p, e); if (p < e && *p == ',') { p++; continue; }
      if (p < e && *p == ']') { p++; return true; }
      return false;
    }
  }
  if (*p == '"') { v.t = 's'; return JStr(p, e, v.s); }
  if (e - p >= 4 && !strncmp(p, "true", 4)) { v.t = 'b'; v.n = 1; p += 4; return true; }
  if (e - p >= 5 && !strncmp(p, "false", 5)) { v.t = 'b'; v.n = 0; p += 5; return true; }
  if (e - p >= 4 && !strncmp(p, "null", 4)) { v.t = 'n'; p += 4; return true; }
  char* end = nullptr; double d = strtod(p, &end);
  if (end == p) return false;
  v.t = 'd'; v.n = d; p = end; return true;
}
static std::string JEsc(const std::string& s) {
  std::string o = "\"";
  for (unsigned char c : s) { if (c == '"' || c == '\\') { o += '\\'; o += (char)c; } else if (c < 32) { char b[8]; snprintf(b, sizeof b, "\\u%04x", c); o += b; } else if (c > 126) o += '?'; else o += (char)c; }
  return o + "\"";
}

struct GuardEntry { std::string mod, reason, crash; long long time = 0; };
struct GuardHist { long long time = 0; std::string mod, action, reason; };
static std::mutex guardLock;
static std::vector<GuardEntry> guardDisabled;
static std::vector<GuardHist> guardHist;
static long long guardLastGood = 0;
static std::string guardNote;            // what the guard did at this start (shown by the menu)
static std::wstring GuardPath() { return ForgeBase() + L"\\crashguard.json"; }
static std::string ReadWhole(const std::wstring& path, size_t cap) {
  std::string t;
  if (FILE* f = _wfopen(path.c_str(), L"rb")) { char b[4096]; size_t n; while ((n = fread(b, 1, sizeof b, f)) && t.size() < cap) t.append(b, n); fclose(f); }
  return t;
}
static bool WriteAtomic(const std::wstring& path, const char* data, size_t n) {
  std::wstring tmp = path + L".tmp";
  FILE* f = _wfopen(tmp.c_str(), L"wb");
  if (!f) return false;
  bool ok = fwrite(data, 1, n, f) == n;
  ok = (fclose(f) == 0) && ok;
  if (!ok) { DeleteFileW(tmp.c_str()); return false; }
  return MoveFileExW(tmp.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING) != 0;   // no write-through: a disk flush every second (perf.json) would cost a frame hitch
}
static void GuardLoad() { // caller holds guardLock
  guardDisabled.clear(); guardHist.clear(); guardLastGood = 0;
  std::string t = ReadWhole(GuardPath(), 1u << 20);
  if (t.empty()) return;
  const char* p = t.c_str(); JV root;
  if (!JParse(p, p + t.size(), root, 0) || root.t != 'o') { Log("crashguard.json could not be read; starting with an empty guard list"); return; }
  if (const JV* g = root.get("lastGood")) guardLastGood = (long long)g->n;
  if (const JV* d = root.get("disabled")) for (auto& e : d->a) {
    GuardEntry x; const JV* m = e.get("mod"); if (!m || m->s.empty()) continue;
    x.mod = m->s; if (const JV* r = e.get("reason")) x.reason = r->s; if (const JV* c = e.get("crash")) x.crash = c->s; if (const JV* tm = e.get("time")) x.time = (long long)tm->n;
    guardDisabled.push_back(x);
  }
  if (const JV* h = root.get("history")) for (auto& e : h->a) {
    GuardHist x; if (const JV* m = e.get("mod")) x.mod = m->s; if (const JV* r = e.get("reason")) x.reason = r->s; if (const JV* a = e.get("action")) x.action = a->s; if (const JV* tm = e.get("time")) x.time = (long long)tm->n;
    guardHist.push_back(x);
  }
}
static void GuardSave() { // caller holds guardLock
  while (guardHist.size() > 60) guardHist.erase(guardHist.begin());
  std::string o = "{\n  \"version\": 1,\n  \"lastGood\": " + std::to_string(guardLastGood) + ",\n  \"disabled\": [";
  for (size_t i = 0; i < guardDisabled.size(); i++) {
    auto& d = guardDisabled[i];
    o += std::string(i ? "," : "") + "\n    {\"mod\": " + JEsc(d.mod) + ", \"time\": " + std::to_string(d.time) + ", \"reason\": " + JEsc(d.reason) + ", \"crash\": " + JEsc(d.crash) + "}";
  }
  o += "\n  ],\n  \"history\": [";
  for (size_t i = 0; i < guardHist.size(); i++) {
    auto& h = guardHist[i];
    o += std::string(i ? "," : "") + "\n    {\"time\": " + std::to_string(h.time) + ", \"mod\": " + JEsc(h.mod) + ", \"action\": " + JEsc(h.action) + ", \"reason\": " + JEsc(h.reason) + "}";
  }
  o += "\n  ]\n}\n";
  if (!WriteAtomic(GuardPath(), o.data(), o.size())) Log("crashguard.json could not be written");
}
static bool GuardSettingBool(const char* key, bool def) {
  SetMap m; LoadSettingsFile(m);
  auto s = m.find("crashguard"); if (s == m.end()) return def;
  auto k = s->second.find(key); if (k == s->second.end()) return def;
  std::string v = Lower(k->second);
  return !(v == "false" || v == "0" || v == "no" || v == "off");
}
static int GuardSettingInt(const char* key, int def) {
  SetMap m; LoadSettingsFile(m);
  auto s = m.find("crashguard"); if (s == m.end()) return def;
  auto k = s->second.find(key); if (k == s->second.end()) return def;
  return atoi(k->second.c_str());
}
static bool GoodModName(const std::string& n) { if (n.empty() || n.size() > 60) return false; for (char c : n) if (!isalnum((unsigned char)c) && c != '_' && c != '-' && c != '.') return false; return true; }
static bool ModFileTime(const std::string& mod, long long* epoch) {
  WIN32_FILE_ATTRIBUTE_DATA d; std::wstring w(mod.begin(), mod.end());
  std::wstring path = std::wstring(modsDir) + L"\\" + w + L".lua";
  if (!GetFileAttributesExW(path.c_str(), GetFileExInfoStandard, &d)) return false;
  *epoch = EpochOf(d.ftLastWriteTime); return true;
}
// true when this mod must not load (and removes the entry when the file was edited since it was switched off)
static bool GuardBlocks(const std::string& mod, const FILETIME& modTime, std::string* why) {
  std::lock_guard<std::mutex> g(guardLock);
  for (size_t i = 0; i < guardDisabled.size(); i++) {
    if (guardDisabled[i].mod != mod) continue;
    if (EpochOf(modTime) > guardDisabled[i].time && GuardSettingBool("retry_on_edit", true)) {
      guardHist.push_back({(long long)time(nullptr), mod, "retry", "the mod file changed after it was switched off"});
      Log("CRASHGUARD: %s was edited after the crash guard switched it off: loading it again", mod.c_str());
      guardDisabled.erase(guardDisabled.begin() + i); GuardSave();
      return false;
    }
    if (why) *why = guardDisabled[i].reason;
    return true;
  }
  return false;
}
// Start of the game, with the boot marker of the failed run found: decide what to switch off. markerStarted = epoch seconds from the marker.
static void GuardOnStart(long long markerStarted, bool crashedInBoot) {
  std::lock_guard<std::mutex> g(guardLock);
  GuardLoad();
  if (!crashedInBoot) return;
  if (!GuardSettingBool("enabled", true)) { guardNote = "the previous start crashed; the crash guard is switched off (settings.ini [crashguard] enabled=false)"; return; }
  // the newest crash report written since that start
  std::wstring dir = ForgeBase(), best; long long bestT = 0;
  WIN32_FIND_DATAW f; HANDLE h = FindFirstFileW((dir + L"\\crash-*.txt").c_str(), &f);
  if (h != INVALID_HANDLE_VALUE) { do { long long t = EpochOf(f.ftLastWriteTime); if (t > bestT || (t == bestT && best < f.cFileName)) { bestT = t; best = f.cFileName; } } while (FindNextFileW(h, &f)); FindClose(h); }
  if (best.empty() || bestT + 2 < markerStarted) {
    guardNote = "the previous start did not finish, but no crash report was written (the game was probably closed or killed): nothing was switched off";
    Log("CRASHGUARD: %s", guardNote.c_str());
    guardHist.push_back({(long long)time(nullptr), "", "none", "start did not finish, no crash report"}); GuardSave();
    return;
  }
  std::string report = ReadWhole(dir + L"\\" + best, 200000), culprit, reason;
  char crashName[80]; WideCharToMultiByte(CP_UTF8, 0, best.c_str(), -1, crashName, sizeof crashName, nullptr, nullptr);
  size_t a = report.find("Lua code from the mod \"");
  if (a != std::string::npos) {
    a += 23; size_t b = report.find('"', a);
    std::string who = b == std::string::npos ? "" : report.substr(a, b - a);
    if (who.rfind("command ", 0) == 0) { // a console command: the report says which file defines it
      size_t c = report.find("That command is defined in: ");
      if (c != std::string::npos) { c += 28; size_t e = report.find_first_of(",\r\n", c); who = report.substr(c, e == std::string::npos ? std::string::npos : e - c); if (who.size() > 4 && who.compare(who.size() - 4, 4, ".lua") == 0) who.resize(who.size() - 4); }
      else who.clear();
    }
    if (GoodModName(who)) { long long ft; if (ModFileTime(who, &ft)) { culprit = who; reason = "its Lua code was running when the game crashed (" + std::string(crashName) + ")"; } }
  }
  if (culprit.empty()) { // no mod code was running: the newest mod file changed since the last good start is the best suspect
    long long newest = 0; WIN32_FIND_DATAW m; HANDLE hm = FindFirstFileW((std::wstring(modsDir) + L"\\*.lua").c_str(), &m);
    if (hm != INVALID_HANDLE_VALUE) {
      do {
        long long t = EpochOf(m.ftLastWriteTime); char nm[MAX_PATH]; WideCharToMultiByte(CP_UTF8, 0, m.cFileName, -1, nm, MAX_PATH, nullptr, nullptr);
        std::string mod = nm; mod.resize(mod.size() - 4);
        if (t > guardLastGood && t > newest && mod != "crashguard" && mod != "forgemenu" && Setting(L"Mods", std::wstring(mod.begin(), mod.end()).c_str(), 1)) { newest = t; culprit = mod; }
      } while (FindNextFileW(hm, &m));
      FindClose(hm);
    }
    if (!culprit.empty()) reason = "no mod code was running at the crash, so the newest mod changed since the last good start was switched off (" + std::string(crashName) + ")";
  }
  if (culprit.empty() || culprit == "crashguard") {
    guardNote = "the previous start crashed (" + std::string(crashName) + ") but no mod could be blamed: nothing was switched off";
    Log("CRASHGUARD: %s", guardNote.c_str());
    guardHist.push_back({(long long)time(nullptr), "", "none", "crash with no suspect mod"}); GuardSave();
    return;
  }
  for (auto& d : guardDisabled) if (d.mod == culprit) { guardNote = "the previous start crashed again with " + culprit + " already switched off"; Log("CRASHGUARD: %s", guardNote.c_str()); return; }
  if ((int)guardDisabled.size() >= GuardSettingInt("max_disabled", 3)) {
    guardNote = "the previous start crashed (" + culprit + " is suspected) but " + std::to_string(guardDisabled.size()) + " mods are already switched off (limit): use SafeMode=1 in forge.ini to find the cause";
    Log("CRASHGUARD: %s", guardNote.c_str());
    guardHist.push_back({(long long)time(nullptr), culprit, "limit", "max_disabled reached"}); GuardSave();
    return;
  }
  GuardEntry e; e.mod = culprit; e.time = (long long)time(nullptr); e.reason = reason; e.crash = crashName;
  guardDisabled.push_back(e);
  guardHist.push_back({e.time, culprit, "disabled", reason});
  GuardSave();
  guardNote = "the previous start crashed: the mod \"" + culprit + "\" was switched off. Type 'crashguard restore " + culprit + "' to allow it again";
  Log("CRASHGUARD: %s. Reason: %s", guardNote.c_str(), reason.c_str());
}
static void GuardMarkGood() { // the boot window passed without a crash
  std::lock_guard<std::mutex> g(guardLock);
  guardLastGood = (long long)time(nullptr);
  GuardSave();
}

// ---- forge.guard
static int g_status(lua_State* L) {
  std::lock_guard<std::mutex> g(guardLock);
  lua_newtable(L);
  lua_pushboolean(L, GuardSettingBool("enabled", true)); lua_setfield(L, -2, "enabled");
  lua_pushinteger(L, guardLastGood); lua_setfield(L, -2, "lastGood");
  lua_pushstring(L, guardNote.c_str()); lua_setfield(L, -2, "note");
  lua_newtable(L);
  for (size_t i = 0; i < guardDisabled.size(); i++) {
    lua_newtable(L);
    lua_pushstring(L, guardDisabled[i].mod.c_str()); lua_setfield(L, -2, "mod");
    lua_pushinteger(L, guardDisabled[i].time); lua_setfield(L, -2, "time");
    lua_pushstring(L, guardDisabled[i].reason.c_str()); lua_setfield(L, -2, "reason");
    lua_pushstring(L, guardDisabled[i].crash.c_str()); lua_setfield(L, -2, "crash");
    lua_rawseti(L, -2, (lua_Integer)i + 1);
  }
  lua_setfield(L, -2, "disabled");
  lua_newtable(L);
  for (size_t i = 0; i < guardHist.size(); i++) {
    lua_newtable(L);
    lua_pushinteger(L, guardHist[i].time); lua_setfield(L, -2, "time");
    lua_pushstring(L, guardHist[i].mod.c_str()); lua_setfield(L, -2, "mod");
    lua_pushstring(L, guardHist[i].action.c_str()); lua_setfield(L, -2, "action");
    lua_pushstring(L, guardHist[i].reason.c_str()); lua_setfield(L, -2, "reason");
    lua_rawseti(L, -2, (lua_Integer)i + 1);
  }
  lua_setfield(L, -2, "history");
  return 1;
}
static int g_restore(lua_State* L) { // forge.guard.restore("mod" | "all") -> how many mods were released
  std::string who = luaL_optstring(L, 1, "all");
  std::lock_guard<std::mutex> g(guardLock);
  int n = 0;
  for (size_t i = 0; i < guardDisabled.size();) {
    if (who == "all" || guardDisabled[i].mod == who) {
      guardHist.push_back({(long long)time(nullptr), guardDisabled[i].mod, "restored", "restored by command"});
      Log("CRASHGUARD: %s restored; it loads at the next 'forge reload' or game start", guardDisabled[i].mod.c_str());
      guardDisabled.erase(guardDisabled.begin() + i); n++;
    } else i++;
  }
  if (n) GuardSave();
  lua_pushinteger(L, n);
  return 1;
}
static int g_disable(lua_State* L) { // forge.guard.disable("mod"): switch a mod off through the guard list (it stays off until restored)
  std::string mod = luaL_checkstring(L, 1);
  if (!GoodModName(mod) || mod == "crashguard") luaL_error(L, "forge.guard.disable: not a mod name that can be switched off");
  std::lock_guard<std::mutex> g(guardLock);
  for (auto& d : guardDisabled) if (d.mod == mod) { lua_pushboolean(L, 0); return 1; }
  GuardEntry e; e.mod = mod; e.time = (long long)time(nullptr); e.reason = "switched off by command"; guardDisabled.push_back(e);
  guardHist.push_back({e.time, mod, "disabled", e.reason}); GuardSave();
  lua_pushboolean(L, 1);
  return 1;
}

// ---- forge.fs: the only files a mod may touch (besides forge.store data and settings): ForgeMods\replays (read/write/list/remove),
// ForgeMods\waves (read/list), ForgeMods\bosses and ForgeMods\heroes (data files "<name>.lua": read/write/list/remove; never run, the mods parse them as data) and two status files in the bridge folder (write, only while Bridge=1).
struct FsArea { const char* name; std::wstring dir; bool canWrite, canRead; size_t cap; size_t maxName; bool lowerOnly; const wchar_t* ext = L".json"; bool canRemove = false; };
static bool FsPick(lua_State* L, const char* area, bool writing, FsArea& out) {
  std::wstring base = ForgeBase();
  if (!strcmp(area, "replays")) out = {"replays", base + L"\\replays", true, true, 8u << 20, 64, false};
  else if (!strcmp(area, "waves")) out = {"waves", base + L"\\waves", false, true, 2u << 20, 40, true};
  else if (!strcmp(area, "bridge")) out = {"bridge", std::wstring(bridgeDir), true, true, 512u << 10, 20, true};
  else if (!strcmp(area, "bosses")) { out = {"bosses", base + L"\\bosses", true, true, 256u << 10, 40, true}; out.ext = L".lua"; out.canRemove = true; }
  else if (!strcmp(area, "heroes")) { out = {"heroes", base + L"\\heroes", true, true, 256u << 10, 40, true}; out.ext = L".lua"; out.canRemove = true; }
  else luaL_error(L, "forge.fs: unknown area '%s' (replays, waves, bosses, heroes or bridge)", area);
  if (writing && !out.canWrite) luaL_error(L, "forge.fs: the %s folder is read-only for mods", area);
  if (!writing && !out.canRead) luaL_error(L, "forge.fs: the %s folder can only be written", area);
  return true;
}
static std::wstring FsName(lua_State* L, const FsArea& a, const char* name, bool writing = true) {
  size_t n = strlen(name);
  if (!n || n > a.maxName) luaL_error(L, "forge.fs: bad file name");
  for (size_t i = 0; i < n; i++) { char c = name[i]; if (!(isalnum((unsigned char)c) || c == '_' || c == '-') || (a.lowerOnly && isupper((unsigned char)c))) luaL_error(L, "forge.fs: file names may use letters, digits, - and _ only"); }
  if (!strcmp(a.name, "bridge")) { // bridge folder: write perf, selftest and mp (status files); read only modset (written by the tool)
    if (writing && strcmp(name, "perf") && strcmp(name, "selftest") && strcmp(name, "mp")) luaL_error(L, "forge.fs: only perf, selftest and mp may be written to the bridge folder");
    if (!writing && strcmp(name, "modset")) luaL_error(L, "forge.fs: only modset can be read from the bridge folder");
  }
  std::wstring w(name, name + n);
  return a.dir + L"\\" + w + a.ext;
}
static int fs_write(lua_State* L) { // forge.fs.write(area, name, text) -> true | nil, why
  FsArea a; FsPick(L, luaL_checkstring(L, 1), true, a);
  std::wstring path = FsName(L, a, luaL_checkstring(L, 2));
  size_t n; const char* text = luaL_checklstring(L, 3, &n);
  if (n > a.cap) { lua_pushnil(L); lua_pushstring(L, "the text is too large"); return 2; }
  if (!strcmp(a.name, "bridge") && !Setting(L"Forge", L"Bridge", 0)) { lua_pushnil(L); lua_pushstring(L, "the bridge folder is only written while Bridge=1"); return 2; }
  CreateDirectoryW(a.dir.c_str(), nullptr);
  if (!WriteAtomic(path, text, n)) { lua_pushnil(L); lua_pushstring(L, "could not write the file"); return 2; }
  lua_pushboolean(L, 1);
  return 1;
}
static int fs_read(lua_State* L) { // forge.fs.read(area, name) -> text | nil
  FsArea a; FsPick(L, luaL_checkstring(L, 1), false, a);
  std::wstring path = FsName(L, a, luaL_checkstring(L, 2), false);
  if (!strcmp(a.name, "bridge") && !Setting(L"Forge", L"Bridge", 0)) { lua_pushnil(L); lua_pushstring(L, "the bridge folder is only read while Bridge=1"); return 2; }
  WIN32_FILE_ATTRIBUTE_DATA d;
  if (!GetFileAttributesExW(path.c_str(), GetFileExInfoStandard, &d)) { lua_pushnil(L); return 1; }
  if (d.nFileSizeHigh || d.nFileSizeLow > a.cap) { lua_pushnil(L); lua_pushstring(L, "the file is too large"); return 2; }
  std::string t = ReadWhole(path, a.cap + 1);
  lua_pushlstring(L, t.data(), t.size());
  return 1;
}
static int fs_list(lua_State* L) { // forge.fs.list(area) -> { {name=, size=, time=}, ... } newest first
  FsArea a; FsPick(L, luaL_checkstring(L, 1), false, a);
  if (!strcmp(a.name, "bridge")) luaL_error(L, "forge.fs.list does not work on the bridge folder");
  struct It { std::string name; long long size, time; };
  std::vector<It> items;
  WIN32_FIND_DATAW f; HANDLE h = FindFirstFileW((a.dir + L"\\*" + a.ext).c_str(), &f);
  if (h != INVALID_HANDLE_VALUE) {
    do {
      if (f.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) continue;
      std::wstring w = f.cFileName; size_t el = wcslen(a.ext); if (w.size() <= el || w.size() - el > a.maxName || _wcsicmp(w.c_str() + w.size() - el, a.ext)) continue;
      std::string nm; bool ok = true; for (size_t i = 0; i + el < w.size(); i++) { wchar_t c = w[i]; if (c > 127 || !(isalnum((int)c) || c == '_' || c == '-')) { ok = false; break; } nm += (char)c; }
      if (ok && items.size() < 2000) items.push_back({nm, (long long)f.nFileSizeLow, EpochOf(f.ftLastWriteTime)});
    } while (FindNextFileW(h, &f));
    FindClose(h);
  }
  std::sort(items.begin(), items.end(), [](const It& x, const It& y) { return x.time != y.time ? x.time > y.time : x.name > y.name; });
  lua_createtable(L, (int)items.size(), 0);
  for (size_t i = 0; i < items.size(); i++) {
    lua_newtable(L);
    lua_pushstring(L, items[i].name.c_str()); lua_setfield(L, -2, "name");
    lua_pushinteger(L, items[i].size); lua_setfield(L, -2, "size");
    lua_pushinteger(L, items[i].time); lua_setfield(L, -2, "time");
    lua_rawseti(L, -2, (lua_Integer)i + 1);
  }
  return 1;
}
static int fs_remove(lua_State* L) { // forge.fs.remove("replays", name): only recorded replays can be deleted
  const char* area = luaL_checkstring(L, 1);
  FsArea a; FsPick(L, area, true, a);
  if (!(a.canRemove || !strcmp(area, "replays"))) luaL_error(L, "forge.fs.remove only works in the replays, bosses and heroes folders");
  std::wstring path = FsName(L, a, luaL_checkstring(L, 2));
  lua_pushboolean(L, DeleteFileW(path.c_str()) != 0);
  return 1;
}

// ---- forge.perf.snapshot(reset): per-mod cost since the last reset; forge.perf.errors(sinceSeq); forge.mods()
static int p_snapshot(lua_State* L) {
  bool reset = lua_toboolean(L, 1) != 0;
  double now = QpcSeconds(), win = now - perfWindowStart;
  int frames = perfFrames > 0 ? perfFrames : 1;
  lua_newtable(L);
  lua_pushnumber(L, now - perfStartTime); lua_setfield(L, -2, "uptime");
  lua_pushnumber(L, win); lua_setfield(L, -2, "window");
  lua_pushinteger(L, perfFrames); lua_setfield(L, -2, "frames");
  double frameMs = perfFrames > 0 ? perfDtSum / perfFrames * 1000.0 : 0;
  lua_pushnumber(L, frameMs); lua_setfield(L, -2, "frameMs");
  lua_pushnumber(L, frameMs > 0 ? 1000.0 / frameMs : 0); lua_setfield(L, -2, "fps");
  std::map<std::string, std::pair<int, int>> counts; // hooks, per-frame callbacks
  for (auto& s : specs) counts[s.mod].first++;
  for (auto& t : tickMods) counts[t].second++;
  std::map<std::string, bool> names;
  for (auto& m : modInfos) if (m.state == "loaded") names[m.name] = true;
  for (auto& kv : modStats) names[kv.first] = true;
  lua_newtable(L);
  double total = 0; int idx = 1;
  for (auto& nk : names) {
    const std::string& n = nk.first;
    ModStat st; auto it = modStats.find(n); if (it != modStats.end()) st = it->second;
    lua_newtable(L);
    lua_pushstring(L, n.c_str()); lua_setfield(L, -2, "name");
    lua_pushnumber(L, st.sum / frames); lua_setfield(L, -2, "avgMs");
    lua_pushnumber(L, st.mx); lua_setfield(L, -2, "maxMs");
    lua_pushinteger(L, counts[n].first); lua_setfield(L, -2, "hooks");
    lua_pushinteger(L, counts[n].second); lua_setfield(L, -2, "ticks");
    lua_pushinteger(L, st.calls); lua_setfield(L, -2, "calls");
    lua_pushnumber(L, st.drawSum / frames); lua_setfield(L, -2, "drawCalls");
    lua_pushinteger(L, st.errors); lua_setfield(L, -2, "errors");
    lua_pushinteger(L, st.allCalls); lua_setfield(L, -2, "allCalls");
    lua_pushnumber(L, st.allMs / frames); lua_setfield(L, -2, "allMs");
    lua_rawseti(L, -2, idx++);
    total += st.sum / frames;
  }
  lua_setfield(L, -2, "mods");
  lua_pushnumber(L, total); lua_setfield(L, -2, "totalMs");
  if (reset) {
    for (auto& kv : modStats) { ModStat& m = kv.second; m.sum = m.mx = m.drawSum = m.allMs = 0; m.calls = m.errors = m.draws = m.allCalls = 0; }
    perfFrames = 0; perfDtSum = 0; perfWindowStart = now;
  }
  return 1;
}
static int p_errors(lua_State* L) { // errors raised by mod code after sequence number `since`: { {seq, mod, msg, t}, ... }
  long since = (long)luaL_optinteger(L, 1, 0);
  lua_newtable(L); int i = 1;
  for (auto& e : errRing) if (e.seq > since) {
    lua_newtable(L);
    lua_pushinteger(L, e.seq); lua_setfield(L, -2, "seq");
    lua_pushstring(L, e.mod.c_str()); lua_setfield(L, -2, "mod");
    lua_pushstring(L, e.msg.c_str()); lua_setfield(L, -2, "msg");
    lua_pushnumber(L, e.t); lua_setfield(L, -2, "t");
    lua_rawseti(L, -2, i++);
  }
  return 1;
}
static int f_mods(lua_State* L) { // forge.mods(): what the last load did with every mod file
  std::map<std::string, std::pair<int, int>> counts;
  for (auto& s : specs) counts[s.mod].first++;
  for (auto& t : tickMods) counts[t].second++;
  std::map<std::string, int> cmds; for (auto& kv : cmdOwner) cmds[kv.second]++;
  lua_createtable(L, (int)modInfos.size(), 0); int i = 1;
  for (auto& m : modInfos) {
    lua_newtable(L);
    lua_pushstring(L, m.name.c_str()); lua_setfield(L, -2, "name");
    lua_pushstring(L, m.state.c_str()); lua_setfield(L, -2, "state");
    if (!m.error.empty()) { lua_pushstring(L, m.error.c_str()); lua_setfield(L, -2, "error"); }
    lua_pushinteger(L, counts[m.name].first); lua_setfield(L, -2, "hooks");
    lua_pushinteger(L, counts[m.name].second); lua_setfield(L, -2, "ticks");
    lua_pushinteger(L, cmds[m.name]); lua_setfield(L, -2, "commands");
    lua_pushnumber(L, m.loadMs); lua_setfield(L, -2, "loadMs");
    lua_rawseti(L, -2, i++);
  }
  return 1;
}
static void OpenInfra(lua_State* L) {
  lua_getglobal(L, "forge");
  luaL_Reg guard[] = {{"status", g_status}, {"restore", g_restore}, {"disable", g_disable}, {nullptr, nullptr}};
  luaL_newlib(L, guard); lua_setfield(L, -2, "guard");
  luaL_Reg fsr[] = {{"write", fs_write}, {"read", fs_read}, {"list", fs_list}, {"remove", fs_remove}, {nullptr, nullptr}};
  luaL_newlib(L, fsr); lua_setfield(L, -2, "fs");
  luaL_Reg perf[] = {{"snapshot", p_snapshot}, {"errors", p_errors}, {nullptr, nullptr}};
  luaL_newlib(L, perf); lua_setfield(L, -2, "perf");
  lua_pushcfunction(L, f_mods); lua_setfield(L, -2, "mods");
  lua_pop(L, 1);
}

static void OpenApi(lua_State* L) {
  luaL_newmetatable(L, OBJ);
  luaL_Reg om[] = {{"get", obj_get}, {"set", obj_set}, {"list", obj_list}, {"array", obj_array}, {"struct", obj_struct}, {"isA", obj_isa}, {"name", obj_name}, {"class", obj_class}, {"path", obj_path}, {"id", obj_id}, {nullptr, nullptr}};
  luaL_newlib(L, om); lua_setfield(L, -2, "__index");
  lua_pushcfunction(L, obj_eq); lua_setfield(L, -2, "__eq");
  lua_pushcfunction(L, obj_str); lua_setfield(L, -2, "__tostring");
  lua_pop(L, 1);
  luaL_newmetatable(L, CALL);
  luaL_Reg cm[] = {{"get", call_get}, {"set", call_set}, {"list", call_list}, {"block", call_block}, {"self", call_self}, {"name", call_name}, {nullptr, nullptr}};
  luaL_newlib(L, cm); lua_setfield(L, -2, "__index");
  lua_pop(L, 1);
  // struct handles: methods first, any other name is a member (entry.MaxWaveOverride)
  luaL_newmetatable(L, STRUCT_MT);
  luaL_Reg sm[] = {{"get", st_get}, {"set", st_set}, {"list", st_members}, {"members", st_members}, {"array", st_array}, {"struct", st_struct}, {nullptr, nullptr}};
  luaL_newlib(L, sm); lua_pushcclosure(L, st_index, 1); lua_setfield(L, -2, "__index");
  lua_pushcfunction(L, st_set); lua_setfield(L, -2, "__newindex");
  lua_pushcfunction(L, st_tostring); lua_setfield(L, -2, "__tostring");
  lua_pushcfunction(L, st_eq); lua_setfield(L, -2, "__eq");
  lua_pop(L, 1);
  // list handles: list[i] reads, list[i] = v writes, list[#list + 1] = v appends, #list counts
  luaL_newmetatable(L, ARRAY_MT);
  luaL_Reg am[] = {{"len", ar_len}, {"get", ar_get}, {"set", ar_set}, {"add", ar_add}, {"insert", ar_insert}, {"remove", ar_remove},
                   {"clear", ar_clear}, {"resize", ar_resize}, {"list", ar_list}, {nullptr, nullptr}};
  luaL_newlib(L, am); lua_pushcclosure(L, ar_index, 1); lua_setfield(L, -2, "__index");
  lua_pushcfunction(L, ar_newindex); lua_setfield(L, -2, "__newindex");
  lua_pushcfunction(L, ar_len); lua_setfield(L, -2, "__len");
  lua_pushcfunction(L, ar_tostring); lua_setfield(L, -2, "__tostring");
  lua_pop(L, 1);
  luaL_Reg forge[] = {{"log", f_log}, {"hook", f_hook}, {"after", f_after}, {"command", f_command}, {"tick", f_tick},
                      {"all", f_all}, {"find", f_find}, {"call", f_call}, {"callx", f_callx}, {"crashtest", f_crashtest}, {"timer", f_timer}, {"every", f_every}, {"cancel", f_cancel},
                      {"time", f_time}, {"store", f_store}, {"recall", f_recall}, {"describe", f_describe}, {"netdriver", f_netdriver}, {"cursor", f_cursor}, {nullptr, nullptr}};
  luaL_newlib(L, forge);
  lua_setglobal(L, "forge");
  OpenSettings(L);
  OpenInfra(L);
  lua_pushcfunction(L, f_log); lua_setglobal(L, "print");
}

// Mods cannot hang or exhaust the game: each call has a time budget and the Lua heap a cap.
static size_t luaBytes = 0; static const size_t luaCap = 96u << 20;
static void* LuaAlloc(void*, void* ptr, size_t old, size_t now) {
  if (now == 0) { free(ptr); if (ptr) luaBytes -= old; return nullptr; }
  size_t base = ptr ? old : 0;
  if (luaBytes - base + now > luaCap) return nullptr;
  void* p = realloc(ptr, now);
  if (p) luaBytes = luaBytes - base + now;
  return p;
}
static DWORD callDeadline = 0;
static DWORD bridgeDeadline = 0;
// The "mod ran too long" limit is a budget of CPU time of the game thread, not of wall-clock time: with two game windows on one PC the thread is often
// descheduled for 100 ms or more in the middle of an ordinary call (a timer that calls forge.all a few times), and a wall-clock limit stopped such mods.
// The wall-clock deadline stays as the trigger to look; the mod is stopped only when it used its budget in CPU time, or after 20 times the budget in wall time.
static ULONGLONG callCpu0 = 0; static DWORD callWall0 = 0, callBudget = 0;
static ULONGLONG ThreadCpuMs() { FILETIME c, e, k, u; if (!GetThreadTimes(GetCurrentThread(), &c, &e, &k, &u)) return 0; return (((ULONGLONG)k.dwHighDateTime << 32 | k.dwLowDateTime) + ((ULONGLONG)u.dwHighDateTime << 32 | u.dwLowDateTime)) / 10000; }
static void ArmDeadline(DWORD ms) { callWall0 = GetTickCount(); callDeadline = callWall0 + ms; callBudget = ms; callCpu0 = ThreadCpuMs(); }
static bool bridgeRunning = false;   // a test-bridge script is on the Lua stack (its deadline must survive nested hook calls)
static void BudgetHook(lua_State* L, lua_Debug*) {
  if (callDeadline && GetTickCount() > callDeadline) {
    DWORD now = GetTickCount(); ULONGLONG used = ThreadCpuMs() - callCpu0;
    if (used >= callBudget || now - callWall0 > callBudget * 20) { callDeadline = 0; luaL_error(L, "the mod ran too long (stopped)"); }
    callDeadline = now + (DWORD)(callBudget - used < 5 ? 5 : callBudget - used);   // descheduled, not busy: look again after the CPU time that is left
  }
}
static lua_State* LimitedState() {
  luaBytes = 0;
  lua_State* L = lua_newstate(LuaAlloc, nullptr);
  if (L) lua_sethook(L, BudgetHook, LUA_MASKCOUNT, 20000);
  return L;
}
// Mods get the safe parts of Lua only: no files, programs or native code.
static void OpenSafeLibs(lua_State* L) {
  luaL_requiref(L, "_G", luaopen_base, 1); lua_pop(L, 1);
  luaL_requiref(L, "string", luaopen_string, 1); lua_pop(L, 1);
  luaL_requiref(L, "table", luaopen_table, 1); lua_pop(L, 1);
  luaL_requiref(L, "math", luaopen_math, 1); lua_pop(L, 1);
  luaL_requiref(L, "utf8", luaopen_utf8, 1); lua_pop(L, 1);
  luaL_requiref(L, "coroutine", luaopen_coroutine, 1); lua_pop(L, 1);
  for (const char* g : {"dofile", "loadfile", "load", "collectgarbage"}) { lua_pushnil(L); lua_setglobal(L, g); }
  luaL_requiref(L, "os", luaopen_os, 0);
  lua_newtable(L);
  for (const char* k : {"time", "clock", "date"}) { lua_getfield(L, -2, k); lua_setfield(L, -2, k); }
  lua_setglobal(L, "os");
  lua_pop(L, 1);
}

static FILETIME ModsStamp() {
  FILETIME newest{};
  WIN32_FIND_DATAW f;
  wchar_t pattern[MAX_PATH];
  swprintf(pattern, MAX_PATH, L"%ls\\*.lua", modsDir);
  HANDLE h = FindFirstFileW(pattern, &f);
  int n = 0;
  if (h != INVALID_HANDLE_VALUE) {
    do { n++; if (CompareFileTime(&f.ftLastWriteTime, &newest) > 0) newest = f.ftLastWriteTime; } while (FindNextFileW(h, &f));
    FindClose(h);
  }
  newest.dwLowDateTime ^= n; // a removed mod also counts as a change
  return newest;
}

static bool SafeModeNow() { return safeModeAuto || Setting(L"Forge", L"SafeMode", 0) != 0; }
static void LoadMods() { // game thread
  if (Lua) lua_close(Lua);
  specs.clear(); commands.clear(); ticks.clear(); timers.clear();
  tickMods.clear(); cmdOwner.clear(); modStats.clear(); modInfos.clear();
  perfFrames = 0; perfDtSum = 0; perfWindowStart = QpcSeconds(); if (!perfStartTime) perfStartTime = perfWindowStart;
  { std::lock_guard<std::mutex> g(specLock); wanted.clear(); }
  Lua = LimitedState();
  structsOn = Setting(L"Forge", L"Structs", 0) != 0;
  if (structsOn) Log("Struct and list access is on (Structs=1)");
  loadingMods = true;
  OpenSafeLibs(Lua);
  OpenApi(Lua);
  WIN32_FIND_DATAW f;
  wchar_t pattern[MAX_PATH];
  swprintf(pattern, MAX_PATH, L"%ls\\*.lua", modsDir);
  bool safe = SafeModeNow();
  if (safe) {
    if (safeModeAuto && !Setting(L"Forge", L"SafeMode", 0))
      Log("SAFE MODE (started automatically because the last start never finished): no mods are loaded and no Lua hooks run. Crash logging stays on. "
          "This lasts until the game is restarted; the next start is normal again (set AutoSafeMode=0 to turn this guard off).");
    else
      Log("SAFE MODE (SafeMode=1 in forge.ini): no mods are loaded and no Lua hooks run. Crash logging stays on. Set SafeMode=0 and type 'forge reload' to load mods again.");
  }
  HANDLE h = safe ? INVALID_HANDLE_VALUE : FindFirstFileW(pattern, &f);
  int loaded = 0;
  if (h != INVALID_HANDLE_VALUE) {
    do {
      char name[MAX_PATH]; WideCharToMultiByte(CP_UTF8, 0, f.cFileName, -1, name, MAX_PATH, nullptr, nullptr);
      std::string mod = name; mod.resize(mod.size() - 4);
      std::wstring wmod(f.cFileName); wmod.resize(wmod.size() - 4);
      if (!Setting(L"Mods", wmod.c_str(), 1)) { Log("Mod %s is switched off", mod.c_str()); modInfos.push_back({mod, "off", ""}); continue; }
      { std::string why;
        if (GuardBlocks(mod, f.ftLastWriteTime, &why)) { Log("Mod %s is switched off by the crash guard (%s). Type 'crashguard restore %s' to allow it again", mod.c_str(), why.c_str(), mod.c_str()); modInfos.push_back({mod, "guard", why}); continue; } }
      wchar_t path[MAX_PATH]; swprintf(path, MAX_PATH, L"%ls\\%ls", modsDir, f.cFileName);
      std::string code;
      if (FILE* file = _wfopen(path, L"rb")) { char buf[4096]; size_t n; while ((n = fread(buf, 1, sizeof buf, file))) code.append(buf, n); fclose(file); }
      currentMod = mod;
      ArmDeadline(1000); // loading may take a second
      double loadT0 = QpcSeconds();
      int failed = luaL_loadbufferx(Lua, code.c_str(), code.size(), ("@" + mod + ".lua").c_str(), "t") || lua_pcall(Lua, 0, 0, 0);
      callDeadline = 0;
      ModInfo mi; mi.name = mod; mi.loadMs = (QpcSeconds() - loadT0) * 1000.0;
      if (failed) {
        mi.state = "failed"; mi.error = std::string(lua_tostring(Lua, -1) ? lua_tostring(Lua, -1) : "(no message)").substr(0, 300);
        Log("Mod %s failed to load: %s", mod.c_str(), lua_tostring(Lua, -1) ? lua_tostring(Lua, -1) : "(no message)");
        lua_pop(Lua, 1);
      } else { mi.state = "loaded"; Log("Mod %s loaded", mod.c_str()); loaded++; }
      modInfos.push_back(mi);
    } while (FindNextFileW(h, &f));
    FindClose(h);
  }
  currentMod = "forge";
  loadingMods = false;
  InterlockedExchange(&wantedChanged, 1);
  Log("Mods: %d loaded, %d hook(s), %d command(s), %d per-frame", loaded, (int)specs.size(), (int)commands.size(), (int)ticks.size());
}

// ================================================================ running mod code (game thread)
// `owner` (if given) is the mod the callback belongs to: it is charged for the time and named in crash reports; hooks and timers
// use currentMod (set by the caller).
static bool CallLua(int ref, int args, const char* what, const std::string* owner, const std::string* statName) { // function is pushed under its args by the caller
  const std::string who = statName ? *statName : owner ? *owner : currentMod;
  // A hook can run inside another Lua call (a script calls a game function, the game runs a hooked function) and clears the deadline when it ends.
  // While a test-bridge script is running its own deadline is put back instead (below), otherwise a runaway loop around such a call froze the game.
  // Mod commands keep the old behaviour on purpose: some, like the self-test, legitimately run longer than 0.1 s once a hook ran inside them.
  DWORD savedWall0 = callWall0, savedBudget = callBudget; ULONGLONG savedCpu0 = callCpu0;
  ArmDeadline(100); // a hook or command gets 0.1 s of CPU time
  strncpy(luaMod, owner ? owner->c_str() : currentMod.c_str(), sizeof luaMod - 1); luaMod[sizeof luaMod - 1] = 0;
  strncpy(luaWhat, what, sizeof luaWhat - 1); luaWhat[sizeof luaWhat - 1] = 0;
  InterlockedIncrement(&luaActive);
  const std::string* prevOwner = statOwner; statOwner = &who;
  double savedChild = childMs; childMs = 0;
  double t0 = QpcSeconds();
  int failed = lua_pcall(Lua, args, 0, 0);
  double took = (QpcSeconds() - t0) * 1000.0;
  statOwner = prevOwner;
  InterlockedDecrement(&luaActive);
  callDeadline = bridgeRunning ? bridgeDeadline : 0; callWall0 = savedWall0; callBudget = savedBudget; callCpu0 = savedCpu0;
  { double self = took - childMs; if (self < 0) self = 0; childMs = savedChild + took;
    ModStat& st = modStats[who]; st.frame += self; st.calls++; }
  if (failed) {
    const char* m = lua_tostring(Lua, -1);
    Log("Mod %s: error in %s: %s", currentMod.c_str(), what, m ? m : "(no message)");
    modStats[who].errors++;
    errRing.push_back({++errSeq, who, std::string(m ? m : "(no message)").substr(0, 200), QpcSeconds() - perfStartTime});
    if (errRing.size() > 40) errRing.erase(errRing.begin());
    lua_pop(Lua, 1);
    return false;
  }
  return true;
}

static bool RunCommand(const std::string& line) {
  std::string cmd = Lower(line.substr(0, line.find(' ')));
  std::string args = line.find(' ') == std::string::npos ? "" : line.substr(line.find(' ') + 1);
  if (cmd == "forge") {
    if (Lower(args) == "reload") { InterlockedExchange(&reloadWanted, 1); Log("Reload requested from the console"); }
    else Log("Forge: %d hook(s), %d command(s)%s. Type 'forge reload' to reload mods.", (int)specs.size(), (int)commands.size(), SafeModeNow() ? " (SAFE MODE: no mods are loaded)" : "");
    return true;
  }
  auto it = commands.find(cmd);
  if (it == commands.end()) return false;
  lua_rawgeti(Lua, LUA_REGISTRYINDEX, it->second);
  lua_pushstring(Lua, args.c_str());
  currentMod = "command " + cmd;
  CallLua(it->second, 1, "a console command", nullptr, &cmdOwner[cmd]);
  return true;
}

static void RunHooks(const Target& t, Call* call, bool post) {
  for (size_t si = 0, n = specs.size(); si < n && si < specs.size(); si++) {
    HookSpec& s = specs[si];
    if (s.post != post || s.fn != t.fn || (!s.cls.empty() && s.cls != t.cls) || s.errors >= 20) continue;
    Call** box = (Call**)lua_newuserdatauv(Lua, sizeof(Call*), 0);
    *box = call;
    luaL_setmetatable(Lua, CALL);
    int boxIndex = lua_gettop(Lua);
    lua_rawgeti(Lua, LUA_REGISTRYINDEX, s.ref);
    lua_pushvalue(Lua, boxIndex);
    currentMod = s.mod;
    if (!CallLua(s.ref, 1, (t.cls + "." + t.fn + " hook").c_str()) && ++s.errors >= 20)
      Log("Mod %s: %s.%s hook switched off after 20 errors", s.mod.c_str(), t.cls.c_str(), t.fn.c_str());
    *box = nullptr; // the call ends here
    lua_settop(Lua, boxIndex - 1);
  }
}

// ================================================================ intro videos
// The startup videos play on an engine thread before any script runs and cannot be
// stopped from inside. They are not needed afterwards, but the first mission plays one
// of them, so the files are hidden only while the game starts and put back at the menu.
static const wchar_t* introNames[] = {L"Logo", L"UE3_logo", L"Cinematic0"};
static volatile LONG introHidden = 0;
static HANDLE introOwner = nullptr; // named mutex: only the first game instance hides the files
static void MoveIntro(bool hide) {
  for (const wchar_t* n : introNames) {
    wchar_t a[MAX_PATH], b[MAX_PATH];
    swprintf(a, MAX_PATH, L"%ls\\..\\..\\UDKGame\\Movies\\%ls.mp4", gameDir, n);
    swprintf(b, MAX_PATH, L"%ls\\..\\..\\UDKGame\\Movies\\%ls.mp4.forge", gameDir, n);
    if (hide) { if (GetFileAttributesW(b) == INVALID_FILE_ATTRIBUTES && GetFileAttributesW(a) != INVALID_FILE_ATTRIBUTES && MoveFileW(a, b)) introHidden = 1; }
    else if (GetFileAttributesW(b) != INVALID_FILE_ATTRIBUTES) {
      if (GetFileAttributesW(a) == INVALID_FILE_ATTRIBUTES) MoveFileW(b, a); else DeleteFileW(b);
    }
  }
  if (!hide) introHidden = 0;
}
static void RestoreIntroIfOwned() { if (introHidden && introOwner) MoveIntro(false); }

// Test bridge: a request file ForgeMods\\bridge\\<name>.lua runs on the game thread;
// whatever it prints or returns goes to <name>.out. Off unless Bridge=1 in forge.ini.
static DWORD lastBridgeScan = 0;
static void RunBridge() {
  if (GetTickCount() - lastBridgeScan < 250) return;
  lastBridgeScan = GetTickCount();
  WIN32_FIND_DATAW f;
  wchar_t pattern[MAX_PATH];
  swprintf(pattern, MAX_PATH, L"%ls\\*.lua", bridgeDir);
  HANDLE h = FindFirstFileW(pattern, &f);
  if (h == INVALID_HANDLE_VALUE) return;
  std::vector<std::wstring> files;
  do files.push_back(f.cFileName); while (FindNextFileW(h, &f));
  FindClose(h);
  for (auto& file : files) {
    wchar_t path[MAX_PATH], out[MAX_PATH], tmp[MAX_PATH];
    swprintf(path, MAX_PATH, L"%ls\\%ls", bridgeDir, file.c_str());
    std::wstring stem = file.substr(0, file.size() - 4);
    swprintf(out, MAX_PATH, L"%ls\\%ls.out", bridgeDir, stem.c_str());
    swprintf(tmp, MAX_PATH, L"%ls\\%ls.tmp", bridgeDir, stem.c_str());
    std::string code;
    if (FILE* in = _wfopen(path, L"rb")) { char buf[4096]; size_t n; while ((n = fread(buf, 1, sizeof buf, in))) code.append(buf, n); fclose(in); }
    DeleteFileW(path);
    std::string result;
    bridgeOut = &result;
    currentMod = "bridge";
    int top = lua_gettop(Lua);
    ArmDeadline(1000); bridgeDeadline = callDeadline;
    bridgeRunning = true;
    int failed = luaL_loadbufferx(Lua, code.c_str(), code.size(), "@bridge", "t") || lua_pcall(Lua, 0, LUA_MULTRET, 0);
    bridgeRunning = false;
    callDeadline = 0;
    if (failed) {
      const char* m = lua_tostring(Lua, -1);
      result += std::string("ERROR: ") + (m ? m : "(error was not text)") + "\n";
    } else {
      for (int i = top + 1; i <= lua_gettop(Lua); i++) {
        int t = lua_type(Lua, i);
        if (t == LUA_TSTRING || t == LUA_TNUMBER || t == LUA_TBOOLEAN || t == LUA_TNIL) { result += luaL_tolstring(Lua, i, nullptr); lua_pop(Lua, 1); }
        else result += std::string("<") + luaL_typename(Lua, i) + ">";
        result += "\n";
      }
    }
    lua_settop(Lua, top);
    bridgeOut = nullptr;
    if (FILE* o = _wfopen(tmp, L"wb")) { fwrite(result.data(), 1, result.size(), o); fclose(o); }
    MoveFileExW(tmp, out, MOVEFILE_REPLACE_EXISTING);
  }
}

static LARGE_INTEGER lastTick{}, freq{};
static void Tick(uintptr_t viewport) {
#ifdef _WIN64
  static bool first = true;
  if (first) { first = false; Log("Hooks live: the first frame callback arrived (FFrame layout confirmed)"); }
#endif
  { // close the frame that just ended: per-mod cost of the frame, then the window totals
    double nowS = QpcSeconds();
    if (perfLastFrame > 0 && nowS - perfLastFrame < 1.0) { perfDtSum += nowS - perfLastFrame; perfFrames++; }
    perfLastFrame = nowS;
    for (auto& kv : modStats) { ModStat& m = kv.second; if (m.frame > 0) { m.sum += m.frame; if (m.frame > m.mx) m.mx = m.frame; m.frame = 0; } m.drawSum += m.drawFrame; m.drawFrame = 0; }
  }
  if (Lua && !timers.empty()) RunTimers();
  if (introHidden) { MoveIntro(false); Log("Intro videos put back (the menu is up)"); }
  if (introOwner) { CloseHandle(introOwner); introOwner = nullptr; }
  if (reloadWanted) { InterlockedExchange(&reloadWanted, 0); LoadMods(); }
  if (Lua && Setting(L"Forge", L"Bridge", 0)) RunBridge();
  LARGE_INTEGER now; QueryPerformanceCounter(&now);
  double dt = lastTick.QuadPart ? double(now.QuadPart - lastTick.QuadPart) / freq.QuadPart : 0;
  lastTick = now;
  for (size_t ti = 0, n = ticks.size(); ti < n && ti < ticks.size(); ti++) {
    int ref = ticks[ti];
    lua_rawgeti(Lua, LUA_REGISTRYINDEX, ref);
    lua_pushnumber(Lua, dt);
    currentMod = "per-frame code";
    CallLua(ref, 1, "per-frame code", ti < tickMods.size() ? &tickMods[ti] : nullptr);
  }
}

// Size of a function's return value, so a blocked call can hand back zeros.
static size_t ReturnSize(uintptr_t fn) {
  Reflection* r = refl;
  if (!r) return 0;
  auto p = r->props.find(fn);
  if (p == r->props.end()) return 0;
  for (auto& [n, prop] : p->second)
    if (*(uint32_t*)(prop + L::PropFlags) & 0x400) return (size_t)(*(int32_t*)(prop + L::ElementSize)) * (size_t)(*(int32_t*)(prop + L::ArrayDim));
  return 0;
}

#ifdef _WIN64
#define CALL_ORIGINAL() original(self, stack, result)
// Self-check of the FFrame layout: the first calls must carry real UFunction objects in Node.
static int frameSeen = 0, frameGood = 0;
static volatile bool frameBad = false;
static bool LooksLikeFunction(uintptr_t fn) {
  Reflection* r = refl;
  if (!r || fn < 0x10000) return false;
  uintptr_t cls = R<uintptr_t>(fn + L::Class);
  return cls && r->Name(cls) == "Function";
}
static void Thunk(void* self, uint8_t* stack, void* result) {
#else
#define CALL_ORIGINAL() original(self, edx, stack, result)
static void __fastcall Thunk(void* self, void* edx, uint8_t* stack, void* result) {
#endif
  uintptr_t fn = P((uintptr_t)stack + L::FrameNode);
  uint8_t* locals = (uint8_t*)P((uintptr_t)stack + L::FrameLocals);
  { LONG h = traceHead++; traceRing[h & 63] = {fn, (uintptr_t)self}; }   // history for the crash report
#ifdef _WIN64
  if (frameBad) { CALL_ORIGINAL(); return; }
  if (frameSeen < 300) {
    frameSeen++;
    if (LooksLikeFunction(fn)) frameGood++;
    if (frameSeen == 300 && frameGood < 285) {
      frameBad = true;
      Log("64-bit layout check failed: FFrame.Node is a UFunction in only %d of 300 script calls; hooks switched off (calls pass straight through)", frameGood);
      CALL_ORIGINAL(); return;
    }
  }
#endif
  static bool inCommand = false;
  if (fn == tickFn && fn && depth == 0) { DepthGuard g(depth, inCommand); Tick((uintptr_t)self); }
  else if (fn == consoleFn && fn && Lua && !inCommand && consoleArg >= 0) {
    bool handled;
    { inCommand = true; DepthGuard g(depth, inCommand); handled = RunCommand(FString(locals + consoleArg)); }
    if (handled) return; // the game never sees it
  }
  HookMap* map = hookMap;
  auto it = map->find(fn);
  if (!Lua || it == map->end() || depth > 32) { CALL_ORIGINAL(); return; }
  Target t = it->second;
  Call call{(uintptr_t)self, fn, locals, false, false, 0};
  bool never = false;
  DepthGuard g(depth, never);
  RunHooks(t, &call, false);
  if (!call.blocked) CALL_ORIGINAL();
  else if (result) { size_t n = ReturnSize(fn); if (n && n < 4096) { memset(result, 0, n); if (call.hasRet) memcpy(result, &call.ret, n < sizeof call.ret ? n : sizeof call.ret); } }
  RunHooks(t, &call, true);
}

// Every script function runs through UObject::ProcessInternal; its entry is
// redirected to Thunk. Its first 8 bytes on this build are
//   83 EC 58          sub esp, 58h
//   A1 80 C4 0E 01    mov eax, [010EC480h]
// Both are position independent, so they move into the trampoline unchanged.
#ifndef _WIN64
static const uint8_t expected[8] = {0x83, 0xEC, 0x58, 0xA1, 0x80, 0xC4, 0x0E, 0x01};

static bool Detour() {
  uint8_t* target = (uint8_t*)scriptFunc;
  if (memcmp(target, expected, 8) != 0) { Log("Hooks: the script routine is not the expected build; hooks stay off"); return false; }
  uint8_t* tramp = (uint8_t*)VirtualAlloc(nullptr, 64, MEM_COMMIT | MEM_RESERVE, PAGE_EXECUTE_READWRITE);
  if (!tramp) return false;
  memcpy(tramp, target, 8);
  tramp[8] = 0xE9;
  *(int32_t*)(tramp + 9) = (int32_t)((target + 8) - (tramp + 13));
  original = (NativeFn)tramp;
  // Thread ids are listed first and nothing is allocated while any thread is suspended
  // (a suspended thread may hold the heap lock). Fixed arrays only from here on.
  static DWORD ids[1024]; static HANDLE paused[1024];
  int idCount = 0;
  HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0);
  if (snap == INVALID_HANDLE_VALUE) { Log("Hooks: could not list threads; hooks stay off"); return false; }
  THREADENTRY32 te{sizeof te};
  for (BOOL ok = Thread32First(snap, &te); ok && idCount < 1024; ok = Thread32Next(snap, &te))
    if (te.th32OwnerProcessID == GetCurrentProcessId() && te.th32ThreadID != GetCurrentThreadId()) ids[idCount++] = te.th32ThreadID;
  CloseHandle(snap);
  int count = 0;
  bool done = false;
  for (int attempt = 0; attempt < 200 && !done; attempt++) {
    count = 0;
    bool clear = true;
    for (int i = 0; i < idCount; i++) {
      HANDLE t = OpenThread(THREAD_SUSPEND_RESUME | THREAD_GET_CONTEXT, FALSE, ids[i]);
      if (!t) continue;
      if (SuspendThread(t) == (DWORD)-1) { CloseHandle(t); continue; }
      paused[count++] = t;
      CONTEXT c{}; c.ContextFlags = CONTEXT_CONTROL;
      if (GetThreadContext(t, &c) && c.Eip > (DWORD)target && c.Eip < (DWORD)target + 8) clear = false;
    }
    if (clear) {
      DWORD old;
      VirtualProtect(target, 8, PAGE_EXECUTE_READWRITE, &old);
      uint8_t patch[8] = {0xE9, 0, 0, 0, 0, 0x90, 0x90, 0x90};
      *(int32_t*)(patch + 1) = (int32_t)((uint8_t*)&Thunk - (target + 5));
      _InterlockedCompareExchange64((volatile __int64*)target, *(__int64*)patch, *(__int64*)target); // one atomic 8-byte write
      VirtualProtect(target, 8, old, &old);
      FlushInstructionCache(GetCurrentProcess(), target, 8);
      done = true;
    }
    for (int i = 0; i < count; i++) { ResumeThread(paused[i]); CloseHandle(paused[i]); }
    if (!done) Sleep(2);
  }
  if (!done) { Log("Hooks: a thread kept running inside the routine; hooks stay off (the game is unaffected)"); return false; }
  Log("Hooks: script routine redirected (%d threads paused for the switch)", count);
  return true;
}
#else // ---------------------------------------------------------------- 64-bit detour
// ProcessInternal begins (verified by the signature scan):
//   40 53 55 56 57          push rbx / rbp / rsi / rdi          (5 bytes)
//   48 81 EC 88 00 00 00    sub rsp, 88h                         (7 bytes)
//   48 8B 05 <rel32>        mov rax, [rip+security cookie]       (7 bytes)
// Plan A: a 5-byte "jmp rel32" to an absolute-jump stub allocated within +-2 GB; the next 3 bytes are
//   rewritten unchanged so the whole 8 bytes go in with one atomic compare-exchange. The trampoline runs
//   the 4 pushes and JUMPS (never calls) into the original body at +5, so stack unwinding stays valid.
// Plan B (no nearby memory): a 14-byte absolute jump over the first 19 bytes; the trampoline re-creates the
//   cookie load with an absolute address.
static void* AllocNear(uintptr_t target, size_t size) {
  const uintptr_t gran = 0x10000;
  for (uintptr_t d = gran; d < 0x70000000; d += gran)
    for (int dir = 0; dir < 2; dir++) {
      if (!dir && target < d + gran) continue;
      uintptr_t a = (dir ? target + d : target - d) & ~(gran - 1);
      MEMORY_BASIC_INFORMATION mbi;
      if (!VirtualQuery((void*)a, &mbi, sizeof mbi) || mbi.State != MEM_FREE) continue;
      if (void* p = VirtualAlloc((void*)a, size, MEM_COMMIT | MEM_RESERVE, PAGE_EXECUTE_READWRITE)) return p;
    }
  return nullptr;
}
static void PutAbsJump(uint8_t* at, uintptr_t dest) { // FF 25 00000000 <abs64>
  at[0] = 0xFF; at[1] = 0x25; memset(at + 2, 0, 4); memcpy(at + 6, &dest, 8);
}
// Suspend every other thread, make sure none is inside bytes (target, target+guard), then run write().
template <class F> static bool QuietWrite(uint8_t* target, size_t guard, F write) {
  static DWORD ids[1024]; static HANDLE paused[1024]; // fixed arrays: nothing is allocated while threads are suspended
  int idCount = 0;
  HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0);
  if (snap == INVALID_HANDLE_VALUE) { Log("Hooks: could not list threads; hooks stay off"); return false; }
  THREADENTRY32 te{sizeof te};
  for (BOOL ok = Thread32First(snap, &te); ok && idCount < 1024; ok = Thread32Next(snap, &te))
    if (te.th32OwnerProcessID == GetCurrentProcessId() && te.th32ThreadID != GetCurrentThreadId()) ids[idCount++] = te.th32ThreadID;
  CloseHandle(snap);
  bool done = false; int count = 0;
  for (int attempt = 0; attempt < 200 && !done; attempt++) {
    count = 0;
    bool clear = true;
    for (int i = 0; i < idCount; i++) {
      HANDLE t = OpenThread(THREAD_SUSPEND_RESUME | THREAD_GET_CONTEXT, FALSE, ids[i]);
      if (!t) continue;
      if (SuspendThread(t) == (DWORD)-1) { CloseHandle(t); continue; }
      paused[count++] = t;
      CONTEXT c{}; c.ContextFlags = CONTEXT_CONTROL;
      if (GetThreadContext(t, &c) && c.Rip > (DWORD64)target && c.Rip < (DWORD64)target + guard) clear = false;
    }
    if (clear) { write(); done = true; }
    for (int i = 0; i < count; i++) { ResumeThread(paused[i]); CloseHandle(paused[i]); }
    if (!done) Sleep(2);
  }
  if (done) Log("Hooks: script routine redirected (%d threads paused for the switch)", count);
  else Log("Hooks: a thread kept running inside the routine; hooks stay off (the game is unaffected)");
  return done;
}
static bool forcePlanB = false; // only the offline test sets this
static bool Detour() {
  uint8_t* target = (uint8_t*)scriptFunc;
  static const uint8_t head[12] = {0x40, 0x53, 0x55, 0x56, 0x57, 0x48, 0x81, 0xEC, 0x88, 0x00, 0x00, 0x00};
  if (scriptFunc != L::ProcessInternal || memcmp(target, head, 12) != 0 || target[12] != 0x48 || target[13] != 0x8B || target[14] != 0x05) {
    Log("Hooks: the script routine is not the expected build; hooks stay off"); return false;
  }
  uintptr_t thunk = (uintptr_t)&Thunk;
  uint8_t* block = (uint8_t*)AllocNear((uintptr_t)target, 4096);
  bool planA = !forcePlanB && block && (uintptr_t)block > (uintptr_t)target - 0x7FF00000 && (uintptr_t)block < (uintptr_t)target + 0x7FF00000;
  if (planA) {
    PutAbsJump(block, thunk);                       // stub at block+0
    uint8_t* tramp = block + 32;
    memcpy(tramp, target, 5);                       // the four pushes
    PutAbsJump(tramp + 5, (uintptr_t)target + 5);   // into the original body
    FlushInstructionCache(GetCurrentProcess(), block, 64);
    original = (NativeFn)tramp;
    uint8_t patch[8] = {0xE9, 0, 0, 0, 0, target[5], target[6], target[7]};
    int32_t rel = (int32_t)((intptr_t)block - (intptr_t)(target + 5));
    memcpy(patch + 1, &rel, 4);
    int64_t want; memcpy(&want, patch, 8);
    Log("Hooks: plan A (rel32 jump to stub %p, trampoline %p)", (void*)block, (void*)tramp);
    return QuietWrite(target, 5, [&] {
      DWORD old;
      VirtualProtect(target, 8, PAGE_EXECUTE_READWRITE, &old);
      int64_t cur; memcpy(&cur, target, 8);
      _InterlockedCompareExchange64((volatile __int64*)target, want, cur); // one atomic 8-byte write
      VirtualProtect(target, 8, old, &old);
      FlushInstructionCache(GetCurrentProcess(), target, 8);
    });
  }
  if (block) VirtualFree(block, 0, MEM_RELEASE);
  uint8_t* tramp = (uint8_t*)VirtualAlloc(nullptr, 128, MEM_COMMIT | MEM_RESERVE, PAGE_EXECUTE_READWRITE);
  if (!tramp) { Log("Hooks: could not allocate the trampoline; hooks stay off"); return false; }
  int32_t rel; memcpy(&rel, target + 15, 4);
  uintptr_t cookie = (uintptr_t)(target + 19) + (intptr_t)rel;
  memcpy(tramp, target, 12);                        // pushes + sub rsp
  tramp[12] = 0x48; tramp[13] = 0xB8; memcpy(tramp + 14, &cookie, 8);  // mov rax, imm64 (cookie address)
  tramp[22] = 0x48; tramp[23] = 0x8B; tramp[24] = 0x00;                // mov rax, [rax]
  PutAbsJump(tramp + 25, (uintptr_t)target + 19);
  FlushInstructionCache(GetCurrentProcess(), tramp, 64);
  original = (NativeFn)tramp;
  Log("Hooks: plan B (absolute jump, trampoline %p, cookie %p)", (void*)tramp, (void*)cookie);
  return QuietWrite(target, 19, [&] {
    DWORD old;
    VirtualProtect(target, 19, PAGE_EXECUTE_READWRITE, &old);
    PutAbsJump(target, thunk);
    VirtualProtect(target, 19, old, &old);
    FlushInstructionCache(GetCurrentProcess(), target, 19);
  });
}
#endif

// ================================================================ launcher
static HWND launcher = nullptr;
static BOOL CALLBACK FindLauncher(HWND w, LPARAM) {
  DWORD pid; GetWindowThreadProcessId(w, &pid);
  char cls[64] = {};
  GetClassNameA(w, cls, sizeof cls);
  if (pid == GetCurrentProcessId() && strcmp(cls, "LauncherScreenClass") == 0 && IsWindowVisible(w)) { launcher = w; return FALSE; }
  return TRUE;
}
static void PressPlay() {
  if (!Setting(L"Forge", L"SkipLauncher", 1)) return;
  for (int i = 0; i < 40 && !launcher; i++) {
    EnumWindows(FindLauncher, 0);
    if (!launcher) Sleep(200);
  }
  if (!launcher) {
#ifdef _WIN64
    Log("Launcher: no LauncherScreenClass window found (started without the launcher?)");
#endif
    return; // started without the launcher
  }
  // The PLAY button sits at (452, 482) of the 900x600 launcher image.
  Sleep(400);
  RECT c; GetClientRect(launcher, &c);
  LPARAM at = MAKELPARAM(c.right * 452 / 900, c.bottom * 482 / 600);
  PostMessageW(launcher, WM_MOUSEMOVE, 0, at);
  PostMessageW(launcher, WM_LBUTTONDOWN, MK_LBUTTON, at);
  PostMessageW(launcher, WM_LBUTTONUP, 0, at);
  Log("Launcher: pressed Play (set SkipLauncher=0 in forge.ini to keep the launcher)");
}

static void DescribeFrameEarly(void* addr, char* out, size_t n) {
  HMODULE mod = nullptr;
  GetModuleHandleExA(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, (LPCSTR)addr, &mod);
  char name[MAX_PATH] = "?";
  if (mod) GetModuleFileNameA(mod, name, MAX_PATH);
  const char* base = strrchr(name, '\\');
  snprintf(out, n, "%s+0x%lx", base ? base + 1 : name, (unsigned long)((uintptr_t)addr - (uintptr_t)mod));
}
// ================================================================ crash report
// Written to ForgeMods\crash-<time>.txt when the game hits a fatal error: says what happened, whether a mod's Lua code
// was running (and which), the last game functions that ran, and the end of the log. All reads are safe-reads.
static std::string SafeObjName(uintptr_t o) {
  Reflection* r = refl;
  if (!o || !r) return "?";
  return r->Name(o);
}
static std::string SafeFnName(uintptr_t fn) {
  Reflection* r = refl;
  if (!fn || !r) return "?";
  uintptr_t outer = R<uintptr_t>(fn + L::Outer);
  return SafeObjName(outer) + "." + SafeObjName(fn);
}
static void DescribeFrameEarly(void* addr, char* out, size_t n);
static volatile LONG reportBusy = 0;
static int reportsWritten = 0;
static void WriteCrashReport(EXCEPTION_POINTERS* e, const char* title) {
  InterlockedExchange(&crashSeen, 1);
  if (InterlockedExchange(&reportBusy, 1)) return;
  if (reportsWritten >= 3) { reportBusy = 0; return; }
  reportsWritten++;
  time_t now = time(nullptr); char stamp[40]; strftime(stamp, sizeof stamp, "%Y%m%d-%H%M%S", localtime(&now));
  wchar_t path[MAX_PATH]; swprintf(path, MAX_PATH, L"%ls\\ForgeMods\\crash-%hs.txt", gameDir, stamp);
  FILE* f = _wfopen(path, L"w");
  if (!f) { reportBusy = 0; return; }
  char when[64]; strftime(when, sizeof when, "%Y-%m-%d %H:%M:%S", localtime(&now));
  fprintf(f, "Forge crash report\n==================\nTime: %s\nBuild: %s-bit loader\nWhat happened: %s\n\n", when,
#ifdef _WIN64
          "64",
#else
          "32",
#endif
          title);
  bool inLoader = false;
  if (e) {
    DWORD c = e->ExceptionRecord->ExceptionCode;
    HMODULE mod = nullptr;
    GetModuleHandleExA(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, (LPCSTR)e->ExceptionRecord->ExceptionAddress, &mod);
    char name[MAX_PATH] = "?"; if (mod) GetModuleFileNameA(mod, name, MAX_PATH);
    const char* base = strrchr(name, '\\'); base = base ? base + 1 : name;
    inLoader = _stricmp(base, "dinput8.dll") == 0;
    ULONG_PTR kind = e->ExceptionRecord->NumberParameters > 0 ? e->ExceptionRecord->ExceptionInformation[0] : 9;
    ULONG_PTR target = e->ExceptionRecord->NumberParameters > 1 ? e->ExceptionRecord->ExceptionInformation[1] : 0;
    fprintf(f, "Exception: 0x%08lx%s\nAddress: %p  (%s+0x%lx)\n", c,
            c == 0xC0000005 ? " (access violation)" : c == 0xC00000FD ? " (stack overflow)" : c == 0xC0000374 ? " (heap corruption)" : c == 0xC0000409 ? " (fast-fail)" : "",
            e->ExceptionRecord->ExceptionAddress, base, (unsigned long)((uintptr_t)e->ExceptionRecord->ExceptionAddress - (uintptr_t)mod));
    if (c == 0xC0000005) fprintf(f, "It tried to %s address %p%s\n", kind == 0 ? "read" : kind == 1 ? "write" : "run code at", (void*)target, target < 0x10000 ? "  (a null object: something was missing)" : "");
#ifdef _WIN64
    fprintf(f, "Registers: rax=%016llx rcx=%016llx rdx=%016llx rsp=%016llx\n", (unsigned long long)e->ContextRecord->Rax, (unsigned long long)e->ContextRecord->Rcx, (unsigned long long)e->ContextRecord->Rdx, (unsigned long long)e->ContextRecord->Rsp);
#else
    fprintf(f, "Registers: eax=%08lx ecx=%08lx edx=%08lx esp=%08lx\n", e->ContextRecord->Eax, e->ContextRecord->Ecx, e->ContextRecord->Edx, e->ContextRecord->Esp);
#endif
    void* frames[24] = {}; USHORT n = CaptureStackBackTrace(0, 24, frames, nullptr);
    fprintf(f, "Call chain (newest first):\n");
    for (USHORT i = 0; i < n; i++) { char d[160]; DescribeFrameEarly(frames[i], d, sizeof d); fprintf(f, "  %s\n", d); }
    fprintf(f, "\n");
  }
  fprintf(f, "Most likely cause\n-----------------\n");
  if (luaActive > 0) {
    fprintf(f, "Lua code from the mod \"%s\" was running (%s).\n", luaMod, luaWhat);
    if (lastCallFn) fprintf(f, "The last game function that mod called: %s on %s.\n", SafeFnName(lastCallFn).c_str(), SafeObjName(R<uintptr_t>(lastCallObj + L::Class)).c_str());
    std::string who = luaMod;
    if (who.rfind("command ", 0) == 0) { // a console command: find which mod file defines it
      std::string needle = "\"" + who.substr(8) + "\"", hits;
      wchar_t pat2[MAX_PATH]; swprintf(pat2, MAX_PATH, L"%ls\\*.lua", modsDir);
      WIN32_FIND_DATAW w2; HANDLE h2 = FindFirstFileW(pat2, &w2);
      if (h2 != INVALID_HANDLE_VALUE) {
        do {
          wchar_t fp[MAX_PATH]; swprintf(fp, MAX_PATH, L"%ls\\%ls", modsDir, w2.cFileName);
          if (FILE* mf = _wfopen(fp, L"rb")) {
            std::string body; char b2[4096]; size_t g;
            while ((g = fread(b2, 1, sizeof b2, mf)) > 0 && body.size() < 300000) body.append(b2, g);
            fclose(mf);
            if (body.find("forge.command") != std::string::npos && body.find(needle) != std::string::npos) {
              char nm[260]; WideCharToMultiByte(CP_UTF8, 0, w2.cFileName, -1, nm, sizeof nm, nullptr, nullptr);
              hits += (hits.empty() ? "" : ", "); hits += nm;
            }
          }
        } while (FindNextFileW(h2, &w2));
        FindClose(h2);
      }
      fprintf(f, "That command is defined in: %s\n", hits.empty() ? "(not found)" : hits.c_str());
    }
    fprintf(f, "Try switching that mod off (Mods page, or <modname>=0 under [Mods] in forge.ini) and play again. If the game then runs,\nthe mod asked the game for something it cannot handle; send this file to the mod's author.\n");
  } else if (inLoader) {
    fprintf(f, "The crash was inside the Forge loader itself (dinput8.dll). Please report it with this file.\n");
  } else {
    fprintf(f, "No mod code was running. The game stopped by itself; the last script functions below show what it was doing.\n");
    fprintf(f, "If this happens right after loading a custom map, mission or edited package, undo that change first.\n");
  }
  fprintf(f, "\nLast game script functions that ran (newest first)\n---------------------------------------------------\n");
  LONG head = traceHead;
  for (int i = 1; i <= 40 && i <= head; i++) {
    TraceEntry t = traceRing[(head - i) & 63];
    if (!t.fn) continue;
    std::string cls = t.self ? SafeObjName(R<uintptr_t>(t.self + L::Class)) : "?";
    fprintf(f, "  %s   (on a %s)\n", SafeFnName(t.fn).c_str(), cls.c_str());
  }
  wchar_t text[600] = {};
#ifdef _WIN64
  uintptr_t eh = L::GErrorHist;
#else
  uintptr_t eh = 0x10f5a78;
#endif
  if (eh && Rd(eh, text, sizeof(text) - 4) && text[0]) { char u[1800] = {}; WideCharToMultiByte(CP_UTF8, 0, text, -1, u, sizeof u - 1, nullptr, nullptr); fprintf(f, "\nThe game's own error text\n-------------------------\n%s\n", u); }
  fprintf(f, "\nMods installed\n--------------\n");
  wchar_t pat[MAX_PATH]; swprintf(pat, MAX_PATH, L"%ls\\*.lua", modsDir);
  WIN32_FIND_DATAW fd; HANDLE h = FindFirstFileW(pat, &fd);
  if (h != INVALID_HANDLE_VALUE) { do { fprintf(f, "  %ls (%lu bytes)\n", fd.cFileName, fd.nFileSizeLow); } while (FindNextFileW(h, &fd)); FindClose(h); }
  fprintf(f, "\nEnd of forge.log\n----------------\n");
  wchar_t lp[MAX_PATH]; swprintf(lp, MAX_PATH, L"%ls\\ForgeMods\\forge.log", gameDir);
  if (FILE* lf = _wfopen(lp, L"rb")) {
    fseek(lf, 0, SEEK_END); long sz = ftell(lf); long from = sz > 5000 ? sz - 5000 : 0; fseek(lf, from, SEEK_SET);
    char buf[5100]; size_t got = fread(buf, 1, 5000, lf); buf[got] = 0; fclose(lf);
    char* nl = from ? strchr(buf, '\n') : nullptr; fputs(nl ? nl + 1 : buf, f);
  }
  fclose(f);
  Log("Crash report written: ForgeMods\\crash-%s.txt", stamp);
  reportBusy = 0;
}

// ================================================================ crash logging
// Records serious errors with their address, so a game that exits quietly leaves evidence.
static LONG CALLBACK CrashLogger(EXCEPTION_POINTERS* e) {
  DWORD c = e->ExceptionRecord->ExceptionCode;
  if (c == 0xE06D7363) { // a C++ throw: note where it came from (the first few only)
    static volatile LONG thrown = 0;
    if (InterlockedIncrement(&thrown) <= 12) {
      void* frames[16] = {};
      USHORT n = CaptureStackBackTrace(0, 16, frames, nullptr);
      std::string chain;
      for (USHORT i = 0; i < n; i++) { char d[160]; DescribeFrameEarly(frames[i], d, sizeof d); chain += d; chain += i + 1 < n ? " < " : ""; }
      Log("C++ exception thrown (%lu parameters, object %p, type info %p) from: %s", e->ExceptionRecord->NumberParameters,
          e->ExceptionRecord->NumberParameters > 1 ? (void*)e->ExceptionRecord->ExceptionInformation[1] : nullptr,
          e->ExceptionRecord->NumberParameters > 2 ? (void*)e->ExceptionRecord->ExceptionInformation[2] : nullptr, chain.c_str());
    }
    return EXCEPTION_CONTINUE_SEARCH;
  }
  if (c != 0xC0000005 && c != 0xC00000FD && c != 0xC0000094 && c != 0xC000001D && c != 0xC0000096 && c != 0xC0000374 && c != 0xC0000409 && c != 0xC000008C) return EXCEPTION_CONTINUE_SEARCH;
  static volatile LONG logged = 0;
  if (InterlockedIncrement(&logged) > 20) return EXCEPTION_CONTINUE_SEARCH;
  RestoreIntroIfOwned(); // a crash is about to end the game: leave the video files where they belong
  HMODULE mod = nullptr;
  GetModuleHandleExA(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, (LPCSTR)e->ExceptionRecord->ExceptionAddress, &mod);
  char name[MAX_PATH] = "?";
  if (mod) GetModuleFileNameA(mod, name, MAX_PATH);
  const char* base = strrchr(name, '\\');
  ULONG_PTR info0 = e->ExceptionRecord->NumberParameters > 0 ? e->ExceptionRecord->ExceptionInformation[0] : 0;
  ULONG_PTR info1 = e->ExceptionRecord->NumberParameters > 1 ? e->ExceptionRecord->ExceptionInformation[1] : 0;
#ifdef _WIN64
  Log("ERROR 0x%08lx at %p (%s+0x%lx) type=%lu target=%p  rax=%016llx rcx=%016llx rsp=%016llx rip=%016llx", c, e->ExceptionRecord->ExceptionAddress, base ? base + 1 : name,
      (unsigned long)((uintptr_t)e->ExceptionRecord->ExceptionAddress - (uintptr_t)mod), (unsigned long)info0, (void*)info1,
      (unsigned long long)e->ContextRecord->Rax, (unsigned long long)e->ContextRecord->Rcx, (unsigned long long)e->ContextRecord->Rsp, (unsigned long long)e->ContextRecord->Rip);
#else
  Log("ERROR 0x%08lx at %p (%s+0x%lx) type=%lu target=%p  eax=%08lx ecx=%08lx esp=%08lx", c, e->ExceptionRecord->ExceptionAddress, base ? base + 1 : name,
      (unsigned long)((uintptr_t)e->ExceptionRecord->ExceptionAddress - (uintptr_t)mod), (unsigned long)info0, (void*)info1,
      e->ContextRecord->Eax, e->ContextRecord->Ecx, e->ContextRecord->Esp);
#endif
  WriteCrashReport(e, "The game hit a serious error (a crash)");
  return EXCEPTION_CONTINUE_SEARCH;
}

// ================================================================ exit watcher
// Logs who asked the process to end (the call chain), then lets it end as normal.
#ifndef _WIN64
using ExitFn = void(WINAPI*)(UINT);
static ExitFn realExit = nullptr;
static void DescribeFrame(void* addr, char* out, size_t n) {
  HMODULE mod = nullptr;
  GetModuleHandleExA(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, (LPCSTR)addr, &mod);
  char name[MAX_PATH] = "?";
  if (mod) GetModuleFileNameA(mod, name, MAX_PATH);
  const char* base = strrchr(name, '\\');
  snprintf(out, n, "%s+0x%lx", base ? base + 1 : name, (unsigned long)((uintptr_t)addr - (uintptr_t)mod));
}
static void WINAPI ExitWatcher(UINT code) {
  RestoreIntroIfOwned();
  void* frames[24] = {};
  USHORT n = CaptureStackBackTrace(1, 24, frames, nullptr);
  std::string chain;
  for (USHORT i = 0; i < n; i++) { char d[160]; DescribeFrame(frames[i], d, sizeof d); chain += d; chain += i + 1 < n ? " < " : ""; }
  Log("Exit requested (code %u) by: %s", code, chain.c_str());
  // the engine's fatal error text (GErrorHist) when it is the reason
  wchar_t text[600] = {};
  if (Rd(0x10f5a78, text, sizeof(text) - 4) && text[0]) {
    char utf8[1800] = {};
    WideCharToMultiByte(CP_UTF8, 0, text, -1, utf8, sizeof utf8 - 1, nullptr, nullptr);
    Log("Engine error text: %s", utf8);
    WriteCrashReport(nullptr, "The game engine reported a fatal error and is closing");
  }
  realExit(code);
}
static void WatchExit() {
  HMODULE nt = GetModuleHandleW(L"ntdll.dll");
  uint8_t* target = nt ? (uint8_t*)GetProcAddress(nt, "RtlExitUserProcess") : nullptr;
  static const uint8_t hot[5] = {0x8B, 0xFF, 0x55, 0x8B, 0xEC};
  if (!target || memcmp(target, hot, 5) != 0) { Log("Exit watcher: unexpected system routine; skipped"); return; }
  uint8_t* tramp = (uint8_t*)VirtualAlloc(nullptr, 32, MEM_COMMIT | MEM_RESERVE, PAGE_EXECUTE_READWRITE);
  memcpy(tramp, target, 5);
  tramp[5] = 0xE9;
  *(int32_t*)(tramp + 6) = (int32_t)((target + 5) - (tramp + 10));
  realExit = (ExitFn)tramp;
  DWORD old;
  VirtualProtect(target, 5, PAGE_EXECUTE_READWRITE, &old);
  target[0] = 0xE9;
  *(int32_t*)(target + 1) = (int32_t)((uint8_t*)&ExitWatcher - (target + 5));
  VirtualProtect(target, 5, old, &old);
  FlushInstructionCache(GetCurrentProcess(), target, 5);
}

#else
// 64-bit: ntdll's exit routine cannot be prologue-copied safely, so the exe's own import-table slots for
// ExitProcess and TerminateProcess are replaced (found by name, not by address).
using ExitFn = void(WINAPI*)(UINT);
using TerminateFn = BOOL(WINAPI*)(HANDLE, UINT);
static ExitFn realExit = nullptr;
static TerminateFn realTerminate = nullptr;
static void DescribeFrame(void* addr, char* out, size_t n) {
  HMODULE mod = nullptr;
  GetModuleHandleExA(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, (LPCSTR)addr, &mod);
  char name[MAX_PATH] = "?";
  if (mod) GetModuleFileNameA(mod, name, MAX_PATH);
  const char* base = strrchr(name, '\\');
  snprintf(out, n, "%s+0x%lx", base ? base + 1 : name, (unsigned long)((uintptr_t)addr - (uintptr_t)mod));
}
static void LogExit(const char* how, UINT code) {
  RestoreIntroIfOwned();
  void* frames[24] = {};
  USHORT n = CaptureStackBackTrace(1, 24, frames, nullptr);
  std::string chain;
  for (USHORT i = 0; i < n; i++) { char d[160]; DescribeFrame(frames[i], d, sizeof d); chain += d; chain += i + 1 < n ? " < " : ""; }
  Log("Exit requested via %s (code %u) by: %s", how, code, chain.c_str());
  wchar_t text[600] = {};
  if (L::GErrorHist && Rd(L::GErrorHist, text, sizeof(text) - 4) && text[0]) {
    char utf8[1800] = {};
    WideCharToMultiByte(CP_UTF8, 0, text, -1, utf8, sizeof utf8 - 1, nullptr, nullptr);
    Log("Engine error text: %s", utf8);
    WriteCrashReport(nullptr, "The game engine reported a fatal error and is closing");
  }
}
static void WINAPI ExitProcessWatcher(UINT code) { LogExit("ExitProcess", code); realExit(code); }
static BOOL WINAPI TerminateProcessWatcher(HANDLE h, UINT code) {
  if (h == GetCurrentProcess() || GetProcessId(h) == GetCurrentProcessId()) LogExit("TerminateProcess", code);
  return realTerminate(h, code);
}
// Replace the exe's import slot for `name`; returns the old target or null.
static void* PatchImport(const char* name, void* replacement, void** store) {
  auto* base = (uint8_t*)GetModuleHandleW(nullptr);
  auto* dos = (IMAGE_DOS_HEADER*)base;
  auto* nt = (IMAGE_NT_HEADERS64*)(base + dos->e_lfanew);
  IMAGE_DATA_DIRECTORY dir = nt->OptionalHeader.DataDirectory[IMAGE_DIRECTORY_ENTRY_IMPORT];
  if (!dir.VirtualAddress) return nullptr;
  for (auto* d = (IMAGE_IMPORT_DESCRIPTOR*)(base + dir.VirtualAddress); d->Name; d++) {
    DWORD lookup = d->OriginalFirstThunk ? d->OriginalFirstThunk : d->FirstThunk;
    auto* names = (IMAGE_THUNK_DATA64*)(base + lookup);
    auto* slots = (IMAGE_THUNK_DATA64*)(base + d->FirstThunk);
    for (int i = 0; names[i].u1.AddressOfData; i++) {
      if (names[i].u1.Ordinal & IMAGE_ORDINAL_FLAG64) continue;
      auto* byName = (IMAGE_IMPORT_BY_NAME*)(base + names[i].u1.AddressOfData);
      if (strcmp((const char*)byName->Name, name) != 0) continue;
      void* old = (void*)slots[i].u1.Function;
      *store = old; // stored before the swap so the watcher can never run without its real target
      DWORD prot;
      if (!VirtualProtect(&slots[i], sizeof(void*), PAGE_READWRITE, &prot)) { *store = nullptr; return nullptr; }
      InterlockedExchangePointer((void* volatile*)&slots[i].u1.Function, replacement);
      VirtualProtect(&slots[i], sizeof(void*), prot, &prot);
      return old;
    }
  }
  return nullptr;
}
static void WatchExit() {
  void* a = PatchImport("ExitProcess", (void*)&ExitProcessWatcher, (void**)&realExit);
  void* b = PatchImport("TerminateProcess", (void*)&TerminateProcessWatcher, (void**)&realTerminate);
  Log("Exit watcher: ExitProcess %s, TerminateProcess %s", a ? "watched" : "not found", b ? "watched" : "not found");
}
#endif

#ifdef _WIN64
// ================================================================ 64-bit anchors and layout checks
// Every address comes from a byte signature in the exe's code (unique match required); the RVAs measured
// on the studied build are only a fallback and are accepted only when the same signature matches there.
struct Anchor {
  const char* name; const char* sig; int rip; uintptr_t knownRva; uintptr_t knownTarget; // rip: operand offset or -1
  int cross1, cross2; int cross1Add, cross2Add;                                          // extra operands that must agree
};
static const Anchor anchors[] = {
  {"ProcessInternal", "40 53 55 56 57 48 81 EC 88 00 00 00 48 8B 05 ?? ?? ?? ?? 48 33 C4 48 89 44 24 70 48 8B 01 48 8B DA 48 8B 52 14 8B B2 E8 00 00 00", -1, 0x98690, 0, -1, -1, 0, 0},
  {"ProcessEvent", "40 55 41 54 41 55 41 56 41 57 48 81 EC 90 00 00 00 48 8D 6C 24 20 48 C7 45 58 FE FF FF FF 48 89 9D A0 00 00 00 48 89 B5 A8 00 00 00 48 89 BD B0 00 00 00 48 8B 05 ?? ?? ?? ?? 48 33 C5 48 89 45 60 4D 8B E8 48 8B FA 4C 8B E1 F7 82 E8 00 00 00 02 04 00 00", -1, 0xA3F70, 0, -1, -1, 0, 0},
  {"GMalloc", "48 89 5C 24 08 57 48 83 EC 20 8B F9 48 8B 0D ?? ?? ?? ?? 8B DA 48 85 C9 75 0C E8 ?? ?? ?? ?? 48 8B 0D ?? ?? ?? ?? 48 8B 01 44 8B C3 8B D7 48 8B 5C 24 30 48 83 C4 20 5F 48 FF 60 08", 15, 0x552A0, 0x13AC6F8, 34, -1, 0, 0},
  {"GNames", "8B 0D ?? ?? ?? ?? 8B F9 8B 43 08 D1 F8 3B C8 0F 8F ?? ?? ?? ?? 8B 15 ?? ?? ?? ?? 4C 8B 0D ?? ?? ?? ??", 30, 0xD2F82, 0x1462140, 2, 23, 8, 0xC},
  {"GObjObjects", "83 43 08 01 48 63 43 08 78 ?? 3B 05 ?? ?? ?? ?? 7D 23 48 8B C8 48 8B 05 ?? ?? ?? ?? 48 8B 14 C8", 24, 0x5E604, 0x14844B8, 12, -1, 8, 0},
  {"GErrorHist", "41 B8 00 40 00 00 48 8B D1 4C 8D 35 ?? ?? ?? ?? 49 8B CE E8 ?? ?? ?? ?? 4C 8D 05 ?? ?? ?? ?? BA 00 40 00 00 48 8D 0D ?? ?? ?? ??", 39, 0xE546E, 0x13AC770, -1, -1, 0, 0},
};
static std::vector<int> ParseSig(const char* sig) {
  std::vector<int> out;
  for (const char* p = sig; *p;) {
    while (*p == ' ') p++;
    if (!*p) break;
    if (p[0] == '?') { out.push_back(-1); while (*p && *p != ' ') p++; }
    else { out.push_back((int)strtol(p, nullptr, 16)); while (*p && *p != ' ') p++; }
  }
  return out;
}
static bool SigAt(const uint8_t* at, const std::vector<int>& pat) {
  for (size_t k = 0; k < pat.size(); k++) if (pat[k] >= 0 && at[k] != (uint8_t)pat[k]) return false;
  return true;
}
// Finds the exe's code section and image size; false if the image does not look like a PE64.
static HMODULE exeOverride = nullptr; // only the offline test sets this
static bool ImageInfo(uint8_t*& textBegin, size_t& textSize) {
  auto* base = (uint8_t*)(exeOverride ? exeOverride : GetModuleHandleW(nullptr));
  auto* dos = (IMAGE_DOS_HEADER*)base;
  if (!base || dos->e_magic != IMAGE_DOS_SIGNATURE) return false;
  auto* nt = (IMAGE_NT_HEADERS64*)(base + dos->e_lfanew);
  if (nt->Signature != IMAGE_NT_SIGNATURE || nt->OptionalHeader.Magic != IMAGE_NT_OPTIONAL_HDR64_MAGIC) return false;
  L::ImageBase = (uintptr_t)base; L::ImageSize = nt->OptionalHeader.SizeOfImage;
  auto* sec = IMAGE_FIRST_SECTION(nt);
  textBegin = nullptr; textSize = 0;
  for (int i = 0; i < nt->FileHeader.NumberOfSections; i++)
    if (!memcmp(sec[i].Name, ".text", 5)) { textBegin = base + sec[i].VirtualAddress; textSize = sec[i].Misc.VirtualSize; break; }
  return textBegin && textSize > 0x1000;
}
static bool Resolve64(std::string& why) {
  uint8_t* text; size_t textSize;
  if (!ImageInfo(text, textSize)) { why = "the exe image has no .text section"; return false; }
  Log("64-bit image: base %p, size 0x%llx, .text 0x%llx bytes", (void*)L::ImageBase, (unsigned long long)L::ImageSize, (unsigned long long)textSize);
  uintptr_t found[6] = {};
  for (int ai = 0; ai < 6; ai++) {
    const Anchor& a = anchors[ai];
    std::vector<int> pat = ParseSig(a.sig);
    int first = 0; while (pat[first] < 0) first++;
    std::vector<uint8_t*> hits;
    for (uint8_t* p = text; p + pat.size() < text + textSize; p++)
      if (p[first] == (uint8_t)pat[first] && SigAt(p, pat)) hits.push_back(p);
    uint8_t* at = nullptr;
    const char* how = "signature";
    if (hits.size() == 1) at = hits[0];
    else if (hits.empty() && a.knownRva && L::ImageBase + a.knownRva + pat.size() < L::ImageBase + L::ImageSize && SigAt((uint8_t*)(L::ImageBase + a.knownRva), pat)) {
      at = (uint8_t*)(L::ImageBase + a.knownRva); how = "known RVA (signature matches there)";
    }
    if (!at) {
      char m[200]; snprintf(m, sizeof m, "%s: %d signature matches (need exactly 1)", a.name, (int)hits.size());
      if (ai == 5) { Log("64-bit anchor %s unavailable: %s (error text will not be logged)", a.name, m); continue; }
      why = m; return false;
    }
    uintptr_t result = (uintptr_t)at;
    if (a.rip >= 0) {
      int32_t d; memcpy(&d, at + a.rip, 4);
      result = (uintptr_t)(at + a.rip + 4) + (intptr_t)d;
      auto operand = [&](int idx) { int32_t e; memcpy(&e, at + idx, 4); return (uintptr_t)(at + idx + 4) + (intptr_t)e; };
      if (a.cross1 >= 0 && operand(a.cross1) != result + a.cross1Add) { why = std::string(a.name) + ": the signature's operands disagree"; return false; }
      if (a.cross2 >= 0 && operand(a.cross2) != result + a.cross2Add) { why = std::string(a.name) + ": the signature's operands disagree"; return false; }
      if (result < L::ImageBase || result >= L::ImageBase + L::ImageSize) { why = std::string(a.name) + ": operand outside the image"; return false; }
    }
    found[ai] = result;
    Log("64-bit anchor %-16s RVA 0x%llx via %s%s", a.name, (unsigned long long)(result - L::ImageBase), how,
        a.rip >= 0 ? (result - L::ImageBase == a.knownTarget ? " (matches the studied build)" : " (DIFFERS from the studied build)")
                   : (at - (uint8_t*)L::ImageBase == (intptr_t)a.knownRva ? " (matches the studied build)" : " (DIFFERS from the studied build)"));
  }
  L::ProcessInternal = found[0]; L::ProcessEvent = found[1]; L::GMalloc = found[2];
  L::GNames = found[3]; L::GObjects = found[4]; L::GErrorHist = found[5];
  return true;
}

// Derives the layout offsets that were not measured directly, from the live reflection data.
static bool Verify64Layout(Reflection* r, std::string& why) {
  auto className = [&](uintptr_t o) { return o ? r->Name(R<uintptr_t>(o + L::Class)) : std::string(); };
  // ---- SuperField: the field of UStruct that holds Object for Actor, Actor for Pawn, ...
  static const char* pairs[][2] = {{"actor", "object"}, {"pawn", "actor"}, {"controller", "actor"}, {"playercontroller", "controller"}, {"object", ""}};
  std::vector<int> good;
  int usable = 0;
  for (auto& pr : pairs) if (r->classes.count(pr[0]) && (!*pr[1] || r->classes.count(pr[1]))) usable++;
  if (usable < 4) { why = "Actor/Pawn/Controller/Object classes not all present in the reflection snapshot"; return false; }
  for (int off = 0x58; off <= 0x98; off += 4) {
    bool ok = true;
    for (auto& pr : pairs) {
      auto it = r->classes.find(pr[0]);
      if (it == r->classes.end() || (*pr[1] && !r->classes.count(pr[1]))) continue;
      bool any = false;
      for (uintptr_t c : it->second) {
        uintptr_t v = R<uintptr_t>(c + off);
        if (!*pr[1]) any |= v == 0;
        else for (uintptr_t sup : r->classes[pr[1]]) any |= v == sup;
      }
      if (!any) { ok = false; break; }
    }
    if (ok) good.push_back(off);
  }
  { std::string l; for (int g : good) { char b[16]; snprintf(b, sizeof b, " 0x%x", g); l += b; } Log("Layout check: SuperField candidates:%s", l.empty() ? " none" : l.c_str()); }
  if (std::find(good.begin(), good.end(), L::Super) != good.end()) { /* default confirmed */ }
  else if (good.size() == 1) { Log("Layout check: SuperField is 0x%x, not the expected 0x%x; using the derived value", good[0], L::Super); L::Super = good[0]; }
  else { why = "SuperField offset not found or ambiguous"; return false; }

  // ---- sample properties by kind
  std::vector<uintptr_t> arr, boo, obj, str, ints;
  for (auto& [owner, byName] : r->props)
    for (auto& [n, p] : byName) {
      std::string k = className(p);
      auto add = [&](std::vector<uintptr_t>& v) { if (v.size() < 400) v.push_back(p); };
      if (k == "ArrayProperty") add(arr); else if (k == "BoolProperty") add(boo); else if (k == "ObjectProperty") add(obj);
      else if (k == "StructProperty") add(str); else if (k == "IntProperty") add(ints);
    }
  if (arr.size() < 10 || boo.size() < 10 || obj.size() < 10) { why = "too few Array/Bool/Object properties to check PropExtra"; return false; }
  auto frac = [&](const std::vector<uintptr_t>& v, auto pred) { size_t ok = 0; for (uintptr_t p : v) ok += pred(p) ? 1 : 0; return v.empty() ? 1.0 : double(ok) / v.size(); };
  std::vector<int> extra;
  for (int off = 0x98; off <= 0x120; off += 4) {
    bool ok = frac(arr, [&](uintptr_t p) { std::string c = className(R<uintptr_t>(p + off)); return c.size() > 8 && c.compare(c.size() - 8, 8, "Property") == 0; }) >= 0.9
           && frac(boo, [&](uintptr_t p) { uint32_t m = R<uint32_t>(p + off); return m && !(m & (m - 1)); }) >= 0.9
           && frac(obj, [&](uintptr_t p) { return className(R<uintptr_t>(p + off)) == "Class"; }) >= 0.9;
    if (ok && str.size() >= 10) ok = frac(str, [&](uintptr_t p) { return className(R<uintptr_t>(p + off)) == "ScriptStruct"; }) >= 0.9;
    if (ok) extra.push_back(off);
  }
  { std::string l; for (int g : extra) { char b[16]; snprintf(b, sizeof b, " 0x%x", g); l += b; } Log("Layout check: PropExtra candidates:%s", l.empty() ? " none" : l.c_str()); }
  if (std::find(extra.begin(), extra.end(), L::PropExtra) != extra.end()) {}
  else if (extra.size() == 1) { Log("Layout check: PropExtra is 0x%x, not the expected 0x%x; using the derived value", extra[0], L::PropExtra); L::PropExtra = extra[0]; }
  else { why = "PropExtra offset not found or ambiguous"; return false; }

  // ---- element sizes, flags and function parameter sizes
  struct SizeCase { const char* kind; int size; };
  static const SizeCase sizes[] = {{"IntProperty", 4}, {"FloatProperty", 4}, {"BoolProperty", 4}, {"ByteProperty", 1}, {"NameProperty", 8},
                                   {"ObjectProperty", 8}, {"ClassProperty", 8}, {"StrProperty", 16}, {"ArrayProperty", 16}};
  size_t total = 0, okSize = 0, okDim = 0;
  for (auto& [owner, byName] : r->props)
    for (auto& [n, p] : byName) {
      std::string k = className(p);
      for (auto& sc : sizes) if (k == sc.kind) {
        total++;
        okSize += R<int32_t>(p + L::ElementSize) == sc.size;
        int dim = R<int32_t>(p + L::ArrayDim); okDim += dim >= 1 && dim < 100000;
      }
    }
  if (total < 100 || okSize < total * 95 / 100 || okDim < total * 95 / 100) {
    char m[160]; snprintf(m, sizeof m, "ElementSize/ArrayDim do not fit (%d of %d sizes, %d dims ok)", (int)okSize, (int)total, (int)okDim); why = m; return false;
  }
  size_t fnTotal = 0, fnOk = 0;
  for (auto& [n, fns] : r->functions) for (uintptr_t f : fns) {
    auto p = r->props.find(f);
    if (p == r->props.end()) continue;
    int end = 0; bool any = false;
    for (auto& [pn, prop] : p->second)
      if (R<uint32_t>(prop + L::PropFlags) & 0x80) { // CPF_Parm
        any = true;
        end = std::max(end, R<int32_t>(prop + L::PropOffset) + R<int32_t>(prop + L::ElementSize) * R<int32_t>(prop + L::ArrayDim));
      }
    if (!any) continue;
    fnTotal++;
    int ps = R<uint16_t>(f + L::ParmsSize);
    fnOk += ps >= end && ps <= end + 8;
  }
  if (fnTotal < 100 || fnOk < fnTotal * 90 / 100) {
    char m[160]; snprintf(m, sizeof m, "UFunction.ParmsSize / property Offset / PropertyFlags do not fit (%d of %d functions)", (int)fnOk, (int)fnTotal); why = m; return false;
  }
  Log("Layout check passed: SuperField 0x%x, PropExtra 0x%x, %d of %d element sizes, %d of %d parameter blocks", L::Super, L::PropExtra, (int)okSize, (int)total, (int)fnOk, (int)fnTotal);
  return true;
}
#endif

// ================================================================ background mode (forge.ini [Forge] Background=1)
// The game's exclusive fullscreen is what makes a second game window hang at the splash while another window is in front.
// "Borderless fullscreen" (UDKCDTSettings.ini [UDKGame.CDTSettingsManager] bBorderless=True) uses a normal D3D window instead.
// The engine reads that key very early and ignores a -borderless switch, so the loader sets the key in the user's live ini
// (Documents\Dungeon Defenders\Config) before the engine reads it. The old value is remembered in Config\forge.borderless.orig next to it (both builds share it)
// and put back by the first start that has Background=0 (default). Pure text edit of one line, nothing else in the file changes.
static bool EditBorderlessLine(const wchar_t* from, const wchar_t* to) { // returns true when a line was changed
  wchar_t docs[MAX_PATH];
  if (FAILED(SHGetFolderPathW(nullptr, CSIDL_PERSONAL, nullptr, 0, docs))) return false;
  wchar_t path[MAX_PATH], tmp[MAX_PATH];
  swprintf(path, MAX_PATH, L"%ls\\Dungeon Defenders\\Config\\UDKCDTSettings.ini", docs);
  swprintf(tmp, MAX_PATH, L"%ls.forge.tmp", path);
  FILE* f = _wfopen(path, L"rb");
  if (!f) return false;
  std::string s; char buf[8192]; size_t n;
  while ((n = fread(buf, 1, sizeof buf, f)) > 0) s.append(buf, n);
  fclose(f);
  char key[64], want[64], repl[64];
  snprintf(want, sizeof want, "bBorderless=%ls", from);
  snprintf(repl, sizeof repl, "bBorderless=%ls", to);
  size_t at = 0; bool done = false;
  while ((at = s.find("bBorderless=", at)) != std::string::npos) {
    bool lineStart = at == 0 || s[at - 1] == '\n';
    if (lineStart && _strnicmp(s.c_str() + at, want, strlen(want)) == 0) {
      size_t endv = at + strlen(want);
      if (endv >= s.size() || s[endv] == '\r' || s[endv] == '\n' || s[endv] == ' ') { s.replace(at, strlen(want), repl); done = true; break; }
    }
    at += 12;
  }
  (void)key;
  if (!done) return false;
  if (FILE* o = _wfopen(tmp, L"wb")) {
    bool ok = fwrite(s.data(), 1, s.size(), o) == s.size();
    fclose(o);
    if (ok && MoveFileExW(tmp, path, MOVEFILE_REPLACE_EXISTING)) return true;
    DeleteFileW(tmp);
  }
  return false;
}
static void ApplyBackgroundMode() {
  wchar_t marker[MAX_PATH];
  { wchar_t docs[MAX_PATH]; if (FAILED(SHGetFolderPathW(nullptr, CSIDL_PERSONAL, nullptr, 0, docs))) return; swprintf(marker, MAX_PATH, L"%ls\\Dungeon Defenders\\Config\\forge.borderless.orig", docs); } // shared by the 32 and 64-bit builds
  bool have = GetFileAttributesW(marker) != INVALID_FILE_ATTRIBUTES;
  if (Setting(L"Forge", L"Background", 0)) {
    if (EditBorderlessLine(L"False", L"True")) {
      if (FILE* m = _wfopen(marker, L"w")) { fputs("bBorderless=False\n", m); fclose(m); }
      bgNote = "Background=1: bBorderless set to True in the game's ini (borderless window, the game keeps running behind other windows)";
    } else bgNote = "Background=1: bBorderless is already True (or the ini was not found), nothing changed";
  } else if (have) {
    if (EditBorderlessLine(L"True", L"False")) bgNote = "Background=0: bBorderless put back to False (it was set by Background=1)";
    else bgNote = "Background=0: bBorderless could not be put back (edit UDKCDTSettings.ini by hand)";
    DeleteFileW(marker);
  }
}

// ================================================================ background thread
static void WriteDefaults() {
  if (GetFileAttributesW(iniPath) == INVALID_FILE_ATTRIBUTES)
    if (FILE* f = _wfopen(iniPath, L"w")) {
      fputs("; Forge settings. Mod changes are picked up while the game runs.\n"
            "[Forge]\n; 1 = press Play on the launcher automatically\nSkipLauncher=1\n; 1 = skip the startup videos\nSkipIntro=1\n; 1 = mods may read and write structs and lists (new; off until tested in the game)\nStructs=0\n; 1 = keep running while another window is in front (sets the game ini to borderless fullscreen; put back when 0)\nBackground=0\n; 1 = load no mods at all (to find out whether a mod breaks the game)\nSafeMode=0\n; 1 = start in safe mode once when the last start never got past the first 20 seconds\nAutoSafeMode=0\n\n"
            "; Switch single mods off with <modname>=0\n[Mods]\n", f);
      fclose(f);
    }
}

// true when the pid written in the boot marker belongs to another running copy of this same exe (two starts overlapping: not a failed boot)
static bool MarkerOwnerRunning() {
  unsigned long pid = 0;
  if (FILE* f = _wfopen(markerPath, L"r")) { if (fscanf(f, "pid %lu", &pid) != 1) pid = 0; fclose(f); }
  if (!pid || pid == GetCurrentProcessId()) return false;
  HANDLE h = OpenProcess(SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, FALSE, (DWORD)pid);
  if (!h) return false;
  bool alive = WaitForSingleObject(h, 0) == WAIT_TIMEOUT;
  if (alive) {   // a recycled pid of some other program does not count
    wchar_t other[MAX_PATH], mine[MAX_PATH]; DWORD n = MAX_PATH;
    alive = QueryFullProcessImageNameW(h, 0, other, &n) && GetModuleFileNameW(nullptr, mine, MAX_PATH) && _wcsicmp(other, mine) == 0;
  }
  CloseHandle(h);
  return alive;
}
static int bootSeconds = 20;
static DWORD WINAPI BootWatch(LPVOID) {
  Sleep(bootSeconds * 1000);
  if (!InterlockedCompareExchange(&crashSeen, 0, 0) && DeleteFileW(markerPath)) { Log("Boot check passed: the game ran for %d seconds (forge.booting cleared)", bootSeconds); GuardMarkGood(); }
  return 0;
}
static DWORD WINAPI Start(LPVOID) {
  QueryPerformanceFrequency(&freq);
  wchar_t exe[MAX_PATH];
  GetModuleFileNameW(nullptr, exe, MAX_PATH);
  Log("Forge loader started in %ls (pid %lu), %s", exe, GetCurrentProcessId(), LUA_RELEASE);
  if (bgNote) Log("%s", bgNote);
  WriteDefaults();
  { // boot guard: the marker exists until the game has run for 20 seconds; one left behind means the last start did not get that far
    bootSeconds = Setting(L"Forge", L"BootCheckSeconds", 20); if (bootSeconds < 5) bootSeconds = 5; if (bootSeconds > 120) bootSeconds = 120;
    bool leftBehind = GetFileAttributesW(markerPath) != INVALID_FILE_ATTRIBUTES && !MarkerOwnerRunning();
    long long markerStarted = 0;
    if (leftBehind) { if (FILE* mf = _wfopen(markerPath, L"r")) { unsigned long pid = 0; long long st = 0; if (fscanf(mf, "pid %lu started %lld", &pid, &st) == 2) markerStarted = st; fclose(mf); }
      if (!markerStarted) { WIN32_FILE_ATTRIBUTE_DATA md; if (GetFileAttributesExW(markerPath, GetFileExInfoStandard, &md)) markerStarted = EpochOf(md.ftLastWriteTime); } }
    GuardOnStart(markerStarted, leftBehind);
    if (leftBehind) {
      bool autoSafe = Setting(L"Forge", L"AutoSafeMode", 0) != 0;
      Log("WARNING: the previous run did not get past startup (ForgeMods\\forge.booting was left behind): the game probably crashed or was closed while starting. %s",
          autoSafe ? "AutoSafeMode=1: starting in safe mode (no mods) this time." : "Set AutoSafeMode=1 in forge.ini to start without mods automatically after such a failure, or SafeMode=1 to do it yourself.");
      if (autoSafe) safeModeAuto = true;
    }
    if (FILE* f = _wfopen(markerPath, L"w")) { fprintf(f, "pid %lu started %lld\n", GetCurrentProcessId(), (long long)time(nullptr)); fclose(f); }
    if (HANDLE t = CreateThread(nullptr, 0, BootWatch, nullptr, 0, nullptr)) CloseHandle(t);
  }
#ifdef _WIN64
  std::string why;
  bool anchorsOk = Resolve64(why);
  if (!anchorsOk) Log("64-bit layout check failed: %s", why.c_str());
#endif
  WatchExit();
  PressPlay();
#ifdef _WIN64
  if (!anchorsOk) { Log("Hooks are off; the game is unaffected."); return 0; }
#endif
  for (int tries = 0;; tries++) {
    Sleep(1000);
    // wait cheaply until the game has loaded its classes, then take one snapshot
    if (R<int32_t>(L::GObjects + L::ArrNum) > 100000 && R<int32_t>(L::GNames + L::ArrNum) > 20000 && BuildReflection()) {
      if (refl->classes.count("dundefplayer")) break;
      Sleep(4000); // snapshot taken too early: wait a little longer before another
    }
    if (tries == 120) { Log("Gave up: engine tables not found. Hooks are off; the game is unaffected."); return 0; }
  }
  Log("Engine tables found: %d names, %d objects", refl->nameCount, (int)refl->objs.size());
#ifdef _WIN64
  if (!Verify64Layout(refl, why)) { Log("64-bit layout check failed: %s", why.c_str()); Log("Hooks are off; the game is unaffected."); return 0; }
#endif
  // the shared routine every plain script function runs through
  std::unordered_map<uintptr_t, int> votes;
  for (auto& [n, fns] : refl->functions) for (uintptr_t f : fns) {
    uintptr_t code = R<uintptr_t>(f + L::Func);
#ifdef _WIN64
    if (code >= L::ImageBase && code < L::ImageBase + L::ImageSize) votes[code]++;
#else
    if (code >= 0x400000 && code < 0x2000000) votes[code]++;
#endif
  }
  for (auto& v : votes) if (!scriptFunc || v.second > votes[scriptFunc]) scriptFunc = v.first;
#ifdef _WIN64
  Log("ProcessInternal: scan says %p, UFunction::Func vote says %p (%d votes)", (void*)L::ProcessInternal, (void*)scriptFunc, scriptFunc ? votes[scriptFunc] : 0);
  if (scriptFunc != L::ProcessInternal) { Log("64-bit layout check failed: the voted script routine differs from the scanned ProcessInternal"); Log("Hooks are off; the game is unaffected."); return 0; }
#endif
  ResolveHooks();
  if (!scriptFunc || !tickFn || !Detour()) { Log("Hooks are off; the game is unaffected."); return 0; }
#ifdef _WIN64
  { // ProcessEvent is vtable slot 65: plenty of plain objects must agree with the scanned address
    int sampled = 0, agree = 0;
    for (size_t i = 0; i < refl->objs.size() && sampled < 3000; i++) {
      uintptr_t o = refl->objs[i]; if (!o) continue;
      uintptr_t vt = R<uintptr_t>(o); if (!vt) continue;
      sampled++; agree += R<uintptr_t>(vt + 65 * sizeof(uintptr_t)) == L::ProcessEvent;
    }
    canCall = agree >= 50 && agree * 5 >= sampled;
    Log("ProcessEvent: %d of %d sampled objects have it in vtable slot 65", agree, sampled);
  }
#else
  canCall = memcmp((void*)L::ProcessEvent, L::ProcessEventStart, sizeof L::ProcessEventStart) == 0;
#endif
  Log("Calling game functions: %s", canCall ? "available" : "off (unexpected game build)");
  Log("Console commands %s", consoleFn ? "available" : "not found (the console class is not loaded)");

  FILETIME stamp = ModsStamp();
  DWORD lastBuild = GetTickCount();
  for (;;) {
    Sleep(500);
    // classes keep loading with each level: refresh the snapshot now and then
    int count = R<int32_t>(L::GObjects + L::ArrNum);
    // new FNames appear after the objects (a level creates the names of its Kismet events when it initialises, for example): an FName index past the
    // snapshot reads as an empty text, so a name-only change also rebuilds, at most every 30 seconds
    int namesNow = R<int32_t>(L::GNames + L::ArrNum);
    if (((count != (int)refl->objs.size() && GetTickCount() - lastBuild > 10000) || (namesNow != refl->nameCount && GetTickCount() - lastBuild > 30000))) {
      if (BuildReflection()) InterlockedExchange(&wantedChanged, 1);
      lastBuild = GetTickCount();
    }
    if (InterlockedExchange(&wantedChanged, 0)) ResolveHooks();
    FILETIME now = ModsStamp();
    if (CompareFileTime(&now, &stamp) != 0) { stamp = now; InterlockedExchange(&reloadWanted, 1); Log("Mod files changed: reloading"); }
  }
}

extern "C" BOOL WINAPI DllMain(HINSTANCE self, DWORD reason, LPVOID) {
  if (reason == DLL_PROCESS_ATTACH) {
    DisableThreadLibraryCalls(self);
    InitializeCriticalSection(&logLock);
    AddVectoredExceptionHandler(1, CrashLogger);
    GetModuleFileNameW(nullptr, gameDir, MAX_PATH);
    if (wchar_t* slash = wcsrchr(gameDir, L'\\')) *slash = 0;
    wchar_t base[MAX_PATH];
    swprintf(base, MAX_PATH, L"%ls\\ForgeMods", gameDir);
    CreateDirectoryW(base, nullptr);
    swprintf(modsDir, MAX_PATH, L"%ls\\mods", base);
    CreateDirectoryW(modsDir, nullptr);
    swprintf(iniPath, MAX_PATH, L"%ls\\forge.ini", base);
    swprintf(markerPath, MAX_PATH, L"%ls\\forge.booting", base);
    swprintf(settingsPath, MAX_PATH, L"%ls\\settings.ini", base);
    // Videos left hidden by an earlier crash are put back first; only the first running copy hides them.
    HANDLE owner = CreateMutexW(nullptr, TRUE, L"Local\\ForgeIntroVideos");
    if (owner && GetLastError() != ERROR_ALREADY_EXISTS) {
      introOwner = owner;
      MoveIntro(false);
      if (Setting(L"Forge", L"SkipIntro", 1)) MoveIntro(true);
    } else if (owner) CloseHandle(owner);
    ApplyBackgroundMode();
    swprintf(bridgeDir, MAX_PATH, L"%ls\\bridge", base);
    CreateDirectoryW(bridgeDir, nullptr);
    if (HANDLE t = CreateThread(nullptr, 0, Start, nullptr, 0, nullptr)) CloseHandle(t);
  }
  if (reason == DLL_PROCESS_DETACH) { // no logging here: other threads may hold the lock
    RestoreIntroIfOwned();
    if (!crashSeen) DeleteFileW(markerPath); // a normal exit during startup is not a boot failure
  }
  return TRUE;
}

// ================================================================ dinput8 forwarding
static FARPROC Real(const char* name) {
  if (!real) {
    wchar_t sys[MAX_PATH];
    GetSystemDirectoryW(sys, MAX_PATH);
    wcscat(sys, L"\\dinput8.dll");
    real = LoadLibraryW(sys);
  }
  return real ? GetProcAddress(real, name) : nullptr;
}
extern "C" HRESULT WINAPI DirectInput8Create(HINSTANCE inst, DWORD ver, REFIID iid, LPVOID* out, LPUNKNOWN outer) {
  using Fn = HRESULT(WINAPI*)(HINSTANCE, DWORD, REFIID, LPVOID*, LPUNKNOWN);
  auto fn = (Fn)Real("DirectInput8Create");
  return fn ? fn(inst, ver, iid, out, outer) : E_FAIL;
}
extern "C" HRESULT WINAPI DllCanUnloadNow() {
  auto fn = (HRESULT(WINAPI*)())Real("DllCanUnloadNow");
  return fn ? fn() : S_FALSE;
}
extern "C" HRESULT WINAPI DllGetClassObject(REFCLSID c, REFIID i, LPVOID* o) {
  auto fn = (HRESULT(WINAPI*)(REFCLSID, REFIID, LPVOID*))Real("DllGetClassObject");
  return fn ? fn(c, i, o) : E_FAIL;
}
extern "C" HRESULT WINAPI DllRegisterServer() {
  auto fn = (HRESULT(WINAPI*)())Real("DllRegisterServer");
  return fn ? fn() : E_FAIL;
}
extern "C" HRESULT WINAPI DllUnregisterServer() {
  auto fn = (HRESULT(WINAPI*)())Real("DllUnregisterServer");
  return fn ? fn() : E_FAIL;
}
