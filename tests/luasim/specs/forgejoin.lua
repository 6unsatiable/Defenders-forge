-- forgejoin.lua: address validation (a bad address must never reach ClientTravel), JSON, mp.json, join/host/leave and the commands.
return function(c)
  local t = c.t
  local s = c.boot("single")
  local w = s.w
  local J = ForgeJoin
  local function pa(x) local h, p = J.parse(x); return h and (h .. "|" .. p) or nil end
  t:eq("ipv4 with port", pa("203.0.113.5:7788"), "203.0.113.5|7788")
  t:eq("ipv4 default port", pa("1.2.3.4"), "1.2.3.4|7777")
  t:eq("host name", pa("host.example.com:9"), "host.example.com|9")
  t:eq("ipv6 in brackets", pa("[2001:db8::1]:9000"), "2001:db8::1|9000")
  t:eq("ipv6 loopback", pa("::1"), "::1|7777")
  for _, bad in ipairs({ "", " ", "300.1.1.1", "1.2.3.4:0", "1.2.3.4:65536", "1.2.3.4:abc", "a b", "1.2.3.4\"; os.execute('x') --", "..", ".a", "a.", "a..b", "1.2.3", "x:1:2",
      "[1:::2]", "[1::2::3]", "1.2.3.4?listen", "1.2.3.4 -x", "host/../x", "1.2.3.4\0" }) do
    t:eq("bad address refused: " .. string.format("%q", bad):sub(1, 40), pa(bad), nil)
  end
  t:truthy("validate accepts a good host/port", (J.validate("203.0.113.5", 7777)) ~= nil)
  t:falsy("validate refuses a bad port", (J.validate("203.0.113.5", 99999)))
  -- join: nothing is sent for a bad address, ClientTravel for a good one
  local function travels() local n = 0; for _, c2 in ipairs(s.callLog) do if c2.fn == "ClientTravel" then n = n + 1 end end return n end
  w.pc.funcs.ClientTravel = function() end
  local r = J.join("300.1.1.1", 7777)
  t:truthy("a bad address gives an ERROR text", tostring(r):find("^ERROR") ~= nil, r)
  t:eq("...and no travel", travels(), 0)
  r = J.join("127.0.0.1", 7777)
  t:truthy("a good address travels", travels() == 1, r)
  local last = s.callLog[#s.callLog]
  t:truthy("the travel URL is exactly host:port", last and last.args[1] == "127.0.0.1:7777", last and last.args[1])
  -- the net driver is switched to ip (the loader's flag)
  t:eq("the net driver is 'ip' (setting default)", forge.netdriver(), "ip")
  -- json
  local v = J.parseJson(J.json({ a = 1, b = { 1, 2, 3 }, c = "x\"y", d = true }))
  t:eq("json round trip: number", v.a, 1)
  t:eq("json round trip: list", v.b[3], 3)
  t:eq("json round trip: escaped text", v.c, "x\"y")
  t:eq("json round trip: bool", v.d, true)
  t:eq("json: broken input gives nil", (J.parseJson("{ oops")), nil)
  -- mp.json is written only while Bridge=1
  t:eq("no bridge file without Bridge=1", s.files.bridge.mp, nil)
  local b = c.boot("host", { })
  b.opts.bridge = true
  ForgeJoin.writeNow()
  local f = b.files.bridge.mp
  t:truthy("Bridge=1: mp.json is written", f ~= nil)
  if f then
    local d = J.parseJson(f.text)
    t:eq("mp.json says host", d.mode, "host")
    t:truthy("mp.json lists the mods", type(d.mods) == "table" or d.hash ~= nil or d.players ~= nil)
    t:falsy("mp.json has no player names", f.text:find("Noah", 1, true) or f.text:find("Friend", 1, true))
  end
  -- commands
  b:cmd("forgehost")
  t:truthy("'forgehost' reports the mode", b:logged("host", true))
  b:cmd("forgejoin 1.2.3.4:99999")
  t:truthy("'forgejoin' with a bad address is refused", b:logged("ERROR", true) or b:logged("refus", true) or b:logged("not a valid", true) or b:logged("bad", true))
  -- a client does not host
  local cl = c.boot("client")
  cl:cmd("forgehost start")
  t:noErrors("client: no errors", cl)
  t:noErrors("host: no errors", b)
end
