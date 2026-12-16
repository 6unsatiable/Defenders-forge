#include <windows.h>
#include <stdio.h>
static const char* WANT;
static BOOL CALLBACK E(HWND h, LPARAM) {
  DWORD pid; GetWindowThreadProcessId(h, &pid); wchar_t t[128] = L"", c[64] = L""; GetWindowTextW(h, t, 128); GetClassNameW(h, c, 64);
  HANDLE p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid); char n[MAX_PATH] = "?"; DWORD sz = MAX_PATH; if (p) { QueryFullProcessImageNameA(p, 0, n, &sz); CloseHandle(p); }
  if (!strstr(n, WANT)) return TRUE;
  RECT r; GetWindowRect(h, &r); LONG st = GetWindowLongW(h, GWL_STYLE), ex = GetWindowLongW(h, GWL_EXSTYLE);
  printf("pid=%lu hwnd=%p class=%ls title=%ls vis=%d rect=%ld,%ld-%ld,%ld style=%08lx exstyle=%08lx fg=%d\n", pid, h, c, t, IsWindowVisible(h), r.left, r.top, r.right, r.bottom, st, ex, GetForegroundWindow() == h);
  return TRUE;
}
int main(int c, char** v) { WANT = v[1]; EnumWindows(E, 0); printf("screen %dx%d\n", GetSystemMetrics(0), GetSystemMetrics(1)); return 0; }
