// Offline probe 2: device created while FOREGROUND, then the window loses the foreground (another own window takes it).
// Logs what plain D3D9 does (Present / TestCooperativeLevel / Reset / resource creation / draw) in the lost phase.
#include <windows.h>
#include <d3d9.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
typedef HRESULT (WINAPI *PFNEX)(UINT, IDirect3D9Ex**);
static LRESULT CALLBACK WP(HWND h, UINT m, WPARAM w, LPARAM l){ return DefWindowProcW(h,m,w,l); }
static void front(HWND h){
  ShowWindow(h, SW_SHOW); SetForegroundWindow(h);
  if (GetForegroundWindow() != h) { keybd_event(VK_MENU,0,0,0); SetForegroundWindow(h); keybd_event(VK_MENU,0,KEYEVENTF_KEYUP,0); }
}
int main(int argc, char** argv) {
  bool ex = argc > 1 && !strcmp(argv[1], "ex");
  WNDCLASSEXW wc = {sizeof wc}; wc.lpfnWndProc = WP; wc.hInstance = GetModuleHandleW(0); wc.lpszClassName = L"probe2";
  RegisterClassExW(&wc);
  HWND A = CreateWindowExW(0, L"probe2", L"probe A (D3D, offline test)", WS_OVERLAPPEDWINDOW, 100, 100, 640, 360, 0, 0, wc.hInstance, 0);
  HWND B = CreateWindowExW(0, L"probe2", L"probe B (plain)", WS_OVERLAPPEDWINDOW, 800, 100, 300, 200, 0, 0, wc.hInstance, 0);
  front(A); Sleep(300);
  printf("mode=%s A is foreground: %d\n", ex ? "D3D9Ex" : "D3D9", GetForegroundWindow() == A);
  IDirect3D9* d3d = 0; IDirect3D9Ex* d3dex = 0;
  if (ex) { PFNEX f = (PFNEX)GetProcAddress(LoadLibraryA("d3d9.dll"), "Direct3DCreate9Ex"); f(D3D_SDK_VERSION, &d3dex); d3d = d3dex; } else d3d = Direct3DCreate9(D3D_SDK_VERSION);
  D3DPRESENT_PARAMETERS pp = {}; pp.BackBufferWidth = 640; pp.BackBufferHeight = 360; pp.BackBufferFormat = D3DFMT_A8R8G8B8; pp.BackBufferCount = 1;
  pp.SwapEffect = D3DSWAPEFFECT_DISCARD; pp.hDeviceWindow = A; pp.Windowed = TRUE; pp.Flags = 1; pp.PresentationInterval = 0x80000000;
  IDirect3DDevice9* dev = 0; HRESULT hr;
  if (ex) hr = d3dex->CreateDeviceEx(0, D3DDEVTYPE_HAL, A, 0x146, &pp, 0, (IDirect3DDevice9Ex**)&dev); else hr = d3d->CreateDevice(0, D3DDEVTYPE_HAL, A, 0x146, &pp, &dev);
  printf("CreateDevice (foreground) hr=%08lx\n", hr); if (FAILED(hr)) return 1;
  DWORD t0 = GetTickCount(); bool switched = false; int n = 0; HRESULT lastP = 1, lastT = 1; bool didprobe = false;
  while (GetTickCount() - t0 < 9000) {
    MSG m; while (PeekMessageW(&m, 0, 0, 0, PM_REMOVE)) { TranslateMessage(&m); DispatchMessageW(&m); }
    if (!switched && GetTickCount() - t0 > 2500) { { HWND tb = FindWindowW(L"Shell_TrayWnd", 0); SetForegroundWindow(tb); } switched = true; printf("-- taskbar fg=%d (A fg %d)\n", GetForegroundWindow() != 0 && GetForegroundWindow() != A, GetForegroundWindow() == A); }
    HRESULT c = dev->Clear(0, 0, D3DCLEAR_TARGET, 0xff203040, 1, 0);
    HRESULT p = dev->Present(0, 0, 0, 0);
    HRESULT t = dev->TestCooperativeLevel();
    if (p != lastP || t != lastT) { printf("t=%lu n=%d clear=%08lx present=%08lx test=%08lx fgA=%d\n", GetTickCount() - t0, n, c, p, t, GetForegroundWindow() == A); lastP = p; lastT = t; }
    if (switched && p == (HRESULT)0x88760868 && !didprobe) {
      didprobe = true;
      IDirect3DTexture9* tx = 0; IDirect3DVertexBuffer9* vb = 0; float v[9] = {0};
      printf("  lost-phase calls: CreateTexture(MANAGED)=%08lx ", dev->CreateTexture(64, 64, 1, 0, D3DFMT_A8R8G8B8, D3DPOOL_MANAGED, &tx, 0));
      printf("CreateTexture(DEFAULT)=%08lx ", dev->CreateTexture(64, 64, 1, 0, D3DFMT_A8R8G8B8, D3DPOOL_DEFAULT, &tx, 0));
      printf("CreateVB(DEFAULT)=%08lx ", dev->CreateVertexBuffer(256, 0, 0, D3DPOOL_DEFAULT, &vb, 0));
      printf("BeginScene=%08lx ", dev->BeginScene()); printf("DrawPrimUP=%08lx ", dev->DrawPrimitiveUP(D3DPT_TRIANGLELIST, 1, v, 12)); printf("EndScene=%08lx ", dev->EndScene());
      printf("Reset=%08lx\n", dev->Reset(&pp));
    }
    n++; Sleep(8);
  }
  printf("frames=%d\n", n);
  return 0;
}
