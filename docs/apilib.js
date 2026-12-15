'use strict';
// Extracts the Lua API (every forge.* function and every object/call/struct/list method) from loader/proxy.cpp,
// and turns it into the generated API reference page. The registration tables in the C++ are the source of truth:
// a name that is registered there but not described in DESCRIPTIONS is still listed (and flagged by the tests).
const fs = require('fs');
const path = require('path');

const PROXY = path.join(__dirname, '..', 'loader', 'proxy.cpp');

// luaL_Reg tables in OpenApi -> group
const TABLES = { forge: 'forge', om: 'object', cm: 'call', sm: 'struct', am: 'list' };

const DESCRIPTIONS = {
  forge: {
    log: ['forge.log(...)', 'Write the values to forge.log (also what print does). Values are converted with tostring.'],
    hook: ['forge.hook("Class.Function", fn)', 'Run fn(call) before the game runs that script function. Use "Function" alone for every class that has it. Register at the top of the file.'],
    after: ['forge.after("Class.Function", fn)', 'Run fn(call) after the game function finished. Same naming as forge.hook.'],
    command: ['forge.command("name", fn)', 'Add a console command (F1). fn receives the rest of the line as one string.'],
    tick: ['forge.tick(fn)', 'Run fn(dt) every frame, dt in seconds. Keep it cheap: each call has a 0.1 s budget.'],
    all: ['forge.all("Class")', 'Table of all live objects of a class (and subclasses). Templates and archetypes are not listed; use forge.find.'],
    find: ['forge.find("Package.Path.Object")', 'Find one object by its full path. Returns nil if it does not exist.'],
    call: ['forge.call(obj, "Function", args...)', 'Call a game function on an object and return its result. Arguments go in the order of the function. A struct result is a Lua table copy.'],
    callx: ['forge.callx(obj, "Function", args...)', 'Like forge.call but returns the result (nil if none) followed by every out parameter. Needs Structs=1.'],
    crashtest: ['forge.crashtest()', 'Crashes the game on purpose to test the crash report. Needs CrashTest=1 under [Forge]; never use it in a shared mod.'],
    timer: ['forge.timer(seconds, fn)', 'Run fn once after the given seconds. Returns an id for forge.cancel. At most 500 timers exist at once.'],
    every: ['forge.every(seconds, fn)', 'Run fn repeatedly every given seconds (minimum 0.01). Returns an id for forge.cancel.'],
    cancel: ['forge.cancel(id)', 'Stop a timer made by forge.timer or forge.every.'],
    time: ['forge.time()', 'Seconds on a steady clock. Use it for durations, not the date.'],
    store: ['forge.store("key", value)', 'Keep a number, text, boolean or table of them between games (up to 256 KB), in ForgeMods\\data.'],
    recall: ['forge.recall("key", default)', 'Read what forge.store kept; returns default (or nil) if nothing was stored.'],
    describe: ['forge.describe(objOrClassName)', 'A table of text lines (up to 4000) describing the properties ("prop Class.Name: Type") and functions ("fn Class.Name(...)") of a class and its parents. For finding names while reverse engineering: loop over it and forge.log each line.'],
    cursor: ['forge.cursor()', 'The mouse pointer relative to the game window: a table {x, y, w, h, focused, visible}, or nil if the window is not found.'],
  },
  object: {
    get: ['obj:get("Name")', 'Read a property. Numbers, booleans, text, names, object references, vectors {x,y,z}, rotators {pitch,yaw,roll}, colours {r,g,b,a}. "Name[2]" reads an array slot.'],
    set: ['obj:set("Name", value)', 'Write a property of the same kinds. A struct property takes a table of members (Structs=1).'],
    list: ['obj:list("Array")', 'The items of a list property as a Lua table.'],
    array: ['obj:array("List")', 'A live list handle (Structs=1): count, items, add, insert, remove, clear, resize.'],
    struct: ['obj:struct("Prop")', 'A live struct handle for a struct property (Structs=1), also for Vector, Rotator and LinearColor.'],
    isA: ['obj:isA("Class")', 'True if the object is of that class or a subclass.'],
    name: ['obj:name()', 'The object\'s short name.'],
    class: ['obj:class()', 'The name of the object\'s class.'],
    path: ['obj:path()', 'The full path, usable with forge.find.'],
  },
  call: {
    get: ['call:get("Arg")', 'Read an argument of the hooked function by name. A struct comes as a table copy.'],
    set: ['call:set("Arg", value)', 'Change an argument. In a before-hook (forge.hook) the game then uses the new value.'],
    list: ['call:list("Arg")', 'A copy of a list argument as a Lua table.'],
    block: ['call:block([result])', 'Stop the original function from running. A boolean or number result is returned to the caller.'],
    self: ['call:self()', 'The object the function runs on.'],
    name: ['call:name()', '"Class.Function" of the hooked function.'],
  },
  struct: {
    get: ['s:get("Member")', 'Read a member (also s.Member). Structs and lists inside give handles.'],
    set: ['s:set("Member", value)', 'Write a member (also s.Member = value). A table or another handle of the same struct type is copied in.'],
    list: ['s:list()', 'Member names in memory order (same as s:members()).'],
    members: ['s:members()', 'Member names in memory order.'],
    array: ['s:array("Member")', 'A list handle for a list member.'],
    struct: ['s:struct("Member")', 'A struct handle even for Vector, Rotator and LinearColor members.'],
  },
  list: {
    len: ['list:len()', 'Item count (also #list).'],
    get: ['list:get(i)', 'Item i, 1-based. Raises an error outside the list; list[i] returns nil instead.'],
    set: ['list:set(i, value)', 'Replace item i (also list[i] = value).'],
    add: ['list:add([value])', 'Append an item and return its index. For struct lists the value is optional (a zeroed item).'],
    insert: ['list:insert(i, value)', 'Insert before item i.'],
    remove: ['list:remove(i [, count])', 'Delete items.'],
    clear: ['list:clear()', 'Remove every item.'],
    resize: ['list:resize(n)', 'Grow (zeroed items) or cut to n items.'],
    list: ['list:list()', 'A Lua table of the items.'],
  },
};

