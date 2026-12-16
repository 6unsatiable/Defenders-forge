Helper scripts used for the multiplayer research (bash, Windows + Git Bash; paths point at the author's PC, edit before use):
  mpup.sh       restart both games, host from the 32-bit menu (Private Match, real mouse clicks), join from the 64-bit with ForgeJoin.join (JPORT=<port> to join through a tunnel proxy)
  mousepid.sh   PIDSEL=<pid> mousepid.sh click X Y   real mouse click in one game window;  frontpid.sh <pid>  bring that window to the front (needed for a second instance)
  q.sh / q64.sh run Lua in the 32 / 64-bit game through the test bridge (forge.ini Bridge=1);  restart.sh / front.sh start and focus helpers
  tun.js        loopback Easy-connect tunnel (host to 127.0.0.1:7777, joiner proxy port written to a file) with a local STUN responder
  stk.cpp       thread stack sampler (x86_64-w64-mingw32-clang++ -static stk.cpp -lpsapi): used to see the D3DERR_DEVICELOST loop of the hung second instance
Run the games with a backup of the saves first and restore them afterwards.
