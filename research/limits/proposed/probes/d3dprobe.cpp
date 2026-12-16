// Offline probe (not the game): does a WINDOWED D3D9 device go "lost" when its window is not the foreground window?
// usage: d3dprobe [ex] [seconds]
#include <windows.h>
#include <d3d9.h>
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
typedef HRESULT (WINAPI *PFNEX)(UINT, IDirect3D9Ex**);
static LRESULT CALLBACK WP(HWND h, UINT m, WPARAM w, LPARAM l){ return DefWindowProcW(h,m,w,l); }
int main(int argc, char** argv) {
  bool ex = argc > 1 && !strcmp(argv[1], "ex");
  int secs = argc > 2 ? atoi(argv[2]) : (argc > 1 && !ex ? atoi(argv[1]) : 8);
  WNDCLASSEXW wc = {sizeof wc}; wc.lpfnWndProc = WP; wc.hInstance = GetModuleHandleW(0); wc.lpszClassName = L"probe"; wc.style = 0x20;
  RegisterClassExW(&wc);
  HWND hw = CreateWindowExW(0, L"probe", L"d3dprobe (offline test, not the game)", getenv("STYLE")?strtoul(getenv("STYLE"),0,16):WS_OVERLAPPEDWINDOW, 100, 100, 640, 360, 0, 0, wc.hInstance, 0);
  ShowWindow(hw, SW_SHOWNOACTIVATE);
  printf("mode=%s fg_at_start=%d\n", ex ? "D3D9Ex" : "D3D9", GetForegroundWindow() == hw);
  IDirect3D9* d3d = 0; IDirect3D9Ex* d3dex = 0;
  if (ex) { PFNEX f = (PFNEX)GetProcAddress(LoadLibraryA("d3d9.dll"), "Direct3DCreate9Ex"); HRESULT h = f(D3D_SDK_VERSION, &d3dex); printf("Direct3DCreate9Ex hr=%08lx\n", h); d3d = d3dex; }
  else d3d = Direct3DCreate9(D3D_SDK_VERSION);
  D3DPRESENT_PARAMETERS pp = {}; pp.BackBufferWidth = 640; pp.BackBufferHeight = 360; pp.BackBufferFormat = D3DFMT_A8R8G8B8; pp.BackBufferCount = 1;
  pp.SwapEffect = (D3DSWAPEFFECT)(getenv("SWAP")?atoi(getenv("SWAP")):1); pp.hDeviceWindow = hw; pp.Windowed = TRUE; pp.Flags = getenv("LOCK")?atoi(getenv("LOCK")):1; pp.PresentationInterval = getenv("PI")?strtoul(getenv("PI"),0,16):0x80000000;
  DWORD cflags = getenv("CF")?strtoul(getenv("CF"),0,16):0x146; IDirect3DDevice9* dev = 0; HRESULT hr; DWORD t0 = GetTickCount();
  for (int tries = 0; tries < 3; tries++) {
    if (ex) hr = d3dex->CreateDeviceEx(0, D3DDEVTYPE_HAL, hw, cflags, &pp, 0, (IDirect3DDevice9Ex**)&dev);
    else hr = d3d->CreateDevice(0, D3DDEVTYPE_HAL, hw, cflags, &pp, &dev);
    printf("CreateDevice try %d hr=%08lx fg=%d focus=%d\n", tries, hr, GetForegroundWindow() == hw, GetFocus() == hw);
    if (hr != (HRESULT)0x88760868) break; Sleep(500);
  }
  if (FAILED(hr)) { printf("no device\n"); return 1; }
  DWORD end = GetTickCount() + secs * 1000; int n = 0; HRESULT lastP = 1, lastT = 1; int changes = 0;
  while (GetTickCount() < end) {
    MSG m; while (PeekMessageW(&m, 0, 0, 0, PM_REMOVE)) { TranslateMessage(&m); DispatchMessageW(&m); }
    HRESULT c = dev->Clear(0, 0, D3DCLEAR_TARGET, 0xff203040 + (n & 0xff), 1, 0);
    HRESULT p = dev->Present(0, 0, 0, 0);
    HRESULT t = dev->TestCooperativeLevel();
    if (p != lastP || t != lastT || n % 120 == 0) { printf("t=%lu n=%d clear=%08lx present=%08lx test=%08lx fg=%d focus=%d iconic=%d\n", GetTickCount() - t0, n, c, p, t, GetForegroundWindow() == hw, GetFocus() == hw, IsIconic(hw)); lastP = p; lastT = t; changes++; }
    n++; Sleep(8);
  }
  printf("frames=%d\n", n);
  dev->Release(); d3d->Release();
  return 0;
}
