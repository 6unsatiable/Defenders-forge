// Offline test of the struct / list marshalling (obj:get on structs, obj:array, forge.call with structs and lists)
// against SYNTHETIC engine memory: fake UProperty / UStruct objects with the real field offsets of the build being
// tested (32-bit or 64-bit), a fake GObjects table, a fake engine allocator that poisons freed blocks, and a fake
// ProcessEvent. The Lua API is driven exactly as a mod would. Build/run: tests/run_tests.sh
// With -DLEGACY_BUILD the same engine and the same legacy scripts run against the loader as it was before structs and
// lists existed (../proxy.pre-structs.cpp.bak plus the three test seams), to show the old surface answers identically.
#define FORGE_TEST 1
#define main loader_unused_main
#ifdef LEGACY_BUILD
#include "../build/test/legacy_proxy.cpp"
static bool structsOn = false;
static std::unordered_map<uintptr_t, int> kindCache;
static bool ReadText(const uint8_t* at, std::string& out) { out = FString((uint8_t*)at); return true; }
#else
#include "../proxy.cpp"
#endif
#undef main
#include <map>
#include <set>

static int fails = 0, checks = 0;
#define CHECK(c) do { checks++; if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); fails++; } } while (0)

// ---------------------------------------------------------------- fake engine allocator
// Every block is garbage-filled when handed out; a block that is reallocated is poisoned and never reused, so any
// use of an old pointer reads 0xDD; freeing or reallocating something the allocator never handed out is counted.
static std::map<void*, size_t> liveBlocks;
static std::vector<std::pair<void*, size_t>> deadBlocks;
static int badFrees = 0, reallocs = 0, allocs = 0;
static void* TA_alloc(size_t n) { void* p = malloc(n ? n : 1); memset(p, 0xCD, n); liveBlocks[p] = n; allocs++; return p; }
static void* TA_realloc(void* o, size_t n) {
  auto it = liveBlocks.find(o);
  if (it == liveBlocks.end()) { badFrees++; return nullptr; }
  size_t old = it->second;
  void* p = malloc(n ? n : 1);
  memset(p, 0xCD, n);
  memcpy(p, o, std::min(old, n));
  memset(o, 0xDD, old);
  liveBlocks.erase(it);
  deadBlocks.push_back({o, old});
  liveBlocks[p] = n;
  reallocs++;
  return p;
}
static TestAlloc fakeAlloc = {TA_alloc, TA_realloc};
static bool IsLive(const void* p) { return liveBlocks.count((void*)p) != 0; }

// ---------------------------------------------------------------- fake engine objects
static const size_t PS = sizeof(uintptr_t);
static std::vector<uintptr_t> gObjs;
static uint8_t gHdr[64];
static Reflection* FR = nullptr;
static uint8_t* Blob(size_t n) { auto* b = (uint8_t*)calloc(n + 64, 1); return b; }
static int Nm(const char* s) {
  auto key = Lower(s);
  auto it = FR->nameIndex.find(key);
  if (it != FR->nameIndex.end()) return it->second;
  FR->text.push_back(s);
  int i = (int)FR->text.size() - 1;
  FR->nameIndex[key] = i;
  return i;
}
static uintptr_t NewObj(const char* name, uintptr_t cls, uintptr_t outer, size_t size = 0x200) {
  uint8_t* o = Blob(size);
  int slot = (int)gObjs.size();
  gObjs.push_back((uintptr_t)o);
  int32_t nm = Nm(name);
  memcpy(o + L::Name, &nm, 4);
  memcpy(o + L::Class, &cls, PS);
  memcpy(o + L::Outer, &outer, PS);
  memcpy(o + indexOff, &slot, 4);
  uintptr_t d = (uintptr_t)gObjs.data(); int32_t n = (int32_t)gObjs.size();
  memcpy(gHdr, &d, PS); memcpy(gHdr + L::ArrNum, &n, 4);
  return (uintptr_t)o;
}
static std::map<std::string, uintptr_t> propClasses;
static uintptr_t PC(const char* kind) {
  auto it = propClasses.find(kind);
  if (it != propClasses.end()) return it->second;
  return propClasses[kind] = NewObj(kind, 0, 0);
}
static int32_t SZ_ARR() { return (int32_t)(L::ArrNum + 8); }
static uintptr_t MkProp(uintptr_t owner, const char* kind, const char* name, int off, int dim, int esize, uintptr_t extra = 0, uint32_t flags = 0, uint32_t mask = 0) {
  uintptr_t p = NewObj(name, PC(kind), owner);
  auto* b = (uint8_t*)p;
  memcpy(b + L::ArrayDim, &dim, 4); memcpy(b + L::ElementSize, &esize, 4); memcpy(b + L::PropOffset, &off, 4); memcpy(b + L::PropFlags, &flags, 4);
  if (!strcmp(kind, "BoolProperty")) memcpy(b + L::PropExtra, &mask, 4); else memcpy(b + L::PropExtra, &extra, PS);
  FR->props[owner][Lower(name)] = p;
  return p;
}
static uintptr_t MkStruct(const char* name, uintptr_t super = 0) {
  uintptr_t s = NewObj(name, PC("ScriptStruct"), 0);
  memcpy((uint8_t*)s + L::Super, &super, PS);
  return s;
}
static uintptr_t MkClass(const char* name, uintptr_t super = 0) {
  uintptr_t c = NewObj(name, PC("Class"), 0);
  memcpy((uint8_t*)c + L::Super, &super, PS);
  FR->classes[Lower(name)].push_back(c);
  return c;
}
struct Lay { int off = 0; int Add(int size, int align = 4) { off = (off + align - 1) / align * align; int o = off; off += size; return o; } };
static uintptr_t MkList(uintptr_t owner, const char* name, int off, const char* innerKind, int innerSize, uintptr_t innerExtra = 0, uint32_t innerMask = 0) {
  uintptr_t arr = MkProp(owner, "ArrayProperty", name, off, 1, SZ_ARR(), 0);
  uintptr_t inner = MkProp(arr, innerKind, "Inner", 0, 1, innerSize, innerExtra, 0, innerMask);
  memcpy((uint8_t*)arr + L::PropExtra, &inner, PS);
  return arr;
}

// the test types
struct Offsets { int F, Tag, Name, Mult, Wave, Levels, Unlocks, Sub, Subs, Kind, Nm, Ref, Pos, Grid, Subl, size; } O;
static uintptr_t stRotator, stColor, stInner, stEntry, stVector, clsHolder, clsThing, clsOther, clsFn;
static uintptr_t stChain[9];
static int holderOff[32];
enum { H_Entries, H_Ints, H_Strs, H_Objs, H_Single, H_Count, H_V, H_Inners, H_Bytes, H_Bools, H_Chain, H_Names, H_Flags, H_Speed, H_Level, H_Nm, H_Target, H_Title, H_Rot, H_Col, H_Cls };
static uintptr_t hProps[32];
static uintptr_t holder, thing1, thing2, other1;

static int fnCalls = 0;
static uintptr_t fnTake, fnGetInts, fnAdd;
static struct { int e, nums, o, outs, n, ret, size; } TK;
static std::string seenTag; static int seenWave = -1; static std::vector<int> seenLevels, seenNums; static int seenN = -1;

static void PutStr(uint8_t* at, const wchar_t* w) {
  size_t n = wcslen(w) + 1;
  auto* b = (wchar_t*)TA_alloc(n * 2);
  memcpy(b, w, n * 2);
  int32_t n32 = (int32_t)n;
  memcpy(at, &b, PS); memcpy(at + L::ArrNum, &n32, 4); memcpy(at + L::ArrNum + 4, &n32, 4);
}
static void PutInts(uint8_t* hdr, std::initializer_list<int> v) {
  int32_t n = (int32_t)v.size();
  auto* b = (int32_t*)TA_alloc(std::max<size_t>(1, v.size()) * 4);
  int i = 0; for (int x : v) b[i++] = x;
  memcpy(hdr, &b, PS); memcpy(hdr + L::ArrNum, &n, 4); memcpy(hdr + L::ArrNum + 4, &n, 4);
}
static std::string GetStr(const uint8_t* at) { std::string s; return ReadText(at, s) ? s : "<damaged>"; }
static std::vector<int> GetInts(const uint8_t* hdr) {
  uintptr_t d; int32_t n; memcpy(&d, hdr, PS); memcpy(&n, hdr + L::ArrNum, 4);
  std::vector<int> v; for (int i = 0; i < n; i++) v.push_back(((int32_t*)d)[i]);
  return v;
}
static int32_t I32(const uint8_t* at) { int32_t v; memcpy(&v, at, 4); return v; }
static int32_t ArrNumOf(const uint8_t* hdr) { return I32(hdr + L::ArrNum); }
static int32_t ArrMaxOf(const uint8_t* hdr) { return I32(hdr + L::ArrNum + 4); }
static uintptr_t ArrDataOf(const uint8_t* hdr) { uintptr_t d; memcpy(&d, hdr, PS); return d; }

