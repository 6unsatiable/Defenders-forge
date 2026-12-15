# Memory bridge for the live editor. Talks binary over stdin/stdout and only
# ever opens a process called DunDefGame.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;

public static class Bridge {
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool ReadProcessMemory(IntPtr h, IntPtr addr, byte[] buf, IntPtr size, out IntPtr done);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool WriteProcessMemory(IntPtr h, IntPtr addr, byte[] buf, IntPtr size, out IntPtr done);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);

    // request: u8 op, u64 a, u32 b, [payload]    reply: u32 length, bytes
    public static void Run() {
        var input = new BinaryReader(Console.OpenStandardInput());
        var output = Console.OpenStandardOutput();
        IntPtr process = IntPtr.Zero;
        while (true) {
            byte op; ulong a; uint b;
            try { op = input.ReadByte(); a = input.ReadUInt64(); b = input.ReadUInt32(); }
            catch (EndOfStreamException) { break; }
            byte[] reply = new byte[0];
            if (op == 1) {                       // attach
                if (process != IntPtr.Zero) { CloseHandle(process); process = IntPtr.Zero; }
                foreach (var p in Process.GetProcessesByName("DunDefGame")) {
                    try {
                        var m = p.MainModule;
                        process = OpenProcess(0x0400 | 0x0010 | 0x0020 | 0x0008, false, p.Id);
                        if (process == IntPtr.Zero) continue;
                        reply = new byte[16];
                        BitConverter.GetBytes(p.Id).CopyTo(reply, 0);
                        BitConverter.GetBytes((ulong)m.BaseAddress.ToInt64()).CopyTo(reply, 4);
                        BitConverter.GetBytes(m.ModuleMemorySize).CopyTo(reply, 12);
                        break;
                    } catch (Exception) { }
                }
            } else if (op == 2) {                // read b bytes at a
                var buf = new byte[b]; IntPtr done;
                if (ReadProcessMemory(process, new IntPtr((long)a), buf, new IntPtr(b), out done)) reply = buf;
            } else if (op == 3) {                // read b bytes at each of a addresses
                int count = (int)a;
                var addrs = input.ReadBytes(count * 8);
                reply = new byte[count * (int)b];
                var buf = new byte[b]; IntPtr done;
                for (int i = 0; i < count; i++) {
                    ulong at = BitConverter.ToUInt64(addrs, i * 8);
                    if (at != 0 && ReadProcessMemory(process, new IntPtr((long)at), buf, new IntPtr(b), out done))
                        Buffer.BlockCopy(buf, 0, reply, (int)(i * b), (int)b);
                }
            } else if (op == 4) {                // write b bytes at a
                var data = input.ReadBytes((int)b); IntPtr done;
                bool ok = WriteProcessMemory(process, new IntPtr((long)a), data, new IntPtr(b), out done);
                reply = new byte[] { (byte)(ok ? 1 : 0) };
            }
            output.Write(BitConverter.GetBytes(reply.Length), 0, 4);
            output.Write(reply, 0, reply.Length);
            output.Flush();
        }
    }
}
'@
[Bridge]::Run()
