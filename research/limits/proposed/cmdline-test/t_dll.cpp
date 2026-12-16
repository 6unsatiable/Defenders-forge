#include "../cmdline_hook.inc"
extern "C" __declspec(dllexport) int Dummy() { return 1; }
BOOL WINAPI DllMain(HINSTANCE, DWORD r, LPVOID) { if (r == DLL_PROCESS_ATTACH) ForgeAppendCmdLine(L" -borderless"); return TRUE; }
