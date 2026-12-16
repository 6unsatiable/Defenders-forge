// real-game tunnel test: host tool tunnel -> 127.0.0.1:7777 (the real hosting game), joiner proxy on 127.0.0.1:<p>
const tunnelExt = require(require('path').resolve(__dirname,'../../../server/ext/tunnel.js'));
const dgram = require('dgram');
const mk = s => tunnelExt.createManager({ bindAddress: '127.0.0.1', settings: Object.assign({ enabled: true, stunServers: [], gamePort: 7777, localPort: 0, keepaliveMs: 500, punchTimeoutMs: 4000, peerTimeoutMs: 8000 }, s) });
(async () => {
  const X = tunnelExt.internals;
  const stun = dgram.createSocket('udp4'); // loopback STUN responder so the tunnel learns its own 127.0.0.1 address (no network is used)
  stun.on('message', (m, r) => { if (X.looksLikeStun(m) && m.readUInt16BE(0) === 1) stun.send(X.stunResponse(m, r.address, r.port), r.port, r.address); });
  await new Promise(r => stun.bind(0, '127.0.0.1', r));
  const sp = stun.address().port;
  const H = mk({ stunServers: ['127.0.0.1:' + sp] }), J = mk({ stunServers: ['127.0.0.1:' + sp] });
  await H.startHost();
  const inv = H.hostInvite();
  console.log('invite candidates', JSON.stringify(inv.e), 'lobby', inv.l);
  await J.startJoin(inv);
  await new Promise(r => setTimeout(r, 1500));
  let js = J.status().join; console.log('join state', js.state, js.mode, js.reply ? 'reply code present' : 'no reply');
  if (js.reply) { try { H.hostReply(js.reply); } catch (e) { console.log('reply err', e.message); } }
  for (let i = 0; i < 20; i++) { js = J.status().join; if (js.state === 'connected') break; await new Promise(r => setTimeout(r, 500)); }
  console.log('join', JSON.stringify({ state: js.state, route: js.route, localPort: js.localPort }));
  console.log('PROXY_PORT=' + js.localPort);
  const fs = require('fs'); fs.writeFileSync(process.argv[2] || 'proxyport.txt', String(js.localPort));
  setInterval(() => { const a = J.status().join, b = H.status().host; console.log(new Date().toISOString().slice(11, 19), 'join', a.state, 'in', a.bytesIn, 'out', a.bytesOut, 'host peers', b.peers.length, 'in', b.bytesIn); }, 5000);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
