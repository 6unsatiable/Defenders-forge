// Offline probe 4: one CreateDevice attempt (windowed, not foreground), prints who IS the foreground window.
#include <windows.h>
#include <d3d9.h>
#include <stdio.h>
static LRESULT CALLBACK WP(HWND h, UINT m, WPARAM w, LPARAM l){ return DefWindowProcW(h,m,w,l); }
int main() {
  WNDCLASSEXW wc = {sizeof wc}; wc.lpfnWndProc = WP; wc.hInstance = GetModuleHandleW(0); wc.lpszClassName = L"probe4"; RegisterClassExW(&wc);
  HWND hw = CreateWindowExW(0, L"probe4", L"probe4", WS_OVERLAPPEDWINDOW, 100, 100, 320, 200, 0, 0, wc.hInstance, 0);
  ShowWindow(hw, SW_SHOWNOACTIVATE);
  HWND fg = GetForegroundWindow(); DWORD pid = 0; GetWindowThreadProcessId(fg, &pid); char name[MAX_PATH] = "?"; wchar_t cls[64] = L"";
  if (HANDLE p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid)) { DWORD n = MAX_PATH; QueryFullProcessImageNameA(p, 0, name, &n); CloseHandle(p); }
  GetClassNameW(fg, cls, 64);
  IDirect3D9* d3d = Direct3DCreate9(D3D_SDK_VERSION);
  D3DPRESENT_PARAMETERS pp = {}; pp.BackBufferWidth = 320; pp.BackBufferHeight = 200; pp.BackBufferFormat = D3DFMT_A8R8G8B8; pp.BackBufferCount = 1;
  pp.SwapEffect = D3DSWAPEFFECT_DISCARD; pp.hDeviceWindow = hw; pp.Windowed = TRUE; pp.Flags = 1; pp.PresentationInterval = 0x80000000;
  IDirect3DDevice9* dev = 0; HRESULT hr = d3d->CreateDevice(0, D3DDEVTYPE_HAL, hw, 0x146, &pp, &dev);
  printf("hr=%08lx fgpid=%lu fgclass=%ls fgexe=%s\n", hr, pid, cls, strrchr(name, '\\') ? strrchr(name, '\\') + 1 : name);
  if (dev) dev->Release(); return 0;
}
