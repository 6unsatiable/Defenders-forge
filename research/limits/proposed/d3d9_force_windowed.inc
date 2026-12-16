// PROPOSED FALLBACK (not applied): force every D3D9 device the game creates or resets to be WINDOWED, whatever the ini says.
// Only needed if bBorderless/-borderless (the supported path, see background-tick.md rank 1) turns out not to be enough.
// Hook points (verified from the exe's import tables): DunDefGame.exe imports d3d9.dll!Direct3DCreate9
//   32-bit IAT slot VA 0xe4f8fc, 64-bit 0x140e0d120. The only caller of CreateDevice is the render-device init (32-bit 0xc59d41, 64-bit 0x140a002ca,
//   same function as the lost-device Reset loop 0xc597d3 / 0x1409ffc5e).
// How: patch the exe's IAT slot to Hk_Direct3DCreate9; it calls the real one, then patches IDirect3D9 vtable slot 16 (CreateDevice) and,
// after the device exists, IDirect3DDevice9 vtable slot 16 (Reset). Both set pp->Windowed=TRUE, refresh rate 0.
// Caveats (hypotheses, not tested in the game): window stays a WS_POPUP at the requested size (no desktop mode switch, so a 1760x990 window on a
// 1920x1080 desktop); the engine still believes it is fullscreen (cursor clipping, ShowCursor, Alt-Tab handling follow its fullscreen code).
#pragma once
#include <windows.h>
#include <d3d9.h>

typedef HRESULT (STDMETHODCALLTYPE *PFN_CreateDevice)(IDirect3D9*, UINT, D3DDEVTYPE, HWND, DWORD, D3DPRESENT_PARAMETERS*, IDirect3DDevice9**);
typedef HRESULT (STDMETHODCALLTYPE *PFN_Reset)(IDirect3DDevice9*, D3DPRESENT_PARAMETERS*);
static PFN_CreateDevice g_realCreateDevice; static PFN_Reset g_realReset;
static void FW_Windowed(D3DPRESENT_PARAMETERS* pp) { if (pp && !pp->Windowed) { pp->Windowed = TRUE; pp->FullScreen_RefreshRateInHz = 0; } }
static bool FW_PatchSlot(void** slot, void* repl, void** orig) { DWORD o; if (!VirtualProtect(slot, sizeof(void*), PAGE_READWRITE, &o)) return false; *orig = *slot; *slot = repl; VirtualProtect(slot, sizeof(void*), o, &o); return true; }
static HRESULT STDMETHODCALLTYPE Hk_Reset(IDirect3DDevice9* d, D3DPRESENT_PARAMETERS* pp) { FW_Windowed(pp); return g_realReset(d, pp); }
static HRESULT STDMETHODCALLTYPE Hk_CreateDevice(IDirect3D9* s, UINT a, D3DDEVTYPE t, HWND h, DWORD f, D3DPRESENT_PARAMETERS* pp, IDirect3DDevice9** out) {
  FW_Windowed(pp);
  HRESULT hr = g_realCreateDevice(s, a, t, h, f, pp, out);
  if (SUCCEEDED(hr) && out && *out && !g_realReset) FW_PatchSlot((void**)&(*(void***)*out)[16], (void*)&Hk_Reset, (void**)&g_realReset);
  return hr;
}
typedef IDirect3D9* (WINAPI *PFN_Create9)(UINT);
static PFN_Create9 g_realCreate9;
static IDirect3D9* WINAPI Hk_Direct3DCreate9(UINT v) {
  IDirect3D9* d = g_realCreate9(v);
  if (d && !g_realCreateDevice) FW_PatchSlot((void**)&(*(void***)d)[16], (void*)&Hk_CreateDevice, (void**)&g_realCreateDevice);
  return d;
}
// call once from DllMain; patches the exe's own import slot only (d3d9.dll itself is untouched)
static bool ForgeForceWindowedD3D9() {
  BYTE* b = (BYTE*)GetModuleHandleW(nullptr); auto nt = (IMAGE_NT_HEADERS*)(b + ((IMAGE_DOS_HEADER*)b)->e_lfanew);
  auto dir = nt->OptionalHeader.DataDirectory[IMAGE_DIRECTORY_ENTRY_IMPORT]; if (!dir.VirtualAddress) return false;
  for (auto d = (IMAGE_IMPORT_DESCRIPTOR*)(b + dir.VirtualAddress); d->Name; d++) {
    if (_stricmp((char*)(b + d->Name), "d3d9.dll")) continue;
    auto o = (IMAGE_THUNK_DATA*)(b + d->OriginalFirstThunk); auto f = (IMAGE_THUNK_DATA*)(b + d->FirstThunk);
    for (; o->u1.AddressOfData; o++, f++) {
      if (IMAGE_SNAP_BY_ORDINAL(o->u1.Ordinal)) continue;
      if (strcmp((char*)((IMAGE_IMPORT_BY_NAME*)(b + o->u1.AddressOfData))->Name, "Direct3DCreate9")) continue;
      return FW_PatchSlot((void**)&f->u1.Function, (void*)&Hk_Direct3DCreate9, (void**)&g_realCreate9);
    }
  }
  return false;
}
