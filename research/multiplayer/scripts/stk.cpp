#include <windows.h>
#include <tlhelp32.h>
#include <psapi.h>
#include <stdio.h>
#include <stdlib.h>
#include <vector>
// stk <pid> : for every thread, suspend, print RIP and plausible return addresses on its stack (module+offset), resume
int main(int argc,char**argv){
  DWORD pid=atoi(argv[1]);
  HANDLE hp=OpenProcess(PROCESS_ALL_ACCESS,FALSE,pid);
  if(!hp){printf("open fail %lu\n",GetLastError());return 1;}
  HMODULE mods[512]; DWORD need; EnumProcessModules(hp,mods,sizeof mods,&need);
  int nm=need/sizeof(HMODULE);
  struct M{uintptr_t b,e;char n[64];}; std::vector<M> ms;
  for(int i=0;i<nm;i++){MODULEINFO mi;GetModuleInformation(hp,mods[i],&mi,sizeof mi);char nb[MAX_PATH];GetModuleBaseNameA(hp,mods[i],nb,sizeof nb);M m;m.b=(uintptr_t)mi.lpBaseOfDll;m.e=m.b+mi.SizeOfImage;strncpy(m.n,nb,63);m.n[63]=0;ms.push_back(m);}
  auto name=[&](uintptr_t a,char*out){for(auto&m:ms)if(a>=m.b&&a<m.e){sprintf(out,"%s+0x%llx",m.n,(unsigned long long)(a-m.b));return true;}return false;};
  HANDLE sn=CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD,0);THREADENTRY32 te;te.dwSize=sizeof te;
  for(BOOL ok=Thread32First(sn,&te);ok;ok=Thread32Next(sn,&te)){
    if(te.th32OwnerProcessID!=pid)continue;
    HANDLE ht=OpenThread(THREAD_ALL_ACCESS,FALSE,te.th32ThreadID); if(!ht)continue;
    SuspendThread(ht);
    CONTEXT c;c.ContextFlags=CONTEXT_FULL;
    if(GetThreadContext(ht,&c)){
      char nb[200];
      printf("thread %lu RIP=%llx ",te.th32ThreadID,(unsigned long long)c.Rip); if(name(c.Rip,nb))printf("%s",nb); printf("\n");
      uintptr_t sp=c.Rsp; uintptr_t buf[512]; SIZE_T got=0; ReadProcessMemory(hp,(void*)sp,buf,sizeof buf,&got);
      int shown=0;
      for(size_t i=0;i<got/8&&shown<14;i++){ if(name(buf[i],nb)&&strstr(nb,"DunDefGame")){printf("   %s\n",nb);shown++;} }
    }
    ResumeThread(ht);CloseHandle(ht);
  }
}
