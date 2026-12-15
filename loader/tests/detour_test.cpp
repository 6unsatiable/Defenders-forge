// Offline stub test of the 64-bit detour (Plan A and Plan B) on a synthetic function with the same
// prologue as UObject::ProcessInternal. Build/run: tests/run_tests.sh
#define main loader_unused_main
#include "../proxy.cpp"
#undef main
#include <cassert>

static int fails = 0;
#define CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); fails++; } } while (0)

// void fn(void* self, uint8_t* stack, void* result): prologue identical to ProcessInternal's first 19 bytes,
// then *result = cookie; epilogue.
static uint8_t* MakeFunc() {
  uint8_t* m = (uint8_t*)VirtualAlloc(nullptr, 4096, MEM_COMMIT | MEM_RESERVE, PAGE_EXECUTE_READWRITE);
  const uint8_t head[12] = {0x40, 0x53, 0x55, 0x56, 0x57, 0x48, 0x81, 0xEC, 0x88, 0x00, 0x00, 0x00};
  memcpy(m, head, 12);
  uint8_t* p = m + 12;
  *p++ = 0x48; *p++ = 0x8B; *p++ = 0x05;                  // mov rax,[rip+rel] -> cookie at m+0x100
  int32_t rel = (int32_t)((m + 0x100) - (m + 19)); memcpy(p, &rel, 4); p += 4;
  *p++ = 0x48; *p++ = 0x33; *p++ = 0xC4;                  // xor rax, rsp   (like the real one; makes rsp matter)
  *p++ = 0x48; *p++ = 0x33; *p++ = 0xC4;                  // xor rax, rsp   (cancels)
  *p++ = 0x49; *p++ = 0x89; *p++ = 0x00;                  // mov [r8], rax
  *p++ = 0x48; *p++ = 0x81; *p++ = 0xC4; *p++ = 0x88; *p++ = 0; *p++ = 0; *p++ = 0;  // add rsp,88h
  *p++ = 0x5F; *p++ = 0x5E; *p++ = 0x5D; *p++ = 0x5B; *p++ = 0xC3;
  uint64_t cookie = 0x1122334455667788ull; memcpy(m + 0x100, &cookie, 8);
  return m;
}
using Fn = void (*)(void*, uint8_t*, void*);

static void RunPlan(bool planB) {
  uint8_t* fn = MakeFunc();
  uint8_t frame[0x80] = {};
  uint8_t* orig = (uint8_t*)malloc(19); memcpy(orig, fn, 19);
  uint64_t out = 0;
  ((Fn)fn)(nullptr, frame, &out);
  CHECK(out == 0x1122334455667788ull);
  L::ProcessInternal = (uintptr_t)fn; scriptFunc = (uintptr_t)fn;
  forcePlanB = planB; frameSeen = 0;
  CHECK(Detour());
  CHECK(memcmp(orig, fn, 19) != 0);
  for (int i = 0; i < 5; i++) { out = 0; ((Fn)fn)((void*)0x1234, frame, &out); CHECK(out == 0x1122334455667788ull); }
  CHECK(frameSeen == 5);            // the thunk ran for each call and passed through to the original
  printf("plan %c: ok (calls through thunk: %d)\n", planB ? 'B' : 'A', frameSeen);
}

int main() {
  InitializeCriticalSection(&logLock);
  wcscpy(gameDir, L"dtest");
  CreateDirectoryW(gameDir, nullptr);
  wchar_t d[MAX_PATH]; swprintf(d, MAX_PATH, L"%ls\\ForgeMods", gameDir); CreateDirectoryW(d, nullptr);
  // NameAtSafe/ReadNameText on a synthetic wide and ANSI FNameEntry
  { alignas(8) uint8_t e[0x80] = {}; int32_t idx = (5 << 1) | 1; memcpy(e + 8, &idx, 4); const wchar_t* w = L"Hello"; memcpy(e + L::NameText, w, 12);
    char b[96] = {}; CHECK(ReadNameText((uintptr_t)e, b)); CHECK(!strcmp(b, "Hello"));
    idx = 5 << 1; memcpy(e + 8, &idx, 4); memcpy(e + L::NameText, "World", 6); char c[96] = {}; CHECK(ReadNameText((uintptr_t)e, c)); CHECK(!strcmp(c, "World")); }
  // anchor scan on the real exe image, mapped but never started (no entry point, no imports resolved)
  if (HMODULE g = LoadLibraryExW(L"D:\\Cracked\\Dungeon Defenders\\Binaries\\Win64\\DunDefGame.exe", nullptr, DONT_RESOLVE_DLL_REFERENCES)) {
    exeOverride = g; std::string why;
    CHECK(Resolve64(why));
    uintptr_t b = (uintptr_t)g;
    CHECK(L::ProcessInternal == b + 0x98690 && L::ProcessEvent == b + 0xA3F70 && L::GMalloc == b + 0x13AC6F8);
    CHECK(L::GNames == b + 0x1462140 && L::GObjects == b + 0x14844B8 && L::GErrorHist == b + 0x13AC770);
    printf("anchors on real image: base %p size 0x%llx %s\n", (void*)g, (unsigned long long)L::ImageSize, why.c_str());
    exeOverride = nullptr;
  } else printf("skipped real-image scan (could not map the exe)\n");
  RunPlan(false);
  RunPlan(true);
  printf(fails ? "FAILED\n" : "all detour tests passed\n");
  return fails;
}
