// Offline probe 6: windowed plain D3D9 device; phases: normal (fg) / covered by another window / minimized. Logs Present, TestCooperativeLevel, Clear, BeginScene.
#include <windows.h>
#include <d3d9.h>
#include <stdio.h>
static LRESULT CALLBACK WP(HWND h, UINT m, WPARAM w, LPARAM l){ return DefWindowProcW(h,m,w,l); }
int main() {
  WNDCLASSEXW wc = {sizeof wc}; wc.lpfnWndProc = WP; wc.hInstance = GetModuleHandleW(0); wc.lpszClassName = L"m6"; RegisterClassExW(&wc);
  HWND A = CreateWindowExW(0, L"m6", L"probe A (offline)", WS_OVERLAPPEDWINDOW, 100, 100, 640, 360, 0, 0, wc.hInstance, 0);
  HWND C = CreateWindowExW(WS_EX_TOPMOST, L"m6", L"cover", WS_POPUP, 50, 50, 800, 500, 0, 0, wc.hInstance, 0);
  ShowWindow(A, SW_SHOWNOACTIVATE);
  IDirect3D9* d3d = Direct3DCreate9(D3D_SDK_VERSION);
  D3DPRESENT_PARAMETERS pp = {}; pp.BackBufferWidth = 640; pp.BackBufferHeight = 360; pp.BackBufferFormat = D3DFMT_A8R8G8B8; pp.BackBufferCount = 1;
  pp.SwapEffect = D3DSWAPEFFECT_DISCARD; pp.hDeviceWindow = A; pp.Windowed = TRUE; pp.Flags = 1; pp.PresentationInterval = 0x80000000;
  IDirect3DDevice9* dev = 0; HRESULT hr = d3d->CreateDevice(0, D3DDEVTYPE_HAL, A, 0x146, &pp, &dev); printf("create hr=%08lx\n", hr); if (FAILED(hr)) return 1;
  const char* ph[] = {"normal(visible, not fg)", "covered by topmost window", "minimized", "restored"};
  for (int p = 0; p < 4; p++) {
    if (p == 1) ShowWindow(C, SW_SHOWNOACTIVATE);
    if (p == 2) { ShowWindow(C, SW_HIDE); ShowWindow(A, SW_MINIMIZE); }
    if (p == 3) ShowWindow(A, SW_SHOWNOACTIVATE);
    DWORD end = GetTickCount() + 1500; int n = 0; HRESULT lp = 99, lt = 99, lc = 99, lb = 99; DWORD t0 = GetTickCount();
    while (GetTickCount() < end) { MSG m; while (PeekMessageW(&m,0,0,0,PM_REMOVE)) { TranslateMessage(&m); DispatchMessageW(&m);} 
      HRESULT b = dev->BeginScene(); HRESULT c = dev->Clear(0,0,D3DCLEAR_TARGET,0xff203040,1,0); dev->EndScene(); HRESULT pr = dev->Present(0,0,0,0); HRESULT t = dev->TestCooperativeLevel();
      if (pr != lp || t != lt || c != lc || b != lb) { printf("  [%s] n=%d begin=%08lx clear=%08lx present=%08lx test=%08lx iconic=%d\n", ph[p], n, b, c, pr, t, IsIconic(A)); lp = pr; lt = t; lc = c; lb = b; }
      n++; Sleep(4); }
    printf("[%s] frames in 1.5s = %d  (t=%lums)\n", ph[p], n, GetTickCount() - t0);
  }
  return 0;
}