// Helpers defined by the bundled mods (not by the loader): they exist only when that mod file is installed.
const HELPERS = {
  ForgeNet: { file: 'forgenet.lua', names: {
    mode: ['ForgeNet.mode()', '0 single player, 1 dedicated server, 2 hosting, 3 client.'],
    modeName: ['ForgeNet.modeName()', 'Text for the mode.'],
    isHost: ['ForgeNet.isHost()', 'True when single player, dedicated or hosting.'],
    isClient: ['ForgeNet.isClient()', 'True when joined to someone else\'s game.'],
    localPC: ['ForgeNet.localPC()', 'The local player controller.'],
    players: ['ForgeNet.players()', 'List of { pc, name, pawn }.'],
    isLocalPawn: ['ForgeNet.isLocalPawn(pawn)', 'True if the pawn is your own hero.'],
    hostOnly: ['ForgeNet.hostOnly(what)', 'Logs and returns false on a client, true otherwise.'],
  } },
  ForgeMenu: { file: 'forgemenu.lua', names: {
    page: ['ForgeMenu.page("Title", function() return { {label=fn, enter=fn} } end)', 'Add a page to the Insert menu.'],
    isOpen: ['ForgeMenu.isOpen()', 'True while the menu is open.'],
    flash: ['ForgeMenu.flash("text")', 'Show a message for five seconds.'],
  } },
};

