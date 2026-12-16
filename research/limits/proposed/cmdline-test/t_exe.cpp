#include <windows.h>
#include <stdio.h>
extern "C" __declspec(dllimport) int Dummy();
int main() { Dummy(); wprintf(L"[%ls]\n", GetCommandLineW()); return 0; }
