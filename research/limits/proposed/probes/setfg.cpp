#include <windows.h>
#include <stdio.h>
#include <string.h>
static const char* want; static HWND found;
static BOOL CALLBACK E(HWND h, LPARAM) { char t[256] = ""; GetWindowTextA(h, t, 256); if (IsWindowVisible(h) && !IsIconic(h) && strstr(t, want)) { found = h; return FALSE; } return TRUE; }
int main(int argc, char** argv) { want = argv[1]; EnumWindows(E, 0); if (!found) { puts("not found"); return 1; }
  keybd_event(VK_MENU,0,0,0); SetForegroundWindow(found); keybd_event(VK_MENU,0,KEYEVENTF_KEYUP,0); Sleep(300);
  printf("fg now = %p wanted %p\n", GetForegroundWindow(), found); return 0; }