function precedingComment(src, idx) {
  const lines = src.slice(0, idx).split('\n'); lines.pop();
  const out = [];
  while (lines.length && /^\s*\/\//.test(lines[lines.length - 1])) out.unshift(lines.pop().replace(/^\s*\/\/+\s?/, '').trim());
  return out.join(' ');
}

// -> { forge:[{name,fn,comment}], object:[], call:[], struct:[], list:[], settings:[{section,key,def}] }
function extract(src) {
  const out = { forge: [], object: [], call: [], struct: [], list: [], settings: [] };
  const re = /luaL_Reg\s+(\w+)\[\]\s*=\s*\{([\s\S]*?)\{nullptr,\s*nullptr\}/g;
  let m;
  while ((m = re.exec(src))) {
    const group = TABLES[m[1]]; if (!group) continue;
    const pair = /\{"(\w+)",\s*(\w+)\}/g; let p;
    while ((p = pair.exec(m[2]))) {
      const at = src.search(new RegExp('^static\\s+\\w+\\s+' + p[2] + '\\(', 'm'));
      out[group].push({ name: p[1], fn: p[2], comment: at >= 0 ? precedingComment(src, at) : '' });
    }
  }
  const seen = new Set(); const st = /Setting\(L"(\w+)",\s*L"(\w+)",\s*(-?\d+)\)/g;
  while ((m = st.exec(src))) { const k = m[1] + '.' + m[2]; if (!seen.has(k)) { seen.add(k); out.settings.push({ section: m[1], key: m[2], def: +m[3] }); } }
  return out;
}

function load(file) { return extract(fs.readFileSync(file || PROXY, 'utf8')); }

const SETTING_HELP = {
  'Forge.SkipLauncher': 'Press Play on the launcher automatically (1 = yes).',
  'Forge.SkipIntro': 'Hide the startup videos while the game starts (1 = yes).',
  'Forge.Bridge': 'Let test scripts in ForgeMods\\bridge run. Keep 0 normally.',
  'Forge.Structs': 'Struct and list access (obj:array, struct handles, forge.callx). Experimental.',
  'Forge.CrashTest': 'Allow forge.crashtest() so the crash report can be tested.',
};

// Markdown for the generated API page. `api` comes from extract(); `mods` (optional) is a list of installed helper files.
function markdown(api) {
  const L = [];
  L.push('# Lua API reference', '',
    '*Generated by `docs/build-docs.js` from the function tables in `loader/proxy.cpp`. Do not edit by hand; edit the descriptions in `docs/apilib.js`.*', '');
  const titles = { forge: 'The forge table', object: 'Game objects', call: 'Hook calls', struct: 'Struct handles (Structs=1)', list: 'List handles (Structs=1)' };
  const intro = {
    forge: 'Global functions. Register hooks, commands and per-frame code when the file loads.',
    object: 'Returned by `forge.all`, `forge.find`, `call:self()` and property reads that hold an object.',
    call: 'The `call` argument given to the function of `forge.hook` and `forge.after`.',
    struct: 'Live handles into game memory. Switch on with `Structs=1` under `[Forge]` in forge.ini.',
    list: 'Live handles for lists. Switch on with `Structs=1`.',
  };
  for (const g of ['forge', 'object', 'call', 'struct', 'list']) {
    L.push('## ' + titles[g], '', intro[g], '', '| Call | What it does |', '|---|---|');
    for (const e of api[g]) {
      const d = DESCRIPTIONS[g][e.name];
      L.push(d ? `| \`${d[0]}\` | ${d[1]} |` : `| \`${e.name}\` | *(not described yet)* ${e.comment} |`);
    }
    L.push('');
  }
  L.push('## Helpers from the bundled mods', '', 'These globals exist only while the named mod file is installed and not switched off.', '');
  for (const [h, info] of Object.entries(HELPERS)) {
    L.push(`### ${h} (\`${info.file}\`)`, '', '| Call | What it does |', '|---|---|');
    for (const d of Object.values(info.names)) L.push(`| \`${d[0]}\` | ${d[1]} |`);
    L.push('');
  }
  L.push('## Safe Lua libraries', '', 'Mods get `string`, `table`, `math`, `utf8`, `coroutine`, the basic functions, and `os.time`, `os.clock`, `os.date`. There are no files, no programs, no `load`, `dofile` or `require`.', '');
  if (api.settings.length) {
    L.push('## forge.ini settings the loader reads', '', '| Section | Key | Default | Meaning |', '|---|---|---|---|');
    for (const s of api.settings) {
      if (s.section === 'Mods') continue;
      L.push(`| \`[${s.section}]\` | \`${s.key}\` | ${s.def} | ${SETTING_HELP[s.section + '.' + s.key] || ''} |`);
    }
    L.push('', 'A mod is switched off with `<modname>=0` under `[Mods]`.', '');
  }
  return L.join('\n');
}

module.exports = { PROXY, extract, load, markdown, DESCRIPTIONS, HELPERS };
