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
    netdriver: ['forge.netdriver(["ip"|"steam"])', 'Which network driver the engine uses for listen and connect. Returns "steam" (the game default: Steam\'s own sockets, which open no port without a real Steam client), "ip" (Engine.Engine.NetworkDevice = IpDrv.TcpNetDriver, UDP, port 7777) or nil if the engine flag was not found. With an argument it switches (the flag is found by its code pattern; nothing else is written). The forgejoin mod sets it from its netdriver setting.'],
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
    path: ['obj:path()', 'The full path, usable with forge.find. Two live objects can have the same path (every player controller and pawn in a multiplayer game): compare objects with ==, or use obj:id().'],
    id: ['obj:id()', 'The object\'s address as an integer: unique while the object lives (use it as a table key for players).'],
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
  PerfProbe: { file: 'perfprobe.lua', names: {
    sample: ['PerfProbe.sample()', 'Take a sample now (closes the measuring window) and return it.'],
    last: ['PerfProbe.last()', 'The newest sample: { uptime, window, frames, frameMs, fps, totalMs, mods = { {name, avgMs, maxMs, hooks, ticks, calls, drawCalls, errors}, ... } } sorted by cost.'],
    history: ['PerfProbe.history()', 'The kept samples as { time, totalMs, frameMs, fps }.'],
    totalMs: ['PerfProbe.totalMs()', 'Milliseconds per frame all mods cost in the newest sample.'],
    cost: ['PerfProbe.cost("modname")', 'The newest sample\'s row for one mod, or nil.'],
    file: ['PerfProbe.file()', '{ ok, why, writes }: whether bridge\\perf.json is being written.'],
  } },
  WaveScripts: { file: 'waves.lua', names: {
    list: ['WaveScripts.list()', 'Names of the scripts in ForgeMods\\waves.'],
    check: ['WaveScripts.check("name")', 'Read and check a script: returns the checked script or nil and a list of problems.'],
    load: ['WaveScripts.load("name")', 'Load a script (true) or fail with a list of problems (false, list).'],
    stop: ['WaveScripts.stop()', 'Unload the script and clear its multipliers; returns its name.'],
    current: ['WaveScripts.current()', 'The loaded script\'s name and its checked table.'],
    status: ['WaveScripts.status()', '{ name, title, waves, waiting, enabled, wave, info } for dashboards.'],
  } },
  Replay: { file: 'replay.lua', names: {
    event: ['Replay.event("mod" | "error", modname, text)', 'Add an event to the replay being recorded (other mods can put their own events on the timeline).'],
    save: ['Replay.save()', 'Write the replay file now.'],
    current: ['Replay.current()', 'The recording in progress (id, started, map, events...) or nil.'],
    list: ['Replay.list()', 'The files in ForgeMods\\replays: { {name, size, time}, ... } newest first.'],
  } },
  CrashGuard: { file: 'crashguard.lua', names: {
    status: ['CrashGuard.status()', '{ enabled, lastGood, note, disabled = { {mod, time, reason, crash} }, history = {...} } from the loader.'],
    disabled: ['CrashGuard.disabled()', 'Names of the mods the guard switched off.'],
    restore: ['CrashGuard.restore("mod" | "all")', 'Allow switched-off mods again (and reload the mods unless the setting says not to); returns how many were released.'],
  } },
  SelfTest: { file: 'selftest.lua', names: {
    run: ['SelfTest.run()', 'Run the self-test (the results are logged when it is done); false if it is already running.'],
    results: ['SelfTest.results()', 'The last run: { time, summary, counts, results = { {kind, name, detail}, ... } }.'],
  } },
  ItemSorter: { file: 'itemsorter.lua', names: {
    sort: ['ItemSorter.sort([preset])', 'Sort the item box (locked items keep their place); runs in steps, returns false if it could not start.'],
    undo: ['ItemSorter.undo()', 'Put the order from before the last sort back.'],
    view: ['ItemSorter.view([preset], callback)', 'Read the box and call back with the records in the order the preset would give (nothing changes).'],
    fav: ['ItemSorter.fav(id, bool)', 'Mark or unmark a favourite by item identity ("EquipmentID1:EquipmentID2").'],
    isFav: ['ItemSorter.isFav(item)', 'True when the item is a favourite.'],
    tagOf: ['ItemSorter.tagOf(item)', 'The item\'s tag text or nil.'],
    busy: ['ItemSorter.busy()', 'True while a sort or scan is running.'],
  } },
  ShoppingList: { file: 'shoppinglist.lua', names: {
    rank: ['ShoppingList.rank([difficulty 0-5])', 'The ranked missions { {m = mission, q, per, waves, obs}, ... } once the game data was read (shop reload / any shop command), else nil.'],
    wants: ['ShoppingList.wants()', 'The wants list { {pat, kind, tier, count, have, done}, ... } (edit then use the shop command to save).'],
    add: ['ShoppingList.add(word, ...)', 'Add a want, same words as shop add.'],
    go: ['ShoppingList.go([rank], [difficulty])', 'Start the ranked mission through the map command.'],
  } },
  Blueprint: { file: 'blueprint.lua', names: {
    save: ['Blueprint.save(name, [note])', 'Save your defenses relative to where you stand.'],
    place: ['Blueprint.place(name, [here|saved], [rotation], [mirror])', 'Build a blueprint through layout.lua (host only).'],
    names: ['Blueprint.names()', 'Sorted blueprint names.'],
    estimate: ['Blueprint.estimate(name)', '{ total, units, mana, unitsFree, affordable, short, missing, byType } or nil, reason.'],
    get: ['Blueprint.get(name)', 'The stored blueprint table.'],
  } },
  EffOverlay: { file: 'effoverlay.lua', names: {
    rows: ['EffOverlay.rows()', 'The current rows { {name, n, mana, dmg, eff}, ... }, the totals { mana, dmg } and the suggestion lines.'],
  } },
  Minimap: { file: 'minimap.lua', names: {
    marks: ['Minimap.marks()', 'The markers drawn: { {kind, dx, dy}, ... } relative to you (game units).'],
  } },
  HeroSwap: { file: 'heroswap.lua', names: {
    choose: ['HeroSwap.choose(nameOrNumber, [quiet])', 'Choose the hero for the next level.'],
    chosen: ['HeroSwap.chosen()', 'The chosen hero object, or nil (the game default). maps.lua calls this.'],
    now: ['HeroSwap.now([nameOrNumber])', 'Choose and restart the current mission with that hero (confirm by repeating).'],
    list: ['HeroSwap.list()', 'The loaded heroes { {i, obj, name, level, class}, ... }.'],
    name: ['HeroSwap.name()', 'The chosen hero\'s name or nil.'],
  } },
  ResumeRun: { file: 'resume.lua', names: {
    resume: ['ResumeRun.resume([n])', 'Start the n-th remembered mission (default the last).'],
    history: ['ResumeRun.history()', 'The remembered missions, newest first.'],
    current: ['ResumeRun.current()', 'What the running level is { tag, diff, survival, pure, mix, mayhem, hardcore, hero, name } or nil.'],
  } },
  Progress: { file: 'forgeprogress.lua', names: {
    on: ['Progress.on(event, fn, owner)', 'Subscribe to run events (level, runstart, wavestart, wave, kill, death, drop, tower, victory, gameover, runend); one handler per event and owner. A mod that loads before forgeprogress.lua queues the call in ProgressLater.'],
    emit: ['Progress.emit(event, ...)', 'Call every handler of an event (each under pcall).'],
    run: ['Progress.run()', 'The current run { t0, started, tag, diff, final, wave, waves, kills, bosses, deaths, towers, drops, victory, gameover, ended } or nil.'],
    endRun: ['Progress.endRun(reason)', 'End the current run now (emits runend).'],
    isHost: ['Progress.isHost()', 'True for a single player or the host.'],
    tierOf: ['Progress.tierOf(grade)', 'Rarity name (junk to legendary) of a quality grade 0 to 12.'],
    tierIndex: ['Progress.tierIndex(name)', 'Position of a rarity name, 1 (junk) to 6 (legendary).'],
  } },
  Perks: { file: 'perks.lua', names: {
    bonus: ['Perks.bonus(kind)', 'The combined bonus now: a multiplier for dmg tdmg hp thp mana luck speed learner, a damage-taken factor for armor, % of max health per second for regen (perks plus temporary boons, capped).'],
    points: ['Perks.points()', 'Unspent perk points.'],
    award: ['Perks.award(n, [why], [quiet])', 'Give perk points (fractions are kept and added up).'],
    level: ['Perks.level(id)', 'Level of a perk.'],
    buy: ['Perks.buy(id)', 'Buy the next level; returns true or false and the reason.'],
    respec: ['Perks.respec([confirm])', 'Refund every perk (a share is lost, setting); asks twice unless confirm is true.'],
    temp: ['Perks.temp(owner, kind, value)', 'A temporary bonus owned by a mod (roguelike boons); removed with clearTemp, composed with the perks and capped.'],
    clearTemp: ['Perks.clearTemp(owner)', 'Remove a mod\'s temporary bonuses.'],
    list: ['Perks.list()', 'The perk tree (id, name, tier, kind, max, per, req).'],
    state: ['Perks.state()', 'The saved state { points, spent, earned, runs, levels }.'],
    restore: ['Perks.restore()', 'Put every value the perks changed back (used when switched off).'],
    summary: ['Perks.summary()', 'One line of text: points, earned, spent, runs (with the title in front).'],
  } },
  Ach: { file: 'achievements.lua', names: {
    bump: ['Ach.bump(stat, [n])', 'Add to a counter and unlock what it reaches.'],
    max: ['Ach.max(stat, v)', 'Raise a counter to v if it is higher.'],
    min: ['Ach.min(stat, v)', 'Lower a best-time counter (fastest_win) to v if it is lower.'],
    stat: ['Ach.stat(stat)', 'A counter\'s value.'],
    title: ['Ach.title()', 'The title you wear ("" for none).'],
    unlocked: ['Ach.unlocked(id)', 'True if the achievement is unlocked.'],
    list: ['Ach.list()', 'The achievement definitions.'],
    onUnlock: ['Ach.onUnlock(fn)', 'Call fn(definition) whenever one unlocks.'],
    grantTitle: ['Ach.grantTitle(title, [source])', 'Give a title that is not tied to an achievement (challenge rewards).'],
  } },
  Rogue: { file: 'roguelike.lua', names: {
    status: ['Rogue.status()', 'One line describing the run.'],
    active: ['Rogue.active()', 'True while a run is in progress.'],
    run: ['Rogue.run()', 'The run table (seed, cols, step, phase, gold, lives, boons...) or nil.'],
  } },
  Challenges: { file: 'challenges.lua', names: {
    today: ['Challenges.today()', 'Today\'s daily challenge { kind, key, obj, target, muts, reward }.'],
    week: ['Challenges.week()', 'This week\'s challenge.'],
    progress: ['Challenges.progress(kind)', 'progress, target, done for "daily" or "weekly".'],
  } },
  Pity: { file: 'challenges.lua', names: {
    misses: ['Pity.misses()', 'Drops below the chosen rarity since the last good one.'],
    bonus: ['Pity.bonus()', 'The item quality bonus the pity timer gives now (a fraction).'],
    refresh: ['Pity.refresh()', 'Apply the pity factor through ForgeMult again.'],
  } },
  ForgeDefs: { file: 'commondefs.lua', names: {
    parse: ['ForgeDefs.parse(text)', 'Read a data file (a Lua table literal, optionally after `return`) without running it. Returns the table, or nil and "line N: why". Variables, calls, operators and functions are refused.'],
    serialize: ['ForgeDefs.serialize(table)', 'Text for a data file ("return { ... }", keys sorted; numbers, text, booleans and nested tables only).'],
    read: ['ForgeDefs.read(area, name)', 'Read and parse ForgeMods\\<area>\\<name>.lua (area "bosses" or "heroes"): the table, or nil and the reason.'],
    write: ['ForgeDefs.write(area, name, table)', 'Serialize and write a data file through forge.fs. Returns true, or nil and the reason.'],
    list: ['ForgeDefs.list(area)', 'The file names (no .lua) in "bosses" or "heroes", alphabetical.'],
    remove: ['ForgeDefs.remove(area, name)', 'Delete one data file. Returns true or false.'],
  } },
  CustomEnemies: { file: 'customenemies.lua', names: {
    spawn: ['CustomEnemies.spawn(name, [count], [position])', 'Spawn custom enemies or a custom boss in front of the hero (host only). Returns how many were made, or 0 and the reason.'],
    apply: ['CustomEnemies.apply(enemy, name)', 'Turn an enemy object into the named custom enemy or boss (health, damage, speed, size, look, phases). Returns true, or false and the reason. waves.lua and bossevents.lua use it.'],
    def: ['CustomEnemies.def(name)', 'The definition { id, name, base, health, damage, speed, scale, golden, tint, resist, title, bar, phases, boss, source } for "brute" or "custom:brute"; nil if unknown.'],
    list: ['CustomEnemies.list()', 'Every definition (built-in variants and files), in order.'],
    reload: ['CustomEnemies.reload()', 'Read the built-in settings and ForgeMods\\bosses again; returns the number of definitions.'],
    template: ['CustomEnemies.template(name)', 'The stock archetype a custom enemy is built on (what the wave spawner creates), or nil.'],
    baseClass: ['CustomEnemies.baseClass(name)', 'The stock enemy name it is built on ("Orc"), or nil.'],
    bosses: ['CustomEnemies.bosses()', 'The live custom bosses as { name, frac, phase, shield, dmg, adds }.'],
    onEvent: ['CustomEnemies.onEvent(fn)', 'Call fn(event, record) for "spawn", "phase" and "died".'],
    errors: ['CustomEnemies.errors()', 'File name -> why a file in ForgeMods\\bosses could not be used.'],
    forcePhase: ['CustomEnemies.forcePhase(n)', 'Run phase n of every live boss now (a debugging aid).'],
  } },
  CustomHeroes: { file: 'customheroes.lua', names: {
    use: ['CustomHeroes.use(name)', 'Put a hero variant profile on the local hero. Returns true, or false and the reason.'],
    off: ['CustomHeroes.off()', 'Take the profile off; every changed number is put back.'],
    current: ['CustomHeroes.current()', 'The profile in effect (table) or nil.'],
    list: ['CustomHeroes.list()', 'Every profile (built-in and from ForgeMods\\heroes).'],
    def: ['CustomHeroes.def(name)', 'One profile table or nil.'],
    reload: ['CustomHeroes.reload()', 'Read the settings and ForgeMods\\heroes again; returns the count.'],
    status: ['CustomHeroes.status()', '{ enabled, profile, pawn, taken, cooldowns, perks } for dashboards.'],
  } },
  PvPScore: { file: 'pvpscore.lua', names: {
    table: ['PvPScore.table([mode])', 'Ranked list of players { name, damage, kills, best, builds, deaths, score, value, share, rank } and { mode, meter, solo }. Modes: damage, kills, builder, mvp.'],
    solo: ['PvPScore.solo()', 'The solo result { score, pct, grade, damage, kills, builds, deaths, pdamage, pkills, pbuilds } for the only player, or nil.'],
    finish: ['PvPScore.finish(reason)', 'End the run now: log the table, make the stat cards and record the solo best. Returns the cards table, or nil if the run was already finished.'],
    cards: ['PvPScore.cards()', 'The stat cards being shown ({ list, solo, reason, mode, best, newBest }) or nil.'],
    best: ['PvPScore.best()', 'The saved best solo result per mission ("TAG|difficulty" -> { score, damage, kills, builds, grade }).'],
    mode: ['PvPScore.mode()', 'The ranking mode in use.'],
    reset: ['PvPScore.reset()', 'Forget this run\'s defenses and deaths.'],
  } },
  Spectate: { file: 'spectate.lua', names: {
    next: ['Spectate.next()', 'Move the camera to the next player (only while your hero is down). Returns true, or false and the reason.'],
    prev: ['Spectate.prev()', 'Move the camera to the previous player.'],
    free: ['Spectate.free([on])', 'Free camera on or off (toggle when omitted).'],
    follow: ['Spectate.follow(name)', 'Follow the living teammate whose name contains the text.'],
    best: ['Spectate.best()', 'Follow the living teammate with the most damage (or the first one).'],
    active: ['Spectate.active()', 'True while a downed hero is watching someone or the free camera.'],
    target: ['Spectate.target()', 'Who is being watched (a name, "free camera") or nil.'],
    state: ['Spectate.state()', 'The internal state { dead, mode, name, free, ... }.'],
  } },
  Friends: { file: 'friends.lua', names: {
    list: ['Friends.list([sortBy])', 'The remembered players { name, first, last, games, fav, note, hero }, sorted by recent, favourites, games or name.'],
    get: ['Friends.get(name)', 'One remembered player or nil.'],
    known: ['Friends.known(name)', 'True if the name is remembered.'],
    fav: ['Friends.fav(name|#, on)', 'Mark or unmark a favourite. Returns true or false and the reason.'],
    note: ['Friends.note(name|#, text)', 'Set a short note.'],
    forget: ['Friends.forget(name|#)', 'Remove a player from the list.'],
    add: ['Friends.add(name)', 'Add a name by hand.'],
    scan: ['Friends.scan()', 'Look at the players in the game now; returns their names.'],
    seen: ['Friends.seen()', 'Names of the remembered players who are in the game right now.'],
  } },
  Maps: { file: 'maps.lua', names: {
    run: ['Maps.run("TAG [difficulty] [modes]")', 'Do what the map command does; returns its answer text (nil on failure).'],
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
  'Forge.BootCheckSeconds': 'Seconds the game must run before the start counts as good (the boot guard and the crash guard use this window; 5 to 120).',
};

// Loader functions that live in sub-tables of forge (registered by OpenInfra in proxy.cpp, so they are described here by hand).
const NAMESPACES = [
  ['forge.fs: the only files a mod may touch', [
    ['forge.fs.write(area, name, text)', 'Write ForgeMods\\<area>\\<name>.json atomically. Areas: "replays" (name 1 to 64 characters of A-Z a-z 0-9 _ -, up to 8 MB), "bosses" and "heroes" (data files <name>.lua, lower case names up to 40 characters, up to 256 KB; the mods parse them as data, they are never run) and "bridge" (write only the names perf, selftest and mp, up to 512 KB, only while Bridge=1). Returns true, or nil and the reason.'],
    ['forge.fs.read(area, name)', 'The text of a file in "waves" (lower case names, up to 40 characters, 2 MB), "replays", "bosses" or "heroes"; nil if it does not exist. "bridge" can only read the name modset (the file the tool writes for the multiplayer helper), only while Bridge=1.'],
    ['forge.fs.list(area)', 'The .json files of "waves" or "replays", or the .lua files of "bosses" or "heroes", as { {name, size, time}, ... }, newest first.'],
    ['forge.fs.remove(area, name)', 'Delete one recorded replay ("replays") or one data file ("bosses", "heroes"). Nothing else can be deleted.'],
  ]],
  ['forge.perf, forge.mods: what the mods cost and what the loader did with them', [
    ['forge.perf.snapshot([reset])', 'Per-mod cost since the last reset: { uptime, window, frames, frameMs, fps, totalMs, mods = { {name, avgMs, maxMs, hooks, ticks, calls, drawCalls, errors} } }. avgMs is milliseconds per frame, maxMs the worst frame; the time of a nested hook of another mod is charged to that mod. reset = true starts a new window.'],
    ['forge.perf.errors([sinceSeq])', 'Errors raised by mod code (the last 40) as { {seq, mod, msg, t} }.'],
    ['forge.mods()', 'What the last load did with every mod file: { {name, state = "loaded" | "failed" | "off" | "guard", error, hooks, ticks, commands, loadMs} }.'],
  ]],
  ['forge.guard: the crash guard (see crashguard.lua)', [
    ['forge.guard.status()', '{ enabled, lastGood, note, disabled = { {mod, time, reason, crash} }, history = { {time, mod, action, reason} } }.'],
    ['forge.guard.restore("mod" | "all")', 'Release mods the guard switched off (they load at the next reload or start); returns how many.'],
    ['forge.guard.disable("mod")', 'Switch a mod off through the guard list until it is restored (never the guard itself).'],
  ]],
];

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
  L.push('## Files, cost and crash guard (loader)', '', 'Sub-tables of `forge` that the loader provides; the infrastructure mods `perfprobe.lua`, `replay.lua`, `waves.lua`, `crashguard.lua` and `selftest.lua` are built on them.', '');
  for (const [title, rows] of NAMESPACES) {
    L.push('### ' + title, '', '| Call | What it does |', '|---|---|');
    for (const r of rows) L.push(`| \`${r[0]}\` | ${r[1]} |`);
    L.push('');
  }
  L.push('## Helpers from the bundled mods', '', 'These globals exist only while the named mod file is installed and not switched off.', '');
  for (const [h, info] of Object.entries(HELPERS)) {
    L.push(`### ${h} (\`${info.file}\`)`, '', '| Call | What it does |', '|---|---|');
    for (const d of Object.values(info.names)) L.push(`| \`${d[0]}\` | ${d[1]} |`);
    L.push('');
  }
  L.push('## Safe Lua libraries', '', 'Mods get `string`, `table`, `math`, `utf8`, `coroutine`, the basic functions, and `os.time`, `os.clock`, `os.date`. There are no files of your own (only the narrow `forge.fs` areas above and `forge.store`), no programs, no `load`, `dofile` or `require`.', '');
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