#ifdef _WIN64
static void FakePE(void* self, uintptr_t fn, void* parms, void* result) {
#else
static void __fastcall FakePE(void* self, void*, uintptr_t fn, void* parms, void* result) {
#endif
  (void)self; (void)result;
  auto* pr = (uint8_t*)parms;
  fnCalls++;
  if (fn == fnTake) {
    seenTag = GetStr(pr + TK.e + O.Tag); seenWave = I32(pr + TK.e + O.Wave); seenLevels = GetInts(pr + TK.e + O.Levels);
    seenNums = GetInts(pr + TK.nums); seenN = I32(pr + TK.n);
    // out Entry: pretend the function filled it
    memset(pr + TK.o, 0, O.size);
    PutStr(pr + TK.o + O.Tag, L"out-tag"); *(int32_t*)(pr + TK.o + O.Wave) = 99; PutInts(pr + TK.o + O.Levels, {5, 6, 7});
    PutInts(pr + TK.outs, {11, 22});
    // return Entry
    memset(pr + TK.ret, 0, O.size);
    PutStr(pr + TK.ret + O.Tag, L"ret-tag"); *(int32_t*)(pr + TK.ret + O.Wave) = 42; PutInts(pr + TK.ret + O.Levels, {7, 8});
    *(int32_t*)(pr + TK.ret + O.Sub) = 321;
    *(uint32_t*)(pr + TK.ret + O.F) = 2;
  } else if (fn == fnGetInts) {
    PutInts(pr, {3, 1, 4, 1, 5});
  } else if (fn == fnAdd) {
    int32_t a = I32(pr), b = I32(pr + 4);
    float f = (float)(a + b) + 0.5f;
    memcpy(pr + 8, &f, 4);
  }
}

static void BuildEngine() {
  gObjs.clear(); gObjs.reserve(100000); propClasses.clear(); kindCache.clear();
  FR = new Reflection();
  FR->text.push_back("None"); FR->nameIndex["none"] = 0;
  refl = FR;
  indexOff = 0x18;
  memset(gHdr, 0, sizeof gHdr);
  L::GObjects = (uintptr_t)gHdr;
  gObjs.push_back(0); // slot 0 stays empty
  testAlloc = &fakeAlloc;
  canCall = true;
  structsOn = true;
  L::ProcessEvent = (uintptr_t)&FakePE;
#ifdef _WIN64
  L::ImageBase = 0; L::ImageSize = 0;
#endif

  stInner = MkStruct("Inner");
  { Lay l; int a = l.Add(4), b = l.Add(4); MkProp(stInner, "IntProperty", "A", a, 1, 4); MkProp(stInner, "FloatProperty", "B", b, 1, 4); }
  stVector = MkStruct("Vector");
  { MkProp(stVector, "FloatProperty", "X", 0, 1, 4); MkProp(stVector, "FloatProperty", "Y", 4, 1, 4); MkProp(stVector, "FloatProperty", "Z", 8, 1, 4); }
  clsThing = MkClass("Thing"); clsOther = MkClass("Other");
  stEntry = MkStruct("Entry");
  {
    Lay l;
    O.F = l.Add(4); MkProp(stEntry, "BoolProperty", "F1", O.F, 1, 4, 0, 0, 1); MkProp(stEntry, "BoolProperty", "F2", O.F, 1, 4, 0, 0, 2);
    O.Tag = l.Add(SZ_ARR()); MkProp(stEntry, "StrProperty", "Tag", O.Tag, 1, SZ_ARR());
    O.Name = l.Add(SZ_ARR()); MkProp(stEntry, "StrProperty", "Name", O.Name, 1, SZ_ARR());
    O.Mult = l.Add(4); MkProp(stEntry, "FloatProperty", "Mult", O.Mult, 1, 4);
    O.Wave = l.Add(4); MkProp(stEntry, "IntProperty", "Wave", O.Wave, 1, 4);
    O.Levels = l.Add(SZ_ARR()); MkList(stEntry, "Levels", O.Levels, "IntProperty", 4);
    O.Unlocks = l.Add(SZ_ARR()); MkList(stEntry, "Unlocks", O.Unlocks, "StrProperty", SZ_ARR());
    O.Sub = l.Add(8); MkProp(stEntry, "StructProperty", "Sub", O.Sub, 1, 8, stInner);
    O.Subs = l.Add(16); MkProp(stEntry, "StructProperty", "Subs", O.Subs, 2, 8, stInner);
    O.Kind = l.Add(1, 1); MkProp(stEntry, "ByteProperty", "Kind", O.Kind, 1, 1);
    O.Nm = l.Add(8); MkProp(stEntry, "NameProperty", "Nm", O.Nm, 1, 8);
    O.Ref = l.Add((int)PS); MkProp(stEntry, "ObjectProperty", "Ref", O.Ref, 1, (int)PS, clsThing);
    O.Pos = l.Add(12); MkProp(stEntry, "StructProperty", "Pos", O.Pos, 1, 12, stVector);
    O.Grid = l.Add(12); MkProp(stEntry, "IntProperty", "Grid", O.Grid, 3, 4);
    O.Subl = l.Add(SZ_ARR()); MkList(stEntry, "Subl", O.Subl, "StructProperty", 8, stInner);
    O.size = (l.off + 7) / 8 * 8;
  }
  // a chain of structs nested 8 deep: C0 { V, Next: C1 { V, Next: C2 ... C8 { V } } }
  { int size[9]; size[8] = 4; for (int i = 7; i >= 0; i--) size[i] = 4 + size[i + 1];
    for (int i = 8; i >= 0; i--) {
      char n[16]; snprintf(n, sizeof n, "C%d", i);
      stChain[i] = MkStruct(n);
      MkProp(stChain[i], "IntProperty", "V", 0, 1, 4);
      if (i < 8) MkProp(stChain[i], "StructProperty", "Next", 4, 1, size[i + 1], stChain[i + 1]);
    } }

  clsHolder = MkClass("Holder");
  { Lay l; l.off = 0x100;
    holderOff[H_Entries] = l.Add(SZ_ARR()); hProps[H_Entries] = MkList(clsHolder, "Entries", holderOff[H_Entries], "StructProperty", O.size, stEntry);
    holderOff[H_Ints] = l.Add(SZ_ARR()); hProps[H_Ints] = MkList(clsHolder, "Ints", holderOff[H_Ints], "IntProperty", 4);
    holderOff[H_Strs] = l.Add(SZ_ARR()); hProps[H_Strs] = MkList(clsHolder, "Strs", holderOff[H_Strs], "StrProperty", SZ_ARR());
    holderOff[H_Objs] = l.Add(SZ_ARR()); hProps[H_Objs] = MkList(clsHolder, "Objs", holderOff[H_Objs], "ObjectProperty", (int)PS, clsThing);
    holderOff[H_Single] = l.Add(O.size); hProps[H_Single] = MkProp(clsHolder, "StructProperty", "Single", holderOff[H_Single], 1, O.size, stEntry);
    holderOff[H_Count] = l.Add(4); hProps[H_Count] = MkProp(clsHolder, "IntProperty", "Count", holderOff[H_Count], 1, 4);
    holderOff[H_V] = l.Add(12); hProps[H_V] = MkProp(clsHolder, "StructProperty", "V", holderOff[H_V], 1, 12, stVector);
    holderOff[H_Inners] = l.Add(SZ_ARR()); hProps[H_Inners] = MkList(clsHolder, "Inners", holderOff[H_Inners], "StructProperty", 8, stInner);
    holderOff[H_Bytes] = l.Add(SZ_ARR()); hProps[H_Bytes] = MkList(clsHolder, "Bytes", holderOff[H_Bytes], "ByteProperty", 1);
    holderOff[H_Bools] = l.Add(SZ_ARR()); hProps[H_Bools] = MkList(clsHolder, "Bools", holderOff[H_Bools], "BoolProperty", 4, 0, 1);
    holderOff[H_Chain] = l.Add(4 + 4 * 8); hProps[H_Chain] = MkProp(clsHolder, "StructProperty", "Chain", holderOff[H_Chain], 1, 4 + 4 * 8, stChain[0]);
    holderOff[H_Names] = l.Add(SZ_ARR()); hProps[H_Names] = MkList(clsHolder, "Names", holderOff[H_Names], "NameProperty", 8);
    holderOff[H_Flags] = l.Add(4); MkProp(clsHolder, "BoolProperty", "FlagA", holderOff[H_Flags], 1, 4, 0, 0, 1); MkProp(clsHolder, "BoolProperty", "FlagB", holderOff[H_Flags], 1, 4, 0, 0, 4);
    holderOff[H_Speed] = l.Add(4); MkProp(clsHolder, "FloatProperty", "Speed", holderOff[H_Speed], 1, 4);
    holderOff[H_Level] = l.Add(1, 1); MkProp(clsHolder, "ByteProperty", "Level", holderOff[H_Level], 1, 1);
    holderOff[H_Nm] = l.Add(8); MkProp(clsHolder, "NameProperty", "Tagname", holderOff[H_Nm], 1, 8);
    holderOff[H_Target] = l.Add((int)PS); MkProp(clsHolder, "ObjectProperty", "Target", holderOff[H_Target], 1, (int)PS, clsThing);
    holderOff[H_Title] = l.Add(SZ_ARR()); MkProp(clsHolder, "StrProperty", "Title", holderOff[H_Title], 1, SZ_ARR());
    stRotator = MkStruct("Rotator"); MkProp(stRotator, "IntProperty", "Pitch", 0, 1, 4); MkProp(stRotator, "IntProperty", "Yaw", 4, 1, 4); MkProp(stRotator, "IntProperty", "Roll", 8, 1, 4);
    holderOff[H_Rot] = l.Add(12); MkProp(clsHolder, "StructProperty", "Rot", holderOff[H_Rot], 1, 12, stRotator);
    stColor = MkStruct("LinearColor"); for (const char* n : {"R", "G", "B", "A"}) MkProp(stColor, "FloatProperty", n, 4 * (int)(strchr("RGBA", n[0]) - "RGBA"), 1, 4);
    holderOff[H_Col] = l.Add(16); MkProp(clsHolder, "StructProperty", "Col", holderOff[H_Col], 1, 16, stColor);
    holderOff[H_Cls] = l.Add((int)PS); MkProp(clsHolder, "ClassProperty", "Cls", holderOff[H_Cls], 1, (int)PS, 0);
  }
  holder = NewObj("TheHolder", clsHolder, 0, 0x1000);
  thing1 = NewObj("Thing1", clsThing, 0); thing2 = NewObj("Thing2", clsThing, 0); other1 = NewObj("Other1", clsOther, 0);
  Nm("Foo"); Nm("Bar");

  // functions
  clsFn = PC("Function");
  auto mkfn = [&](const char* name) { uintptr_t f = NewObj(name, clsFn, clsHolder); FR->functions[Lower(name)].push_back(f); return f; };
  fnTake = mkfn("Take");
  { Lay l;
    TK.e = l.Add(O.size, 8); MkProp(fnTake, "StructProperty", "e", TK.e, 1, O.size, stEntry, 0x80);
    TK.nums = l.Add(SZ_ARR(), 8); MkList(fnTake, "nums", TK.nums, "IntProperty", 4); { uintptr_t p = FR->props[fnTake]["nums"]; uint32_t f = 0x80; memcpy((uint8_t*)p + L::PropFlags, &f, 4); }
    TK.o = l.Add(O.size, 8); MkProp(fnTake, "StructProperty", "o", TK.o, 1, O.size, stEntry, 0x80 | 0x100);
    TK.outs = l.Add(SZ_ARR(), 8); MkList(fnTake, "outs", TK.outs, "IntProperty", 4); { uintptr_t p = FR->props[fnTake]["outs"]; uint32_t f = 0x80 | 0x100; memcpy((uint8_t*)p + L::PropFlags, &f, 4); }
    TK.n = l.Add(4); MkProp(fnTake, "IntProperty", "n", TK.n, 1, 4, 0, 0x80);
    TK.ret = l.Add(O.size, 8); MkProp(fnTake, "StructProperty", "ReturnValue", TK.ret, 1, O.size, stEntry, 0x400);
    TK.size = (l.off + 7) / 8 * 8;
    uint16_t ps = (uint16_t)TK.size; memcpy((uint8_t*)fnTake + L::ParmsSize, &ps, 2);
  }
  fnGetInts = mkfn("GetInts");
  { MkList(fnGetInts, "ReturnValue", 0, "IntProperty", 4); uintptr_t p = FR->props[fnGetInts]["returnvalue"]; uint32_t f = 0x400; memcpy((uint8_t*)p + L::PropFlags, &f, 4);
    uint16_t ps = (uint16_t)SZ_ARR(); memcpy((uint8_t*)fnGetInts + L::ParmsSize, &ps, 2); }
  fnAdd = mkfn("AddThem");
  { MkProp(fnAdd, "IntProperty", "a", 0, 1, 4, 0, 0x80); MkProp(fnAdd, "IntProperty", "b", 4, 1, 4, 0, 0x80); MkProp(fnAdd, "FloatProperty", "ReturnValue", 8, 1, 4, 0, 0x400);
    uint16_t ps = 12; memcpy((uint8_t*)fnAdd + L::ParmsSize, &ps, 2); }
}

// ---------------------------------------------------------------- Lua harness
static lua_State* Lx = nullptr;
static std::string printed;
static void PushGlobals() {
  PushObj(Lx, holder); lua_setglobal(Lx, "h");
  PushObj(Lx, thing1); lua_setglobal(Lx, "t1");
  PushObj(Lx, thing2); lua_setglobal(Lx, "t2");
  PushObj(Lx, other1); lua_setglobal(Lx, "o1");
}
static void NewLua() {
  if (Lx) lua_close(Lx);
  Lx = LimitedState();
  OpenSafeLibs(Lx);
  OpenApi(Lx);
  bridgeOut = &printed;
  PushGlobals();
}
static std::string RunLua(const char* code) {
  int top = lua_gettop(Lx);
  std::string err;
  if (luaL_loadstring(Lx, code) || lua_pcall(Lx, 0, 0, 0)) { const char* m = lua_tostring(Lx, -1); err = m ? m : "(error)"; }
  lua_settop(Lx, top);
  return err;
}
#define OK(code) do { checks++; std::string e_ = RunLua(code); if (!e_.empty()) { printf("FAIL line %d: unexpected error: %s\n   in: %s\n", __LINE__, e_.c_str(), code); fails++; } } while (0)
#define ERR(code, frag) do { checks++; std::string e_ = RunLua(code); if (e_.find(frag) == std::string::npos) { printf("FAIL line %d: expected error containing \"%s\", got \"%s\"\n   in: %s\n", __LINE__, frag, e_.c_str(), code); fails++; } } while (0)

static uint8_t* HolderAt(int which) { return (uint8_t*)holder + holderOff[which]; }

// ---------------------------------------------------------------- tests
static void TestLegacy() {
  printf("legacy behaviour\n");
  *(int32_t*)HolderAt(H_Count) = 17;
  PutInts(HolderAt(H_Ints), {10, 20, 30});
  float v[3] = {1.5f, 2.5f, 3.5f}; memcpy(HolderAt(H_V), v, 12);
  OK("assert(h:get('Count') == 17)");
  OK("assert(h:get('Ints') == 3 and math.type(h:get('Ints')) == 'integer')   -- obj:get on a list still gives the count");
  OK("local v = h:get('V'); assert(type(v) == 'table' and v.x == 1.5 and v.y == 2.5 and v.z == 3.5)");
  OK("h:set('V', {x = 7, z = 9}); local v = h:get('V'); assert(v.x == 7 and v.y == 2.5 and v.z == 9)");
  OK("local l = h:list('Ints'); assert(#l == 3 and l[1] == 10 and l[3] == 30)");
  OK("h:set('Count', 5); assert(h:get('Count') == 5)");
  ERR("h:set('Count', 'x')", "number expected");
  ERR("h:get('Nope')", "no property \"Nope\" here");
  ERR("h:set('V', 5)", "table expected");
  ERR("h:list('Count')", "not a list");
  ERR("h:get('Count[1]')", "index 1 out of range (0 to 0)");
#ifndef LEGACY_BUILD
  OK("h:set('Ints', {1, 2}); assert(h:get('Ints') == 2)");
#endif
  OK("assert(not (h == t1) and h == h and t1 ~= t2)");
  OK("local s = h:get('Single'); assert(not (h == s) and not (s == h))   -- no confusion between object and struct handles");
  // every kind of plain property goes through the shared writer: same values, same errors as before
  OK("h:set('FlagA', true); assert(h:get('FlagA') == true and h:get('FlagB') == false); h:set('FlagB', 1); assert(h:get('FlagB') == true); h:set('FlagA', false); assert(h:get('FlagA') == false and h:get('FlagB') == true)");
  CHECK((*(uint32_t*)HolderAt(H_Flags)) == 4u);
  OK("h:set('Speed', 450.25); assert(h:get('Speed') == 450.25); h:set('Speed', 3); assert(h:get('Speed') == 3.0 and math.type(h:get('Speed')) == 'float')");
  OK("h:set('Level', 77); assert(h:get('Level') == 77 and math.type(h:get('Level')) == 'integer'); h:set('Level', 300); assert(h:get('Level') == 44)");
  OK("h:set('Tagname', 'Foo'); assert(h:get('Tagname') == 'Foo'); h:set('Tagname', 'bar'); assert(h:get('Tagname') == 'Bar')");
  ERR("h:set('Tagname', 'Nothing')", "the game has no name \"Nothing\"");
  OK("h:set('Target', t1); assert(h:get('Target') == t1); h:set('Target', nil); assert(h:get('Target') == nil)");
  ERR("h:set('Target', o1)", "this property takes a Thing");
  OK("h:set('Title', 'Hello'); assert(h:get('Title') == 'Hello'); h:set('Title', ''); assert(h:get('Title') == '')");
  CHECK(IsLive((void*)ArrDataOf(HolderAt(H_Title))) && ArrNumOf(HolderAt(H_Title)) == 1 && ArrMaxOf(HolderAt(H_Title)) == 1);
  OK("h:set('Rot', {pitch = 1, yaw = 2, roll = 3}); local r = h:get('Rot'); assert(r.pitch == 1 and r.yaw == 2 and r.roll == 3); h:set('Rot', {yaw = 9}); assert(h:get('Rot').yaw == 9 and h:get('Rot').pitch == 1)");
  OK("h:set('Col', {r = 1, g = 0.5, b = 0.25, a = 1}); local c = h:get('Col'); assert(c.r == 1 and c.g == 0.5 and c.b == 0.25 and c.a == 1)");
  OK("assert(type(h:get('Rot')) == 'table' and type(h:get('Col')) == 'table' and type(h:get('V')) == 'table')");
#ifndef LEGACY_BUILD
  OK("h:set('V', h:struct('V'))   -- a handle of the same Vector is accepted too");
  ERR("h:set('Rot', h:struct('V'))", "expected a Rotator");
#endif
  ERR("h:set('Cls', t1)", "this property takes a class");
#ifndef LEGACY_BUILD
  memset(HolderAt(H_Single), 0, O.size);
  OK("h:set('Single', {Tag = 'abc'}); assert(h:get('Single'):get('Tag') == 'abc')");
  // a Vector-valued property must stay a plain table, also inside structs
  OK("assert(type(h:get('Single'):get('Pos')) == 'table')");
  OK("local p = h:struct('V'); assert(tostring(p) == 'Struct<Vector>' and p:get('X') == 7)  -- :struct() forces a handle");
#endif
}

#ifndef LEGACY_BUILD
static void TestStructs() {
  printf("structs\n");
  memset(HolderAt(H_Single), 0, O.size);
  uint8_t* S = HolderAt(H_Single);
  OK("s = h:get('Single'); assert(type(s) == 'userdata' and tostring(s) == 'Struct<Entry>')");
  OK("assert(s:get('Wave') == 0 and s:get('Tag') == '' and s:get('F1') == false and s:get('Mult') == 0)");
  OK("s:set('Wave', 7); assert(s:get('Wave') == 7 and s.Wave == 7)");
  CHECK(I32(S + O.Wave) == 7);
  OK("s.Wave = 8; assert(s.Wave == 8)");
  CHECK(I32(S + O.Wave) == 8);
  // bitfields share one dword
  OK("s:set('F2', true); assert(s:get('F1') == false and s:get('F2') == true)");
  CHECK((uint32_t)I32(S + O.F) == 2u);
  OK("s:set('F1', true); assert(s.F1 and s.F2)");
  CHECK((uint32_t)I32(S + O.F) == 3u);
  OK("s:set('F2', false); assert(s.F1 and not s.F2)");
  CHECK((uint32_t)I32(S + O.F) == 1u);
  OK("s.Mult = 1.5; assert(s.Mult == 1.5)");
  OK("s.Kind = 200; assert(s.Kind == 200)");
  CHECK(S[O.Kind] == 200);
  // text
  OK("s.Tag = 'h\\u{e9}llo w\\u{f6}rld'; assert(s.Tag == 'h\\u{e9}llo w\\u{f6}rld')");
  { uintptr_t d = ArrDataOf(S + O.Tag); CHECK(IsLive((void*)d)); CHECK(ArrNumOf(S + O.Tag) == 12 && ArrMaxOf(S + O.Tag) == 12); }
  OK("s.Tag = ''; assert(s.Tag == '')");
  CHECK(ArrNumOf(S + O.Tag) == 1);
  OK("local big = string.rep('a', 10000); s.Tag = big; assert(#s.Tag == 10000 and s.Tag == big)");
  // names
  OK("s.Nm = 'Foo'; assert(s.Nm == 'Foo')");
  CHECK(I32(S + O.Nm) == Nm("Foo") && I32(S + O.Nm + 4) == 0);
  ERR("s.Nm = 'NoSuchName'", "the game has no name");
  // objects
  OK("s.Ref = t1; assert(s.Ref == t1 and s.Ref ~= t2); s.Ref = nil; assert(s.Ref == nil)");
  ERR("s.Ref = o1", "this property takes a Thing");
  ERR("s.Ref = 5", "Forge.Object expected");
  // nested struct and fixed arrays
  OK("local sub = s.Sub; assert(tostring(sub) == 'Struct<Inner>'); sub.A = 5; sub.B = 2.5; assert(s:get('Sub'):get('A') == 5)");
  CHECK(I32(S + O.Sub) == 5);
  OK("s:set('Sub', {A = 9, B = 0.5}); assert(s.Sub.A == 9 and s.Sub.B == 0.5)");
  OK("s:get('Subs[1]'):set('A', 3); assert(s:get('Subs[1]').A == 3 and s:get('Subs[0]').A == 0)");
  CHECK(I32(S + O.Subs + 8) == 3);
  ERR("s:get('Subs[2]')", "index 2 out of range (0 to 1)");
  OK("s:set('Subs', {{A = 1}, {A = 2}}); assert(s:get('Subs[0]').A == 1 and s:get('Subs[1]').A == 2)");
  ERR("s:set('Subs', {{A = 1}, {A = 2}, {A = 3}})", "holds 2 item");
  OK("s:set('Grid', {4, 5, 6}); assert(s:get('Grid[0]') == 4 and s:get('Grid[2]') == 6 and s.Grid == 4)");
  CHECK(I32(S + O.Grid + 8) == 6);
  ERR("s:set('Grid', {1, 2, 3, 4})", "holds 3 item");
  OK("assert(s.Grid == 4)   -- a rejected set changed nothing");
  OK("s:set('Pos', {x = 1, y = 2, z = 3}); local p = s.Pos; assert(type(p) == 'table' and p.x == 1 and p.z == 3)");
  // members list
  OK("local m = s:members(); assert(#m == 16 and m[1] == 'F1' and m[2] == 'F2' and m[3] == 'Tag'); local l = s:list(); assert(#l == 16)");
  OK("local m = s:members(); local set = {} for _, n in ipairs(m) do set[n] = true end assert(set.Wave and set.Subl and set.Levels and set.Pos and set.Ref)");
  ERR("s:get('Bogus')", "Entry has no member \"Bogus\"");
  ERR("s:set('Bogus', 1)", "Entry has no member");
  ERR("local x = s.Bogus", "no member");
  // table assignment is all-or-nothing
  OK("s.Wave = 1; s.Mult = 2");
  ERR("h:set('Single', {Wave = 50, Bogus = 2})", "has no member \"Bogus\"");
  ERR("h:set('Single', {Wave = 50, Mult = 'x'})", "number expected");
  ERR("s.Sub = {A = 'x'}", "number expected");
  OK("assert(s.Wave == 1 and s.Mult == 2)");
  ERR("h:set('Single', {Wave = 3, [1] = 4})", "members are named");
  OK("h:set('Single', {Wave = 3, Tag = 'tt', Sub = {A = 4}, Levels = {1, 2, 3}, Unlocks = {'x', 'y'}}); assert(s.Wave == 3 and s.Tag == 'tt' and s.Sub.A == 4 and #s.Levels == 3 and s.Levels[3] == 3 and s.Unlocks[2] == 'y')");
  CHECK(GetInts(S + O.Levels) == std::vector<int>({1, 2, 3}));
  // struct from struct (deep copy)
  OK("src = h:array('Entries'); src:add({Tag = 'orig', Wave = 11, Levels = {9, 8}, Unlocks = {'u1'}, Sub = {A = 77}, F2 = true})");
  OK("h:set('Single', src[1]); assert(s.Tag == 'orig' and s.Wave == 11 and s.Levels[2] == 8 and s.Unlocks[1] == 'u1' and s.Sub.A == 77 and s.F2 and not s.F1)");
  {
    uint8_t* E0 = (uint8_t*)ArrDataOf(HolderAt(H_Entries));
    CHECK(ArrDataOf(S + O.Tag) != ArrDataOf(E0 + O.Tag));       // own copy of the text
    CHECK(ArrDataOf(S + O.Levels) != ArrDataOf(E0 + O.Levels)); // own copy of the nested list
    CHECK(IsLive((void*)ArrDataOf(S + O.Tag)) && IsLive((void*)ArrDataOf(S + O.Levels)) && IsLive((void*)ArrDataOf(S + O.Unlocks)));
    CHECK(GetStr(S + O.Tag) == "orig");
  }
  OK("src[1].Tag = 'changed'; src[1].Levels[1] = 100; assert(s.Tag == 'orig' and s.Levels[1] == 9)");
  OK("s.Tag = 'mine'; assert(src[1].Tag == 'changed')");
  ERR("h:set('Single', h:get('Single').Sub)", "expected a Entry");
  OK("h:set('Single', s)  -- onto itself"); OK("assert(s.Tag == 'mine' and s.Wave == 11)");
  // struct handle on a Vector: forced with :struct()
  OK("local p = s:struct('Pos'); assert(tostring(p) == 'Struct<Vector>'); p:set('Y', 40); assert(s.Pos.y == 40)");
  OK("local l = s:array('Levels'); assert(tostring(l) == 'Array<Int>' and #l == 2)");
  ERR("s:array('Wave')", "is not a list");
  ERR("s:struct('Wave')", "is not a struct");
  // text member damaged
  { uint8_t* T = S + O.Tag; uintptr_t save = ArrDataOf(T); uintptr_t bad = 0x1234; memcpy(T, &bad, PS);
    ERR("local x = s.Tag", "looks damaged"); ERR("h:array('Entries'):add(s)", "looks damaged");
    memcpy(T, &save, PS); }
  OK("assert(s.Tag == 'mine')");
}

static void TestArrays() {
  printf("lists\n");
  memset(HolderAt(H_Ints), 0, SZ_ARR());
  uint8_t* IH = HolderAt(H_Ints);
  OK("a = h:array('Ints'); assert(tostring(a) == 'Array<Int>' and #a == 0 and a:len() == 0)");
  OK("assert(a:add(5) == 1 and a:add(6) == 2 and #a == 2)");
  CHECK(ArrNumOf(IH) == 2 && ArrMaxOf(IH) >= 2 && IsLive((void*)ArrDataOf(IH)));
  OK("a:insert(1, 4); assert(#a == 3 and a[1] == 4 and a[2] == 5 and a[3] == 6)");
  OK("a[2] = 50; assert(a:get(2) == 50); a:set(3, 60); assert(a[3] == 60)");
  OK("a:remove(1); assert(#a == 2 and a[1] == 50 and a[2] == 60)");
  OK("a[#a + 1] = 70; assert(#a == 3 and a[3] == 70)");
  OK("local t = a:list(); assert(#t == 3 and t[1] == 50 and t[3] == 70)");
  OK("local n = 0; for i, v in ipairs(a) do n = n + v end assert(n == 180)");
  OK("a:resize(5); assert(#a == 5 and a[4] == 0 and a[5] == 0 and a[3] == 70)");
  OK("a:resize(1); assert(#a == 1 and a[1] == 50)");
  OK("a:insert(2, 9); assert(#a == 2 and a[2] == 9)   -- insert at the end");
  OK("a:remove(1, 2); assert(#a == 0)");
  OK("a:add(1); a:add(2); a:clear(); assert(#a == 0 and a:len() == 0)");
  CHECK(ArrNumOf(IH) == 0);
  // bounds and types: all failures are Lua errors and leave the list alone
  OK("a:add(1); a:add(2); a:add(3)");
  OK("assert(a[0] == nil and a[4] == nil and a[-1] == nil)");
  ERR("a:get(0)", "out of range"); ERR("a:get(4)", "out of range"); ERR("a:set(4, 1)", "out of range");
  ERR("a:set(0, 1)", "out of range"); ERR("a:insert(0, 1)", "out of range"); ERR("a:insert(5, 1)", "out of range");
  ERR("a:remove(0)", "out of range"); ERR("a:remove(4)", "out of range"); ERR("a:remove(2, 5)", "out of range");
  ERR("a[5] = 1", "out of range"); ERR("a[0] = 1", "out of range"); ERR("a.x = 1", "indexed by number");
  ERR("a:resize(-1)", "lists hold"); ERR("a:resize(1000001)", "lists hold");
  ERR("a:add()", "a value is needed"); ERR("a:add('x')", "number expected"); ERR("a:insert(1, {})", "number expected");
  ERR("a:set(1, 1.5)", "no integer representation");
  OK("assert(#a == 3 and a[1] == 1 and a[2] == 2 and a[3] == 3)");
  // growth: many items, the engine reallocates the buffer and the handle stays valid
  OK("a:clear(); for i = 1, 1000 do a:add(i * 2) end assert(#a == 1000 and a[1] == 2 and a[1000] == 2000 and a[500] == 1000)");
  CHECK(ArrNumOf(IH) == 1000 && ArrMaxOf(IH) >= 1000 && IsLive((void*)ArrDataOf(IH)));
  { auto v = GetInts(IH); CHECK(v.size() == 1000 && v[0] == 2 && v[999] == 2000); }
  OK("a:remove(1, 999); assert(#a == 1 and a[1] == 2000)");
  // set from a table or another list
  OK("h:set('Ints', {7, 8, 9}); assert(#a == 3 and a[2] == 8)");
  ERR("h:set('Ints', {1, 'x'})", "number expected");
  OK("assert(#a == 3 and a[1] == 7)  -- unchanged");
  OK("h:set('Ints', {}); assert(#a == 0)");
  OK("b = h:array('Bytes'); b:add(255); b:add(3); assert(b[1] == 255 and #b == 2); h:set('Ints', {1, 2, 3, 4}); assert(#a == 4)");
  ERR("h:set('Ints', b)", "different kinds");
  OK("local c = h:array('Ints'); assert(#c == 4)");
  // booleans and names
  OK("bo = h:array('Bools'); bo:add(true); bo:add(false); bo:add(true); assert(bo[1] == true and bo[2] == false and bo[3] == true)");
  OK("nm = h:array('Names'); nm:add('Foo'); nm:add('Bar'); assert(nm[1] == 'Foo' and nm[2] == 'Bar'); nm[1] = 'Bar'; assert(nm[1] == 'Bar')");
  ERR("nm:add('Zork')", "the game has no name");
  // text
  OK("st = h:array('Strs'); st:add('a'); st:add('h\\u{e9}llo'); st:add(''); assert(#st == 3 and st[2] == 'h\\u{e9}llo' and st[3] == '')");
  OK("st:insert(1, 'first'); st:remove(3); assert(table.concat(st:list(), ',') == 'first,a,')");
  OK("st[1] = 'x'; assert(st[1] == 'x')");
  { uint8_t* SH = HolderAt(H_Strs); uint8_t* e0 = (uint8_t*)ArrDataOf(SH); CHECK(IsLive((void*)ArrDataOf(e0)) && GetStr(e0) == "x"); }
  OK("st:add(5.5); assert(st[#st] == '5.5')   -- numbers convert to text like everywhere in Lua");
  // objects
  OK("ob = h:array('Objs'); ob:add(t1); ob:add(nil); ob:add(t2); assert(ob[1] == t1 and ob[2] == nil and ob[3] == t2 and #ob == 3)");
  ERR("ob:add(o1)", "takes a Thing");
  OK("local l = ob:list(); assert(l[1] == t1 and l[3] == t2)");
  // obj:list on lists
  OK("local l = h:list('Strs'); assert(l[1] == 'x')");
  OK("local l = h:list('Objs'); assert(l[1] == t1)");
  // damaged headers
  { uint8_t* hdr = HolderAt(H_Ints);
    uint8_t save[32]; memcpy(save, hdr, SZ_ARR());
    int32_t bad = -5; memcpy(hdr + L::ArrNum, &bad, 4);
    ERR("local n = #a", "looks damaged"); ERR("a:add(1)", "looks damaged"); ERR("h:list('Ints')", "looks damaged");
    memcpy(hdr, save, SZ_ARR());
    int32_t n = 5, mx = 3; memcpy(hdr + L::ArrNum, &n, 4); memcpy(hdr + L::ArrNum + 4, &mx, 4);
    ERR("local x = a[1]", "looks damaged");
    memcpy(hdr, save, SZ_ARR());
    mx = 2000000000; memcpy(hdr + L::ArrNum + 4, &mx, 4);
    ERR("local x = a[1]", "looks damaged");
    memcpy(hdr, save, SZ_ARR());
    uintptr_t d0 = 0x1234; memcpy(hdr, &d0, PS);            // unreadable buffer
    ERR("local x = a[1]", "not readable");
    ERR("a:clear()", "not writable");
    memcpy(hdr, save, SZ_ARR());
    uintptr_t nul = 0; memcpy(hdr, &nul, PS);               // Max > 0 without a buffer
    ERR("local x = #a", "looks damaged");
    memcpy(hdr, save, SZ_ARR());
    OK("assert(#a == 4 and a[4] == 4)"); }
  // work budget and size limits
  OK("a:resize(600000); assert(#a == 600000)");
  ERR("a:list()", "too much data");
  OK("assert(#a == 600000 and a[600000] == 0)");
  OK("a:resize(0)");
  OK("h:set('Ints', setmetatable({}, {__len = function() return 1e9 end}))   -- __len is not consulted: an empty list");
}

static void TestStructLists() {
  printf("lists of structs\n");
  OK("e = h:array('Entries'); e:clear(); assert(#e == 0 and tostring(e) == 'Array<Entry>')");
  OK("assert(e:add() == 1 and #e == 1 and e[1].Wave == 0 and e[1].Tag == '' and #e[1].Levels == 0)   -- zeroed new item");
  OK("assert(e:add({Tag = 'T1', Wave = 3, Levels = {1, 2, 3}, Unlocks = {'a', 'b'}, Sub = {A = 1}, F1 = true}) == 2)");
  OK("assert(e[2].Tag == 'T1' and e[2].Wave == 3 and e[2].F1 == true and e[2].F2 == false and e[2].Sub.A == 1)");
  OK("local lv = e[2].Levels; assert(tostring(lv) == 'Array<Int>' and #lv == 3 and lv[2] == 2); lv:add(4); assert(#e[2].Levels == 4 and e[2].Levels[4] == 4)");
  OK("assert(e[2].Unlocks[2] == 'b'); e[2].Unlocks:add('c'); assert(#e[2].Unlocks == 3 and e[2].Unlocks[3] == 'c')");
  OK("local sl = e[2]:array('Subl'); sl:add({A = 7}); sl:add({A = 8, B = 1.5}); assert(#sl == 2 and sl[2].A == 8 and sl[2].B == 1.5 and tostring(sl[1]) == 'Struct<Inner>')");
  // clone an entry from another entry
  OK("assert(e:add(e[2]) == 3)");
  OK("assert(e[3].Tag == 'T1' and e[3].Wave == 3 and #e[3].Levels == 4 and e[3].Levels[4] == 4 and e[3].Unlocks[3] == 'c' and e[3]:array('Subl')[2].A == 8)");
  {
    uint8_t* E = (uint8_t*)ArrDataOf(HolderAt(H_Entries)); int es = O.size;
    CHECK(ArrNumOf(HolderAt(H_Entries)) == 3);
    CHECK(ArrDataOf(E + 1 * es + O.Tag) != ArrDataOf(E + 2 * es + O.Tag));
    CHECK(ArrDataOf(E + 1 * es + O.Levels) != ArrDataOf(E + 2 * es + O.Levels));
    CHECK(ArrDataOf(E + 1 * es + O.Subl) != ArrDataOf(E + 2 * es + O.Subl));
    // the texts inside the cloned unlock list are separate allocations too
    uint8_t* U1 = (uint8_t*)ArrDataOf(E + 1 * es + O.Unlocks); uint8_t* U2 = (uint8_t*)ArrDataOf(E + 2 * es + O.Unlocks);
    CHECK(U1 != U2 && ArrDataOf(U1) != ArrDataOf(U2) && IsLive((void*)ArrDataOf(U2)));
  }
  OK("e[3].Tag = 'T2'; e[3].Levels[1] = 100; e[3].Unlocks[1] = 'zz'; assert(e[2].Tag == 'T1' and e[2].Levels[1] == 1 and e[2].Unlocks[1] == 'a')");
  // insert / remove / set whole items
  OK("e:insert(1, {Tag = 'first'}); assert(#e == 4 and e[1].Tag == 'first' and e[2].Tag == '' and e[3].Tag == 'T1' and e[4].Tag == 'T2')");
  OK("e:remove(2); assert(#e == 3 and e[2].Tag == 'T1')");
  OK("e[1] = {Wave = 9}; assert(e[1].Wave == 9 and e[1].Tag == 'first')   -- members not given stay");
  OK("e:set(1, e[3]); assert(e[1].Tag == 'T2' and e[1].Wave == 3)");
  ERR("e:add({Bogus = 1})", "has no member \"Bogus\""); ERR("e:add(5)", "expected a table");
  ERR("e:add(h:get('Single').Sub)", "expected a Entry");
  OK("assert(#e == 3)");
  // handles keep following their place
  OK("local p = e[2]; for i = 1, 200 do e:add() end assert(#e == 203 and p.Tag == 'T1' and p.Wave == 3)   -- the buffer moved");
  OK("e:resize(3)");
  OK("p3 = e[3]; e:resize(2)");
  ERR("local x = p3.Tag", "item 3 is gone");
  ERR("p3.Wave = 1", "item 3 is gone");
  OK("e:resize(3); assert(e[3].Tag == '' and e[3].Wave == 0)   -- zeroed again");
  OK("local l = h:list('Entries'); assert(#l == 3 and tostring(l[1]) == 'Struct<Entry>' and l[2].Tag == 'T1')");
  OK("local l = e:list(); assert(#l == 3 and l[1].Tag == 'T2')");
  OK("local n = 0; for i, ent in ipairs(e) do n = n + 1 end assert(n == 3)");
  OK("assert(e[1] == e[1] and e[1] ~= e[2])");
  // fixed array of structs inside a struct handle, and the struct list of plain structs
  OK("local ins = h:array('Inners'); ins:add({A = 1, B = 2}); ins:add({A = 3}); assert(ins[2].A == 3 and ins[1].B == 2); ins[2].A = 30; assert(ins[2].A == 30)");
  OK("local l = h:list('Inners'); assert(#l == 2 and l[2].A == 30)");
  // handles of dead objects
  OK("kept = e[1]; keptList = e");
  { uintptr_t save = gObjs[(size_t)I32((uint8_t*)holder + indexOff)]; int slot = I32((uint8_t*)holder + indexOff); gObjs[slot] = 0;
    ERR("local x = kept.Tag", "no longer exists"); ERR("local n = #keptList", "no longer exists"); ERR("keptList:add()", "no longer exists");
    ERR("h:get('Count')", "no longer exists");
    gObjs[slot] = save;
    OK("assert(kept.Wave == 3)"); }
  // writes through a handle after the list was replaced by set
  OK("h:set('Entries', {{Tag = 'n1'}, {Tag = 'n2', Levels = {5}}}); assert(#e == 2 and e[2].Levels[1] == 5)");
  ERR("h:set('Entries', {{Tag = 'ok'}, {Wave = 'bad'}})", "number expected");
  OK("assert(#e == 2 and e[1].Tag == 'n1')   -- rejected whole");
  OK("h:set('Entries', {})");
  OK("assert(#e == 0)");
}

static void TestDepth() {
  printf("depth, budget, limits\n");
  memset(HolderAt(H_Chain), 0, 4 + 4 * 8);
  OK("c = h:get('Chain'); assert(tostring(c) == 'Struct<C0>'); c.V = 1");
  OK("c.Next.Next.Next.Next.Next.Next.Next.V = 9; assert(c.Next.Next.Next.Next.Next.Next.Next.V == 9)   -- 7 levels of handle");
  ERR("local x = c.Next.Next.Next.Next.Next.Next.Next.Next.Next", "nested too deeply");
  CHECK(I32((uint8_t*)holder + holderOff[H_Chain] + 4 * 8) == 0);
  // setting a table nested deeper than the limit (7 levels of Next) is refused whole
  OK("h:set('Chain', {Next = {Next = {Next = {Next = {Next = {V = 5}}}}}})");
  ERR("h:set('Chain', {Next = {Next = {Next = {Next = {Next = {Next = {Next = {V = 5}}}}}}}})", "nested more than");
  // a snapshot (call result / call:get) of the chain is limited too: see TestCall
}

static void TestCall() {
  printf("forge.call and hooks\n");
  fnCalls = 0;
  OK("assert(forge.call(h, 'AddThem', 2, 3) == 5.5)");
  OK("local r = forge.call(h, 'GetInts'); assert(type(r) == 'table' and #r == 5 and r[3] == 4)");
  OK("outE = {}; outN = {}");
  OK("r, oE, oN = forge.callx(h, 'Take', {Wave = 5, Tag = 'tag-in', Levels = {1, 2}}, {10, 20, 30}, nil, nil, 77)");
  CHECK(seenWave == 5 && seenTag == "tag-in" && seenLevels == std::vector<int>({1, 2}) && seenNums == std::vector<int>({10, 20, 30}) && seenN == 77);
  OK("assert(type(r) == 'table' and r.Wave == 42 and r.Tag == 'ret-tag' and r.Levels[2] == 8 and r.Sub.A == 321 and r.F2 == true and r.F1 == false)");
  OK("assert(oE.Wave == 99 and oE.Tag == 'out-tag' and #oE.Levels == 3 and oE.Levels[3] == 7)");
  OK("assert(type(oN) == 'table' and #oN == 2 and oN[2] == 22)");
  OK("assert(r.Pos.x == 0 and type(r.Subs) == 'table' and #r.Subs == 2 and r.Subs[1].A == 0)");
  // out parameters given as tables are written back in place; a plain call returns only the return value
  OK("outE = {Wave = 1, Name = 'keep'}; outN = {1, 2, 3, 4}; local r = forge.call(h, 'Take', {}, {}, outE, outN, 0); assert(r.Wave == 42)");
  OK("assert(outE.Wave == 99 and outE.Tag == 'out-tag' and outE.Name == '' and #outN == 2 and outN[1] == 11 and outN[3] == nil)");
  // handles as arguments, and write-back into a handle
  OK("ent = h:array('Entries'); ent:clear(); ent:add({Wave = 31, Tag = 'viaHandle'}); ent:add(); h:array('Ints'):clear(); h:array('Ints'):add(8)");
  OK("forge.call(h, 'Take', ent[1], h:array('Ints'), ent[2], ent[1]:array('Levels'), 1)");
  CHECK(seenWave == 31 && seenTag == "viaHandle" && seenNums == std::vector<int>({8}));
  OK("assert(ent[2].Wave == 99 and ent[2].Tag == 'out-tag' and ent[2].Levels[1] == 5)   -- written back into the handle's memory");
  OK("assert(#ent[1].Levels == 2 and ent[1].Levels[2] == 22 and ent[1].Tag == 'viaHandle')   -- so was the list handle");
  OK("e:clear(); e:add({Tag = 'x'}); e:add({Tag = 'y'}); e:add({Tag = 'z'}); e:insert(1, e[3]); assert(#e == 4 and e[1].Tag == 'z' and e[2].Tag == 'x' and e[4].Tag == 'z')   -- insert copies the item the caller named");
  OK("e:insert(3, e[1]); assert(e[3].Tag == 'z' and e[4].Tag == 'y')");
  // argument errors are raised before the game runs
  int calls = fnCalls;
  ERR("forge.call(h, 'Take', {Bogus = 1})", "has no member \"Bogus\"");
  ERR("forge.call(h, 'Take', 5)", "expected a table");
  ERR("forge.call(h, 'Take', {}, {'x'})", "number expected");
  ERR("forge.call(h, 'Take', {}, {}, {}, {}, 'x')", "number expected");
  ERR("forge.call(h, 'Take', h:get('Single').Sub)", "expected a Entry");
  CHECK(fnCalls == calls);
  ERR("forge.call(h, 'Nope')", "has no function");
  // hook frames: call:get on a struct is a copy, call:list a list copy, call:set takes tables
  {
    std::vector<uint8_t> frame(TK.size + 16, 0);
    PutStr(frame.data() + TK.e + O.Tag, L"frame-tag"); *(int32_t*)(frame.data() + TK.e + O.Wave) = 12; PutInts(frame.data() + TK.nums, {4, 5});
    Call c{holder, fnTake, frame.data(), false};
    Call** box = (Call**)lua_newuserdatauv(Lx, sizeof(Call*), 0); *box = &c; luaL_setmetatable(Lx, CALL); lua_setglobal(Lx, "call");
    OK("local e = call:get('e'); assert(type(e) == 'table' and e.Wave == 12 and e.Tag == 'frame-tag'); assert(call:get('n') == 0)");
    OK("local l = call:list('nums'); assert(#l == 2 and l[2] == 5); assert(call:get('nums') == 2)   -- unchanged: the count");
    OK("call:set('e', {Wave = 13, Tag = 'edited'})");
    CHECK(I32(frame.data() + TK.e + O.Wave) == 13 && GetStr(frame.data() + TK.e + O.Tag) == "edited");
    uintptr_t oldBuf = ArrDataOf(frame.data() + TK.nums); int rBefore = reallocs;
    OK("call:set('nums', {1, 2, 3})");
    CHECK(GetInts(frame.data() + TK.nums) == std::vector<int>({1, 2, 3}));
    CHECK(reallocs == rBefore && IsLive((void*)oldBuf) && ArrDataOf(frame.data() + TK.nums) != oldBuf);  // a frame's list is replaced, never resized in place
    ERR("call:set('e', {Wave = 'x'})", "number expected");
    *box = nullptr;
    ERR("call:get('e')", "only be used inside its hook");
    OK("call = nil");
  }
}


// ---------------------------------------------------------------- hostile memory
static uint32_t rngState = 12345;
static uint32_t Rnd() { rngState = rngState * 1664525u + 1013904223u; return rngState >> 8; }
static void SetHdr(uint8_t* hdr, uintptr_t data, int32_t num, int32_t max) {
  memcpy(hdr, &data, PS); memcpy(hdr + L::ArrNum, &num, 4); memcpy(hdr + L::ArrNum + 4, &max, 4);
}
static void TestProtection() {
  printf("hostile memory\n");
  uint8_t* pg = (uint8_t*)VirtualAlloc(nullptr, 4 * 4096, MEM_RESERVE | MEM_COMMIT, PAGE_READWRITE);
  uint8_t* hdr = HolderAt(H_Ints);
  for (int i = 0; i < 2000; i++) ((int32_t*)pg)[i] = i;
  DWORD old;
  VirtualProtect(pg + 2 * 4096, 4096, PAGE_NOACCESS, &old);
  SetHdr(hdr, (uintptr_t)pg, 2000, 2000);            // 8000 bytes: inside the two good pages
  OK("a = h:array('Ints'); assert(#a == 2000 and a[2000] == 1999)");
  SetHdr(hdr, (uintptr_t)pg, 2100, 2100);            // 8400 bytes: runs into the no-access page
  ERR("local x = a[1]", "not readable"); ERR("local x = a:list()", "not readable"); ERR("a:clear()", "not writable");
  SetHdr(hdr, (uintptr_t)pg, 5, 2000);
  OK("assert(a[5] == 4 and #a == 5)");
  VirtualProtect(pg, 4096, PAGE_READONLY, &old);
  OK("assert(a[3] == 2)"); ERR("a[1] = 5", "not writable"); ERR("a:remove(1)", "not writable"); ERR("a:add(1)", "not writable"); ERR("a:resize(3)", "not writable");
  VirtualProtect(pg, 4096, PAGE_READWRITE | PAGE_GUARD, &old);
  ERR("local x = a[1]", "not readable");
  VirtualFree(pg, 0, MEM_RELEASE);                   // the block is gone altogether
  ERR("local x = a[1]", "not readable"); ERR("local x = #a", "");
  SetHdr(hdr, 0, 0, 0);
  // text with a bad buffer, struct list with an unreadable buffer
  SetHdr(HolderAt(H_Entries), 0x1234, 3, 3);
  ERR("local e = h:array('Entries'); local x = e[1].Tag", "not readable");
  SetHdr(HolderAt(H_Entries), 0, 0, 0);
  // list items that are object pointers to nowhere read as nil, never crash
  uint8_t* hdrO = HolderAt(H_Objs);
  auto* objs = (uintptr_t*)TA_alloc(3 * PS); objs[0] = (uintptr_t)thing1; objs[1] = 0x1234; objs[2] = (uintptr_t)other1 + 4; SetHdr(hdrO, (uintptr_t)objs, 3, 3);
  OK("local o = h:array('Objs'); assert(o[1] == t1 and o[2] == nil and o[3] == nil)");
  SetHdr(hdrO, 0, 0, 0);
}
static void TestFuzz() {
  printf("fuzz: damaged headers and text buffers (a crash here fails the run)\n");
  uint8_t* pgNo = (uint8_t*)VirtualAlloc(nullptr, 4096, MEM_RESERVE | MEM_COMMIT, PAGE_NOACCESS);
  uint8_t* pgRo = (uint8_t*)VirtualAlloc(nullptr, 4096, MEM_RESERVE | MEM_COMMIT, PAGE_READWRITE); memset(pgRo, 0, 4096); DWORD old; VirtualProtect(pgRo, 4096, PAGE_READONLY, &old);
  uint8_t* pgFree = (uint8_t*)VirtualAlloc(nullptr, 4096, MEM_RESERVE | MEM_COMMIT, PAGE_READWRITE); VirtualFree(pgFree, 0, MEM_RELEASE);
  uint8_t* pgGuard = (uint8_t*)VirtualAlloc(nullptr, 4096, MEM_RESERVE | MEM_COMMIT, PAGE_READWRITE | PAGE_GUARD);
  uintptr_t datas[] = {0, 1, 0x1234, 0xFFFFFFF0u, (uintptr_t)pgNo, (uintptr_t)pgRo, (uintptr_t)pgFree, (uintptr_t)pgGuard, (uintptr_t)pgRo + 4096 - 4};
  int32_t nums[] = {-1, 0, 1, 2, 3, 100, 1000000, 1000001, 0x7fffffff, (int32_t)0x80000000};
  const char* names[] = {"Ints", "Strs", "Objs", "Inners", "Entries", "Bytes", "Names"};
  int hs[] = {H_Ints, H_Strs, H_Objs, H_Inners, H_Entries, H_Bytes, H_Names};
  RunLua(R"(
    function battery(name)
      local function t(f, ...) pcall(f, ...) end
      local a = h:array(name)
      t(function() return #a end); t(function() return a[1] end); t(function() return a[2].Tag end); t(function() return a:list() end)
      t(function() return a:get(1) end); t(function() a:set(1, 1) end); t(function() a:set(1, {Tag = 'x'}) end); t(function() a:set(1, 'x') end)
      t(function() a:add() end); t(function() a:add(1) end); t(function() a:add('x') end); t(function() a:add({Tag = 'x', Levels = {1}}) end)
      t(function() a:insert(1, 1) end); t(function() a:insert(1, {}) end); t(function() a:remove(1) end); t(function() a:resize(5) end)
      t(function() a:clear() end)
      t(function() return h:list(name) end); t(function() return h:get(name) end)
      t(function() h:set(name, {1, 2}) end); t(function() h:set(name, {{Tag = 'a'}}) end); t(function() h:set(name, a) end)
      t(function() h:set('Single', {Levels = {1, 2}, Tag = 'q'}) end)
      t(function() local e = h:array('Entries'); h:set('Single', e[1]) end)
      t(function() local s = h:get('Single'); return s.Tag, s.Levels[1], s.Unlocks:list(), s:array('Subl'):list() end)
      t(function() forge.call(h, 'Take', h:get('Single'), h:array('Ints'), nil, nil, 1) end)
      t(function() forge.call(h, 'Take', {Tag = 'x'}, {1}, h:get('Single'), h:array(name), 1) end)
    end)");
  int badBefore = badFrees;
  for (int iter = 0; iter < 3000; iter++) {
    int pick = Rnd() % 7;
    uint8_t* hdr = HolderAt(hs[pick]);
    SetHdr(hdr, datas[Rnd() % (sizeof datas / sizeof *datas)], nums[Rnd() % (sizeof nums / sizeof *nums)], nums[Rnd() % (sizeof nums / sizeof *nums)]);
    uint8_t* S = HolderAt(H_Single);
    if (Rnd() % 2) { uintptr_t d = datas[Rnd() % (sizeof datas / sizeof *datas)]; int32_t n = nums[Rnd() % (sizeof nums / sizeof *nums)]; memcpy(S + O.Tag, &d, PS); memcpy(S + O.Tag + L::ArrNum, &n, 4); }
    if (Rnd() % 2) SetHdr(S + O.Levels, datas[Rnd() % (sizeof datas / sizeof *datas)], nums[Rnd() % (sizeof nums / sizeof *nums)], nums[Rnd() % (sizeof nums / sizeof *nums)]);
    char code[64]; snprintf(code, sizeof code, "battery('%s')", names[pick]);
    std::string err = RunLua(code);
    CHECK(err.empty());
    // put everything back to a sane state
    for (int w : hs) SetHdr(HolderAt(w), 0, 0, 0);
    memset(S, 0, O.size);
  }
  CHECK(badFrees == badBefore);
  CHECK(lua_gettop(Lx) == 0);
}

#endif
// With the switch off (the default) the loader answers exactly as it did before structs and lists existed.
static void TestFlagOff() {
  printf("Structs=0 (default): old behaviour\n");
  structsOn = false;
  *(int32_t*)HolderAt(H_Count) = 3;
  PutInts(HolderAt(H_Ints), {1, 2, 3});
  memset(HolderAt(H_Single), 0, O.size);
  OK("assert(h:get('Single') == nil and h:get('Count') == 3 and h:get('Ints') == 3)");
  OK("local l = h:list('Ints'); assert(#l == 3 and l[2] == 2)");
  OK("assert(next(h:list('Entries')) == nil)   -- struct items read as nil");
  ERR("h:set('Single', {Wave = 1})", "Entry values cannot be set yet");
  ERR("h:set('Single', 5)", "table expected");
  ERR("h:set('Ints', {1})", "ArrayProperty values cannot be set yet");
#ifndef LEGACY_BUILD
  ERR("h:array('Ints')", "switched off"); ERR("h:struct('Single')", "switched off");
  ERR("forge.callx(h, 'AddThem', 1, 2)", "switched off");
#endif
  OK("h:set('V', {x = 1, y = 2, z = 3}); assert(h:get('V').y == 2); h:set('Rot', {yaw = 4}); assert(h:get('Rot').yaw == 4)");
  OK("h:set('Title', 'abc'); assert(h:get('Title') == 'abc'); h:set('Speed', 2); assert(h:get('Speed') == 2)");
  OK("assert(forge.call(h, 'AddThem', 2, 3) == 5.5)");
  OK("assert(forge.call(h, 'GetInts') == 5)   -- a list result is its count, as before");
  ERR("forge.call(h, 'Take', {Wave = 1})", "Entry values cannot be set yet");
  OK("forge.call(h, 'Take', nil, nil, nil, nil, 4)");   // plain values and nils still work
  {
    std::vector<uint8_t> frame(TK.size + 16, 0);
    Call c{holder, fnTake, frame.data(), false};
    Call** box = (Call**)lua_newuserdatauv(Lx, sizeof(Call*), 0); *box = &c; luaL_setmetatable(Lx, CALL); lua_setglobal(Lx, "call");
    OK("assert(call:get('e') == nil and call:get('nums') == 0 and call:get('n') == 0)");
#ifndef LEGACY_BUILD
    ERR("call:list('nums')", "switched off");
#endif
    ERR("call:set('e', {})", "Entry values cannot be set yet");
    *box = nullptr; OK("call = nil");
  }
  structsOn = true;
}

#ifndef LEGACY_BUILD
static void TestUnknownKinds() {
  printf("unknown and unsupported kinds\n");
  // a struct member of a kind the loader does not know reads as nil and cannot be written
  uintptr_t stOdd = MkStruct("Odd");
  MkProp(stOdd, "MapProperty", "M", 0, 1, 8); MkProp(stOdd, "IntProperty", "I", 8, 1, 4);
  uintptr_t cls = MkClass("OddHolder");
  MkProp(cls, "StructProperty", "O", 0x100, 1, 16, stOdd);
  MkList(cls, "OL", 0x120, "MapProperty", 8);
  uintptr_t oh = NewObj("OddHolderObj", cls, 0, 0x400);
  PushObj(Lx, oh); lua_setglobal(Lx, "oh");
  OK("local o = oh:get('O'); assert(o.M == nil and o.I == 0); o.I = 4; assert(o.I == 4)");
  ERR("local o = oh:get('O'); o.M = 4", "values cannot be set yet");
  OK("local t = oh:get('O'); local ol = oh:array('OL'); assert(#ol == 0)");
  ERR("local ol = oh:array('OL'); ol:add(1)", "values cannot be set yet");
  ERR("oh:set('O', {M = 1})", "values cannot be set yet");
}

#endif

int main() {
  InitializeCriticalSection(&logLock);
  #ifdef LEGACY_BUILD
  printf("legacy loader (before structs and lists), %s\n", sizeof(void*) == 8 ? "64-bit" : "32-bit");
#else
  printf("marshal tests (%s)\n", sizeof(void*) == 8 ? "64-bit" : "32-bit");
#endif
  BuildEngine();
  NewLua();
  TestLegacy();
#ifndef LEGACY_BUILD
  TestStructs();
  TestArrays();
  TestStructLists();
  TestDepth();
  TestCall();
  TestUnknownKinds();
  TestProtection();
  TestFuzz();
#endif
  TestFlagOff();
  CHECK(badFrees == 0);
  size_t leaked = 0; for (auto& kv : liveBlocks) leaked += kv.second;
  printf("allocator: %d allocations, %d reallocations, %d bad frees, %zu blocks (%zu bytes) still live (conscious leaks)\n", allocs, reallocs, badFrees, liveBlocks.size(), leaked);
  printf("%d checks, %s\n", checks, fails ? "FAILED" : "all passed");
  return fails ? 1 : 0;
}
