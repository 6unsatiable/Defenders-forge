#include <windows.h>
#include <d3d9.h>
#include <stdio.h>
typedef HRESULT (WINAPI *PFNEX)(UINT, IDirect3D9Ex**);
static LRESULT CALLBACK WP(HWND h, UINT m, WPARAM w, LPARAM l){ return DefWindowProcW(h,m,w,l); }
int main() {
  WNDCLASSEXW wc = {sizeof wc}; wc.lpfnWndProc = WP; wc.hInstance = GetModuleHandleW(0); wc.lpszClassName = L"ex"; RegisterClassExW(&wc);
  HWND A = CreateWindowExW(0, L"ex", L"ex", WS_OVERLAPPEDWINDOW, 100, 100, 320, 200, 0, 0, wc.hInstance, 0); ShowWindow(A, SW_SHOWNOACTIVATE);
  IDirect3D9Ex* d3d = 0; ((PFNEX)GetProcAddress(LoadLibraryA("d3d9.dll"), "Direct3DCreate9Ex"))(D3D_SDK_VERSION, &d3d);
  D3DPRESENT_PARAMETERS pp = {}; pp.BackBufferWidth = 320; pp.BackBufferHeight = 200; pp.BackBufferFormat = D3DFMT_A8R8G8B8; pp.BackBufferCount = 1; pp.SwapEffect = D3DSWAPEFFECT_DISCARD; pp.hDeviceWindow = A; pp.Windowed = TRUE; pp.Flags = 1; pp.PresentationInterval = 0x80000000;
  IDirect3DDevice9Ex* d = 0; HRESULT hr = d3d->CreateDeviceEx(0, D3DDEVTYPE_HAL, A, 0x146, &pp, 0, &d); printf("CreateDeviceEx hr=%08lx\n", hr); if (FAILED(hr)) return 1;
  IDirect3DTexture9* t = 0; printf("MANAGED tex=%08lx ", d->CreateTexture(64,64,1,0,D3DFMT_A8R8G8B8,D3DPOOL_MANAGED,&t,0));
  printf("DEFAULT tex=%08lx ", d->CreateTexture(64,64,1,0,D3DFMT_A8R8G8B8,D3DPOOL_DEFAULT,&t,0));
  IDirect3DVertexBuffer9* v = 0; printf("MANAGED VB=%08lx ", d->CreateVertexBuffer(256,0,0,D3DPOOL_MANAGED,&v,0));
  IDirect3DQuery9* q = 0; printf("EVENT query=%08lx\n", d->CreateQuery(D3DQUERYTYPE_EVENT,&q));
  return 0;
}
