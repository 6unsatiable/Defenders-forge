// Offline probe 3: can CreateDevice of a NON-foreground windowed window succeed if d3d9.dll's own USER32 imports are patched?
// usage: iatprobe <hooklist>   hooklist: comma list of fg,iconic,wininfo,active  (patches d3d9.dll's import table only)
#include <windows.h>
#include <d3d9.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
static HWND g_hw;
static HWND WINAPI fakeFg() { return g_hw; }
static BOOL WINAPI fakeIconic(HWND) { return FALSE; }
static BOOL patch(HMODULE m, const char* dll, const char* fn, void* repl) {
  BYTE* b = (BYTE*)m; auto nt = (IMAGE_NT_HEADERS*)(b + ((IMAGE_DOS_HEADER*)b)->e_lfanew);
  auto dir = nt->OptionalHeader.DataDirectory[IMAGE_DIRECTORY_ENTRY_IMPORT];
  for (auto d = (IMAGE_IMPORT_DESCRIPTOR*)(b + dir.VirtualAddress); d->Name; d++) {
    if (_stricmp((char*)(b + d->Name), dll)) continue;
    auto o = (IMAGE_THUNK_DATA*)(b + d->OriginalFirstThunk); auto f = (IMAGE_THUNK_DATA*)(b + d->FirstThunk);
    for (; o->u1.AddressOfData; o++, f++) {
      if (IMAGE_SNAP_BY_ORDINAL(o->u1.Ordinal)) continue;
      auto nm = (IMAGE_IMPORT_BY_NAME*)(b + o->u1.AddressOfData);
      if (!strcmp((char*)nm->Name, fn)) { DWORD old; VirtualProtect(&f->u1.Function, sizeof(void*), PAGE_READWRITE, &old); f->u1.Function = (ULONG_PTR)repl; VirtualProtect(&f->u1.Function, sizeof(void*), old, &old); return TRUE; }
    }
  }
  return FALSE;
}
static LRESULT CALLBACK WP(HWND h, UINT m, WPARAM w, LPARAM l){ return DefWindowProcW(h,m,w,l); }
int main(int argc, char** argv) {
  const char* hooks = argc > 1 ? argv[1] : "";
  WNDCLASSEXW wc = {sizeof wc}; wc.lpfnWndProc = WP; wc.hInstance = GetModuleHandleW(0); wc.lpszClassName = L"probe3"; RegisterClassExW(&wc);
  HWND hw = CreateWindowExW(0, L"probe3", L"probe3 (offline test)", WS_OVERLAPPEDWINDOW, 100, 100, 640, 360, 0, 0, wc.hInstance, 0);
  g_hw = hw; ShowWindow(hw, SW_SHOWNOACTIVATE);
  HMODULE d9 = LoadLibraryA("d3d9.dll");
  if (strstr(hooks, "fg")) printf("patch GetForegroundWindow: %d\n", patch(d9, "USER32.dll", "GetForegroundWindow", (void*)fakeFg));
  if (strstr(hooks, "iconic")) printf("patch IsIconic: %d\n", patch(d9, "USER32.dll", "IsIconic", (void*)fakeIconic));
  IDirect3D9* d3d = Direct3DCreate9(D3D_SDK_VERSION);
  D3DPRESENT_PARAMETERS pp = {}; pp.BackBufferWidth = 640; pp.BackBufferHeight = 360; pp.BackBufferFormat = D3DFMT_A8R8G8B8; pp.BackBufferCount = 1;
  pp.SwapEffect = D3DSWAPEFFECT_DISCARD; pp.hDeviceWindow = hw; pp.Windowed = TRUE; pp.Flags = 1; pp.PresentationInterval = 0x80000000;
  IDirect3DDevice9* dev = 0; HRESULT hr = d3d->CreateDevice(0, D3DDEVTYPE_HAL, hw, 0x146, &pp, &dev);
  printf("hooks=[%s] CreateDevice hr=%08lx realfg=%d\n", hooks, hr, GetForegroundWindow() == hw);
  if (SUCCEEDED(hr)) { for (int i = 0; i < 100; i++) { dev->Clear(0,0,D3DCLEAR_TARGET,0xff102030,1,0); HRESULT p = dev->Present(0,0,0,0); if (i % 50 == 0) printf("present=%08lx test=%08lx\n", p, dev->TestCooperativeLevel()); Sleep(10);} }
  return 0;
}
