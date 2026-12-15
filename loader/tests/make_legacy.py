# Makes build/test/legacy_proxy.cpp: the loader as it was before structs and lists (proxy.pre-structs.cpp.bak) plus the
# three test seams (engine addresses overridable, allocator stand-in). Nothing else is changed.
import re, sys, os
here = os.path.dirname(os.path.abspath(__file__))
s = open(os.path.join(here, '..', 'proxy.pre-structs.cpp.bak'), encoding='utf-8').read()
s = s.replace('  const uintptr_t GNames = 0x1166254, GObjects = 0x117858c;', '  inline uintptr_t GNames = 0x1166254, GObjects = 0x117858c;')
for n in ('ProcessEvent', 'GMalloc', 'GMallocMalloc'):
    s = re.sub(r'  const uintptr_t %s = ' % n, '  inline uintptr_t %s = ' % n, s)
old = 'static void* EngineMalloc(size_t bytes) {\n'
assert old in s
s = s.replace(old, 'struct TestAlloc { void* (*alloc)(size_t); void* (*realloc)(void*, size_t); };\nstatic TestAlloc* testAlloc = nullptr;\nstatic void* EngineMalloc(size_t bytes) {\n  if (testAlloc) return testAlloc->alloc(bytes);\n', 1)
os.makedirs(os.path.join(here, '..', 'build', 'test'), exist_ok=True)
open(os.path.join(here, '..', 'build', 'test', 'legacy_proxy.cpp'), 'w', encoding='utf-8', newline='').write(s)
