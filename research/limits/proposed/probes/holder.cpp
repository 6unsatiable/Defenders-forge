// Offline probe 5: a foreground D3D9 window ("holder") of a given kind; lets a second probe test CreateDevice meanwhile.
// usage: holder <normal|popup> <seconds>
#include <windows.h>
#include <d3d9.h>
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
static LRESULT CALLBACK WP(HWND h, UINT m, WPARAM w, LPARAM l){ return DefWindowProcW(h,m,w,l); }
int main(int argc, char** argv) {
  bool popup = argc > 1 && !strcmp(argv[1], "popup"); int secs = argc > 2 ? atoi(argv[2]) : 15;
  WNDCLASSEXW wc = {sizeof wc}; wc.lpfnWndProc = WP; wc.hInstance = GetModuleHandleW(0); wc.lpszClassName = L"holder"; RegisterClassExW(&wc);
  int W = popup ? GetSystemMetrics(0) : 640, H = popup ? GetSystemMetrics(1) : 360;
  HWND hw = CreateWindowExW(0, L"holder", L"holder (offline test)", popup ? WS_POPUP : WS_OVERLAPPEDWINDOW, 0, 0, W, H, 0, 0, wc.hInstance, 0);
  ShowWindow(hw, SW_SHOW); SetForegroundWindow(hw);
  if (GetForegroundWindow() != hw) { keybd_event(VK_MENU,0,0,0); SetForegroundWindow(hw); keybd_event(VK_MENU,0,KEYEVENTF_KEYUP,0); }
  IDirect3D9* d3d = Direct3DCreate9(D3D_SDK_VERSION);
  D3DPRESENT_PARAMETERS pp = {}; pp.BackBufferWidth = W; pp.BackBufferHeight = H; pp.BackBufferFormat = D3DFMT_A8R8G8B8; pp.BackBufferCount = 1;
  pp.SwapEffect = D3DSWAPEFFECT_DISCARD; pp.hDeviceWindow = hw; pp.Windowed = TRUE; pp.Flags = 1; pp.PresentationInterval = 0x80000000;
  IDirect3DDevice9* dev = 0; HRESULT hr = d3d->CreateDevice(0, D3DDEVTYPE_HAL, hw, 0x146, &pp, &dev);
  printf("holder %s %dx%d fg=%d device hr=%08lx\n", argv[1], W, H, GetForegroundWindow() == hw, hr); fflush(stdout);
  DWORD end = GetTickCount() + secs * 1000;
  while (GetTickCount() < end) { MSG m; while (PeekMessageW(&m,0,0,0,PM_REMOVE)) { TranslateMessage(&m); DispatchMessageW(&m);} if (dev) { dev->Clear(0,0,D3DCLEAR_TARGET,0xff304050,1,0); dev->Present(0,0,0,0);} Sleep(16); }
  return 0;
}
