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
    hostOnly: ['ForgeNet.hostOnly(what)', 'Logs "<what> only works when you are the host" and returns false on a client, true otherwise.'],
    controllers: ['ForgeNet.controllers()', 'Every player controller (a table of objects), scanned for at most once every three seconds; a controller that left is dropped at once.'],
    first: ['ForgeNet.first("Class", [ttl])', 'The first live object of a class, remembered for ttl seconds (default 8) so per-frame code does not pay for forge.all. A new level and a dead handle look again at once.'],
    forget: ['ForgeNet.forget()', 'Forget every remembered object (call it after you change level by hand).'],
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
    page: ['ForgeMenu.page("Title", build [, meta])', 'Add a page to the Insert menu. build() returns the rows { {label = fn, enter = fn, left = fn, right = fn, hint = fn}, ... } and is called again whenever the page is drawn; meta is { group = "Gameplay", info = "short text" } for the More page. Mods that load before forgemenu.lua queue the call in ForgeMenuLater (see the menu page recipe).'],
    isOpen: ['ForgeMenu.isOpen()', 'True while the menu is open.'],
    flash: ['ForgeMenu.flash("text")', 'Show a message in the menu corner for five seconds (also while the menu is closed).'],
    theme: ['ForgeMenu.theme()', 'The colours of the chosen menu theme (lists of {r, g, b}) so your own overlay can match the menu.'],
    themeByName: ['ForgeMenu.themeByName("gold" | "ocean" | "crimson")', 'The colours of a named theme, or nil for an unknown name.'],
    setOpen: ['ForgeMenu.setOpen(bool)', 'Open or close the menu (it starts on the main page).'],
    goto_: ['ForgeMenu.goto_("page")', 'Go to a page by its internal name ("main" is the main page). The trailing underscore is part of the name (goto is a Lua keyword).'],
    state: ['ForgeMenu.state()', '{ alpha, calls, msRows, msAll, open, page, cursor, scroll, mouseX, mouseY, hover, layout } for tests and overlays.'],
  } },
  ForgeKeys: { file: 'forgekeys.lua', names: {
    register: ['ForgeKeys.register("id", { label, default, action, desc, group })', 'Add a rebindable hotkey to the Key bindings page. id uses letters, digits and _. action() runs on the key press; it may return text to flash, and false means "I did not use the key" so the key reaches the game. default is a key name such as "F8" or "None". Mods that sort before forgekeys.lua must register from forge.timer(0.1, ...).'],
    get: ['ForgeKeys.get("id")', 'The key name bound to the binding ("None" when unbound or unknown).'],
    matches: ['ForgeKeys.matches("id", key)', 'True when key is the bound key of that binding (never for "None").'],
    isBinding: ['ForgeKeys.isBinding("id")', 'True when a binding with that id was registered.'],
    ids: ['ForgeKeys.ids()', 'The registered binding ids in registration order.'],
    set: ['ForgeKeys.set("id", "Key")', 'Bind a key by code (ignored when the key name is not valid).'],
    reset: ['ForgeKeys.reset("id")', 'Back to the default key.'],
    conflicts: ['ForgeKeys.conflicts("Key", ["exceptId"])', 'A list of texts: what else uses this key (the game\'s own commands, other bindings).'],
    capturing: ['ForgeKeys.capturing()', 'The id whose new key is being captured now, or nil.'],
    beginCapture: ['ForgeKeys.beginCapture("id")', 'Start capturing the next key press for a binding (what Enter on the row does).'],
    cancelCapture: ['ForgeKeys.cancelCapture()', 'Stop capturing.'],
    isHeld: ['ForgeKeys.isHeld("Key")', 'True while a press of that key was taken by a hotkey (so the menu must not act on it too).'],
    insertFallback: ['ForgeKeys.insertFallback()', 'True while "Insert always opens the menu" is on.'],
    row: ['ForgeKeys.row("id", sayfn)', 'A menu row table for a binding (what the Key bindings page uses).'],
  } },
  ForgeJoin: { file: 'forgejoin.lua', names: {
    parse: ['ForgeJoin.parse("ip:port")', 'host, port (a number) from "ip", "ip:port", "[v6]:port" or "name:port"; nil and a reason when it is not an address. The port defaults to the port setting (7777).'],
    validate: ['ForgeJoin.validate(host, [port])', 'The checked host and port as host, port, or nil and a reason (IPv4, [IPv6], host name; port 1 to 65535).'],
    join: ['ForgeJoin.join(host, port, [force])', 'Leave for another game (PlayerController.ClientTravel). Returns text; text that starts with "ERROR:" is a refusal. Refuses while you host other players unless force is true.'],
    host: ['ForgeJoin.host(["Map"], [force])', 'Host without the menu: ClientTravel("<Map>?listen"), default LobbyLevel_Normal. Returns text ("ERROR: ..." on refusal; the net driver must be ip).'],
    leave: ['ForgeJoin.leave([force])', 'Go back to the main menu and keep asking until the menu level is up. Returns text.'],
    leaving: ['ForgeJoin.leaving()', 'True while a leave is in progress.'],
    status: ['ForgeJoin.status()', '{ mode = "none" | "host" | "client", netMode, map, difficulty, players = { count, max }, port, modset, netDriver, netDrivers, modsetError, writing, writeError, last }.'],
    snapshot: ['ForgeJoin.snapshot()', 'The table written to bridge\\mp.json (no names).'],
    report: ['ForgeJoin.report()', 'Log the status lines and return them as one text.'],
    writeNow: ['ForgeJoin.writeNow()', 'Write bridge\\mp.json now (needs Bridge=1). Returns true, or false and the reason.'],
    modset: ['ForgeJoin.modset([force])', 'The mod set the tool wrote to bridge\\modset.json { hash, mods = { {name, version, hash} }, build, gameBuild, generated }, or nil and the reason.'],
    json: ['ForgeJoin.json(value)', 'A small JSON writer (the sandbox has none): numbers, text, booleans, lists and tables with text keys.'],
    parseJson: ['ForgeJoin.parseJson("text")', 'A small JSON reader: the value, or nil and an error text.'],
  } },
  ForgeMult: { file: 'forgemult.lua', names: {
    set: ['ForgeMult.set("owner", "Prop", factor)', 'Your factor for a Main value such as GlobalEnemyHealthMultiplier (replaces your earlier factor for that value). The game value becomes original x every owner\'s factor. The factor must be a number above 0 and at most 1000, otherwise it raises an error.'],
    clear: ['ForgeMult.clear("owner", ["Prop"])', 'Remove one factor or all of the owner\'s factors; when the last one goes the original value comes back exactly.'],
    get: ['ForgeMult.get("owner", "Prop")', 'The owner\'s factor, or nil.'],
    effective: ['ForgeMult.effective("Prop")', 'What Main holds now (nil when no level is loaded).'],
    list: ['ForgeMult.list()', '{ {owner, prop, factor}, ... } sorted by property and owner.'],
    reset: ['ForgeMult.reset()', 'Forget every factor without writing (done by itself when a new level starts).'],
  } },
  ForgeCache: { file: 'forgemult.lua', names: {
    find: ['ForgeCache.find("Package.Path.Object")', 'forge.find with a memory: a remembered object is reused while its handle is alive. Use it where forge.find (a walk over the whole object table) would run per spawn or per drop.'],
    put: ['ForgeCache.put("path", obj)', 'Remember an object under a path yourself.'],
  } },
  Dashboard: { file: 'dashboard.lua', names: {
    arm: ['Dashboard.arm([seconds])', 'Publish the live numbers for the tool\'s Dashboard page for 2 to 60 seconds (default 15). Returns "armed N".'],
    armed: ['Dashboard.armed()', 'True while publishing.'],
    command: ['Dashboard.command("name", value)', 'Run one of the whitelisted dashboard controls (see Dashboard.names). Returns a result text, or "ERROR: ..." for an unknown name or a refused value.'],
    names: ['Dashboard.names()', 'The sorted names of the whitelisted controls.'],
  } },
  DamageMeter: { file: 'damagemeter.lua', names: {
    snapshot: ['DamageMeter.snapshot(["wave" | "level" | "session"], [split])', '{ scope, wave, combat, total, dps, players = { {name, pet, petKills, isPet, dmg, dps, kills, max, share, ...}, ... } } sorted by damage. split = true lists pets as their own rows.'],
    history: ['DamageMeter.history()', 'The finished waves\' summaries kept by the meter.'],
    reset: ['DamageMeter.reset(["wave" | "level" | "session" | "all"])', 'Clear one scope, or everything when omitted.'],
    toggle: ['DamageMeter.toggle()', 'Show or hide the meter; returns the new value of the show setting.'],
    nextScope: ['DamageMeter.nextScope()', 'Cycle wave, level, session; returns the new scope.'],
    perf: ['DamageMeter.perf()', 'The meter\'s own cost counters (a table).'],
  } },
  CombatHud: { file: 'combathud.lua', names: {
    waveMix: ['CombatHud.waveMix()', 'The wave preview: the enemy types of this wave and their weights, heaviest first.'],
    bosses: ['CombatHud.bosses()', 'The bosses the HUD is tracking.'],
    tracked: ['CombatHud.tracked()', 'The enemies that have a health bar right now.'],
    perf: ['CombatHud.perf()', 'The HUD\'s own cost counters (a table).'],
    toggle: ['CombatHud.toggle()', 'Show or hide the combat HUD; returns the new value of the show setting.'],
  } },
  HostPanel: { file: 'hostpanel.lua', names: {
    chat: ['HostPanel.chat("text")', 'Send a line to everybody (host only; returns true when it was sent).'],
    find: ['HostPanel.find(nameOrNumber)', 'A player of the roster by number or (part of) the name, or nil and a reason.'],
    kick: ['HostPanel.kick(who, [reason])', 'Kick a player (host only, never the local player). Returns true, or false and the reason.'],
    difficulty: ['HostPanel.difficulty()', 'The current difficulty 0 (Easy) to 5 (Ruthless), or nil.'],
    setDifficulty: ['HostPanel.setDifficulty(n)', 'Change the difficulty (host only). Returns true, or false and the reason.'],
    vote: ['HostPanel.vote("diff", value, [proposer])', 'Start a difficulty vote. Returns true, or false and the reason.'],
    voteState: ['HostPanel.voteState()', 'The running vote or nil.'],
    readyStart: ['HostPanel.readyStart()', 'Start a ready check (host only).'],
    readyState: ['HostPanel.readyState()', '{ ready, total, left } or nil when no check is running.'],
    scoreboard: ['HostPanel.scoreboard(["wave" | "level" | "session"])', 'The scoreboard lines for a scope.'],
    mvp: ['HostPanel.mvp(["wave" | "level" | "session"])', 'The most valuable player of a scope.'],
  } },
  Levels: { file: 'levels.lua', names: {
    define: ['Levels.define(tableOrJson, [source])', 'Check and remember a level script. Returns its name, or nil and a list of problems.'],
    load: ['Levels.load("name")', 'Run a script on the level that is up now. Returns true, or nil and the reason.'],
    stop: ['Levels.stop(["name"])', 'Destroy what the scripts spawned; returns how many things were removed.'],
    list: ['Levels.list()', 'The known scripts { {name, title, map, spawn, remove, source, matches, active}, ... }.'],
    status: ['Levels.status()', '{ level, spawned, active, scripts } for dashboards.'],
    reload: ['Levels.reload()', 'Read ForgeMods\\levels again (needs the loader\'s levels area); returns the number of scripts, or 0 and the reason.'],
  } },};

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
  ['forge.settings: options the player can change (see Settings)', [
    ['forge.settings.declare("mod", defs, [{label}])', 'Declare the options of a mod once, at the top of the file: defs is { key = { type = "bool" | "int" | "number" | "string" | "choice", default, min, max, step, options, label, desc, order } }, a setting may also be just its default value, or a list of { key = "x", ... } to fix the order. Raises an error for a bad mod or key name, an unknown type, a choice without options or a default that does not fit. Declaring again replaces the earlier declaration.'],
    ['forge.settings.get("mod", "key", [default])', 'The stored value coerced to the declared type, else default, else the declared default. Without a declaration it returns what was stored (or default). Cheap: call it inside hooks, do not copy it at load.'],
    ['forge.settings.set("mod", "key", value)', 'Store a value (declared settings are coerced and clamped; a choice must be one of its options) and return what was stored. nil removes it. Raises an error for a value that does not fit, NaN, infinity or a table. Runs the onchange handlers when the value changed.'],
    ['forge.settings.reset("mod", "key")', 'Remove the stored value (same as set with nil); returns the default.'],
    ['forge.settings.nudge("mod", "key", dir)', 'One step up (dir = 1) or down (dir = -1): toggles a bool, cycles a choice, moves a number by its step inside min and max. Raises an error when the setting is not declared.'],
    ['forge.settings.onchange("mod" | "*", fn)', 'Call fn(key, new, old, mod) when a setting changes through set, nudge or the menu ("*" listens to every mod). An error in a handler is logged and ignored.'],
    ['forge.settings.declared()', 'Every declared mod with its settings and values: { { mod, label, settings = { { key, type, default, min, max, step, label, options, value } } } }.'],
    ['forge.settings.definition("mod", "key")', 'One declaration table, or nil.'],
    ['forge.settings.format(def, [value])', 'The text the menu shows for a value (ON / off, numbers without trailing zeros).'],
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
