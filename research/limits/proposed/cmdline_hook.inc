// PROPOSED (not applied to loader\proxy.cpp): append extra switches to the process command line before the engine parses it.
// Use: call ForgeAppendCmdLine(L" -borderless") from DllMain(DLL_PROCESS_ATTACH) of the dinput8 proxy (runs before the exe's CRT start-up,
// because the proxy is a static import of DunDefGame.exe). Works for 32 and 64-bit builds (IAT slot of KERNEL32!GetCommandLineW:
// 32-bit 0xe4f10c, 64-bit 0x140e0c220 in the 2020-02-02 DunDefGame.exe; found by name here, so no address needed).
// Why an IAT patch and not the PEB: kernelbase keeps its own copy of the command line, so editing PEB->ProcessParameters does not change
// what GetCommandLineW returns. The exe calls GetCommandLineW twice (CRT: 32-bit 0xbc3a14, 64-bit 0x1409521f5; engine appInit: 0xc782af / 0x140a23350).
#pragma once
#include <windows.h>
#include <string.h>
#include <wchar.h>

static wchar_t g_forgeCmd[4096];
static LPWSTR WINAPI ForgeGetCommandLineW() { return g_forgeCmd; }

// returns true when the slot was patched
static bool ForgeAppendCmdLine(const wchar_t* extra) {
  const wchar_t* orig = GetCommandLineW();
  // do not add a switch the user already passed (case-insensitive substring test on the switch name)
  wchar_t sw[64]; int n = 0; const wchar_t* p = extra; while (*p == L' ' || *p == L'-') p++;
  while (*p && *p != L' ' && n < 63) sw[n++] = *p++; sw[n] = 0;
  for (const wchar_t* s = orig; *s; s++) if (!_wcsnicmp(s, sw, n)) return false;
  if (wcslen(orig) + wcslen(extra) + 1 >= 4096) return false;
  wcscpy(g_forgeCmd, orig); wcscat(g_forgeCmd, extra);
  BYTE* b = (BYTE*)GetModuleHandleW(nullptr);
  auto nt = (IMAGE_NT_HEADERS*)(b + ((IMAGE_DOS_HEADER*)b)->e_lfanew);
  auto dir = nt->OptionalHeader.DataDirectory[IMAGE_DIRECTORY_ENTRY_IMPORT];
  if (!dir.VirtualAddress) return false;
  for (auto d = (IMAGE_IMPORT_DESCRIPTOR*)(b + dir.VirtualAddress); d->Name; d++) {
    if (_stricmp((char*)(b + d->Name), "KERNEL32.dll")) continue;
    auto o = (IMAGE_THUNK_DATA*)(b + d->OriginalFirstThunk); auto f = (IMAGE_THUNK_DATA*)(b + d->FirstThunk);
    for (; o->u1.AddressOfData; o++, f++) {
      if (IMAGE_SNAP_BY_ORDINAL(o->u1.Ordinal)) continue;
      auto nm = (IMAGE_IMPORT_BY_NAME*)(b + o->u1.AddressOfData);
      if (strcmp((char*)nm->Name, "GetCommandLineW")) continue;
      DWORD old; if (!VirtualProtect(&f->u1.Function, sizeof(void*), PAGE_READWRITE, &old)) return false;
      f->u1.Function = (ULONG_PTR)&ForgeGetCommandLineW;
      VirtualProtect(&f->u1.Function, sizeof(void*), old, &old);
      return true;
    }
  }
  return false;
}
