'use strict';
// Dev tools extension: log viewer + crash reports, Lua console (test bridge), mod scaffold generator, bug-report bundler.
// Routes: /api/devtools/*   (page: web/devtools.html). Settings, snippets and history live in data/devtools.json.
//
// Safety summary
//  * every write route refuses while the game runs, except the Lua console (it needs the running game) and bug reports
//    (written to data/bug-reports, never to the game folder);
//  * file names are validated against fixed patterns before any path is built;
//  * the Lua console is OFF until switched on (in memory only, never persisted), needs an acknowledgement, and only
//    ever drops a script into ForgeMods\bridge for the loader's own sandboxed Lua state; nothing is run as a shell command;
//  * the editor only listens on 127.0.0.1 and the server rejects other Host/Origin values, so this is localhost only.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const safe = require('../safe');
const { zipWrite } = require('../modpack').internals;
const { iniGet } = require('../mods').internals;

const fail = (m, extra) => Object.assign(new Error(m), extra);
const NAME_RE = /^[A-Za-z0-9_-]{1,100}$/;
const CRASH_RE = /^crash-[A-Za-z0-9_-]{1,40}\.txt$/;
const REPORT_RE = /^bugreport-[A-Za-z0-9_-]{1,60}\.zip$/;
const ENEMIES = ['Orc', 'Goblin', 'Kobold', 'Ogre', 'DarkElf', 'DarkElfMage', 'DarkElfWarrior', 'Skeleton', 'Wyvern'];
const LUA_KEYWORDS = /^(and|break|do|else|elseif|end|false|for|function|goto|if|in|local|nil|not|or|repeat|return|then|true|until|while)$/;
const LEVELS = ['debug', 'info', 'warn', 'error'];

// ---------------------------------------------------------------- settings

const DEFAULTS = {
  log: { lines: 300, autoRefresh: true, refreshSec: 3, minLevel: 'info', collapse: true, wrap: false, follow: true },
  console: { autoOffMinutes: 30, timeoutSec: 8, historyMax: 50 },
  scaffold: { author: '', version: '1.0', docs: 'full' },
  bundle: { logLines: 500, crashCount: 3, includeSources: false, extraScrub: '', keep: 20 },
};
// type: int / bool / enum / text. Used for validation and by the page (served by /state) to draw the controls.
const SCHEMA = {
  log: {
    lines: { type: 'int', min: 50, max: 1000, label: 'Lines to show', help: 'How many of the newest matching log lines the viewer shows.' },
    autoRefresh: { type: 'bool', label: 'Auto-refresh', help: 'Reload the log on a timer while the Logs tab is open.' },
    refreshSec: { type: 'int', min: 1, max: 60, label: 'Refresh every (seconds)', help: 'Only used when auto-refresh is on.' },
    minLevel: { type: 'enum', options: LEVELS, label: 'Show at least', help: 'debug shows everything (including engine noise), error shows only problems.' },
    collapse: { type: 'bool', label: 'Collapse repeated lines', help: 'Identical consecutive lines become one line with a "x N" counter.' },
    wrap: { type: 'bool', label: 'Wrap long lines', help: 'Off keeps one log line per row and scrolls sideways.' },
    follow: { type: 'bool', label: 'Follow newest line', help: 'Scroll to the bottom after each refresh.' },
  },
  console: {
    autoOffMinutes: { type: 'int', min: 0, max: 240, label: 'Switch the console off after (minutes)', help: '0 keeps it on until you switch it off or restart the tool. The console is never on after a restart.' },
    timeoutSec: { type: 'int', min: 2, max: 30, label: 'Wait for a result (seconds)', help: 'The game only runs bridge scripts while its window is in the foreground; after this the request is cancelled.' },
    historyMax: { type: 'int', min: 10, max: 200, label: 'History size', help: 'How many past snippets are remembered.' },
  },
  scaffold: {
    author: { type: 'text', max: 60, label: 'Default author', help: 'Pre-filled in every generated mod header.' },
    version: { type: 'text', max: 20, pattern: /^\d+(\.\d+){0,2}$/, label: 'Default version', help: 'Like 1.0 or 1.2.3.' },
    docs: { type: 'enum', options: ['full', 'short'], label: 'Comments in generated mods', help: 'full explains every API call used; short keeps a one-line header.' },
  },
  bundle: {
    logLines: { type: 'int', min: 50, max: 5000, label: 'Log lines to include', help: 'The end of forge.log.' },
    crashCount: { type: 'int', min: 0, max: 10, label: 'Newest crash reports to tick', help: 'More can be ticked by hand in the preview.' },
    includeSources: { type: 'bool', label: 'Tick mod source files by default', help: 'Off by default: your mods may be private. They are scrubbed like everything else.' },
    extraScrub: { type: 'text', max: 200, label: 'Extra words to scrub', help: 'Comma separated, for example a nickname or a server name. User name, computer name and folders are always scrubbed.' },
    keep: { type: 'int', min: 1, max: 100, label: 'Keep this many reports', help: 'Older reports in data\\bug-reports are deleted when a new one is made.' },
  },
};

function checkValue(spec, v, where) {
  if (spec.type === 'bool') { if (typeof v !== 'boolean') throw fail(`${where}: must be on or off.`); return v; }
  if (spec.type === 'int') {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < spec.min || v > spec.max) throw fail(`${where}: use a whole number from ${spec.min} to ${spec.max}.`);
    return v;
  }
  if (spec.type === 'enum') { if (!spec.options.includes(v)) throw fail(`${where}: pick one of ${spec.options.join(', ')}.`); return v; }
  if (typeof v === 'string') v = v.trim();
  if (typeof v !== 'string' || v.length > spec.max || /[\u0000-\u001f]/.test(v)) throw fail(`${where}: text up to ${spec.max} characters, one line.`);
  if (spec.pattern && !spec.pattern.test(v)) throw fail(`${where}: not in the expected form.`);
  return v;
}

// ---------------------------------------------------------------- Lua text helpers

// Lua string literal (decimal escapes work in every Lua version; \ddd padded so a digit after it is not swallowed)
const q = s => '"' + String(s).replace(/[\\"]/g, m => '\\' + m).replace(/\n/g, '\\n')
  .replace(/[\u0000-\u001f\u007f]/g, c => '\\' + String(c.charCodeAt(0)).padStart(3, '0')) + '"';
const num = v => { const n = Number(v); if (!Number.isFinite(n)) throw fail('Not a number: ' + v); return String(n); };
const oneLine = s => String(s || '').replace(/[\r\n]+/g, ' ').trim();

// ---------------------------------------------------------------- scaffold templates

const COMMON = [
  { key: 'name', label: 'Mod file name', type: 'text', max: 100, pattern: '^[A-Za-z0-9_-]{1,100}$', help: 'Letters, digits, - and _ only. Becomes <name>.lua in the mods folder.' },
  { key: 'description', label: 'Description', type: 'text', max: 160, help: 'Shown in the Mods page (first comment line of the file).' },
  { key: 'author', label: 'Author', type: 'text', max: 60, help: 'Written into the header comment. Optional.' },
  { key: 'version', label: 'Version', type: 'text', max: 20, pattern: '^\\d+(\\.\\d+){0,2}$', help: 'Like 1.0 or 1.2.3.' },
];
const CMD_PATTERN = '^[a-z][a-z0-9_]{0,31}$';
const cmdField = (def, help) => ({ key: 'command', label: 'Console command', type: 'text', max: 32, pattern: CMD_PATTERN, default: def, help: help || 'Typed in the game console (F1). Lowercase letters, digits and _.' });

const TEMPLATES = [
  {
    id: 'command', title: 'Command mod', blurb: 'A console command (F1) that does one thing: log a message, set mana, spawn an enemy or give an item.',
    fields: [
      { ...cmdField('hello'), required: true },
      { key: 'action', label: 'What the command does', type: 'select', default: 'say', options: [['say', 'Write a message to the log'], ['mana', 'Set maximum mana and fill it'], ['spawn', 'Spawn an enemy in front of the hero'], ['give', 'Give an item from a template path']], help: 'The generated code is the tested pattern from the cheats mod.' },
      { key: 'message', label: 'Message', type: 'text', max: 120, default: 'Hello from my mod!', showIf: { key: 'action', values: ['say'] }, help: 'Text written to forge.log. Anything typed after the command is appended.' },
      { key: 'amount', label: 'Default mana', type: 'number', default: 5000, min: 1, max: 1000000, showIf: { key: 'action', values: ['mana'] }, help: 'Used when no number is typed after the command.' },
      { key: 'enemy', label: 'Default enemy', type: 'select', default: 'Orc', options: ENEMIES.map(e => [e, e]), showIf: { key: 'action', values: ['spawn'] }, help: 'Used when no name is typed after the command.' },
      { key: 'template', label: 'Template path', type: 'text', max: 200, pattern: '^[A-Za-z0-9_.]+$', default: 'DunDefEquipment_Familiars.Equipment_Familiar_Giraffe', showIf: { key: 'action', values: ['give'] }, help: 'Full object path of the item template (see the Items editor).' },
    ],
    defaults: { name: 'my_command', description: 'A console command' },
  },
  {
    id: 'hook', title: 'Hook mod', blurb: 'Runs code before or after a game script function: log calls, block a function, or change an argument.',
    fields: [
      { key: 'target', label: 'Function to hook', type: 'text', max: 100, pattern: '^[A-Za-z_]\\w*(\\.[A-Za-z_]\\w*)?$', default: 'DunDefPlayer.TakeDamage', required: true, help: 'Class.Function, or just Function for every class that has it. Only script functions can be hooked.' },
      { key: 'timing', label: 'When', type: 'select', default: 'before', options: [['before', 'Before the function (can change arguments or block it)'], ['after', 'After the function (observe only)']], help: 'Only a "before" hook can block the call or change arguments.' },
      { key: 'mode', label: 'What to do', type: 'select', default: 'log', options: [['log', 'Log each call'], ['block', 'Block the call'], ['set', 'Change an argument']], help: 'Block and change need "before".' },
      { key: 'argName', label: 'Argument name', type: 'text', max: 60, pattern: '^[A-Za-z_]\\w*$', default: 'DamageAmount', showIf: { key: 'mode', values: ['set'] }, help: 'Exact name of the argument in the game function.' },
      { key: 'argValue', label: 'New value', type: 'number', default: 0, min: -1000000000, max: 1000000000, showIf: { key: 'mode', values: ['set'] }, help: 'A number written into the argument.' },
      { key: 'maxLogs', label: 'Log at most (calls)', type: 'number', default: 20, min: 0, max: 100000, help: 'Stops the log filling up. 0 means never log.' },
      { key: 'toggle', label: 'Toggle command (optional)', type: 'text', max: 32, pattern: '^([a-z][a-z0-9_]{0,31})?$', default: '', help: 'If set, typing it in the console switches the hook on and off.' },
    ],
    defaults: { name: 'my_hook', description: 'Hooks a game function' },
  },
  {
    id: 'hud', title: 'HUD widget', blurb: 'Draws a small text panel on screen with the tested PostRender pattern.',
    fields: [
      { key: 'content', label: 'Shows', type: 'select', default: 'hero', options: [['hero', 'Hero health and mana'], ['fps', 'Frames per second'], ['text', 'A fixed text']], help: 'Hero data is refreshed 4 times a second.' },
      { key: 'text', label: 'Text', type: 'text', max: 80, default: 'My HUD', showIf: { key: 'content', values: ['text'] }, help: 'The fixed text to draw.' },
      { key: 'x', label: 'Left (px)', type: 'number', default: 20, min: 0, max: 1500, help: 'Position on a 1024x768 screen; it scales with resolution.' },
      { key: 'y', label: 'Top (px)', type: 'number', default: 200, min: 0, max: 800, help: 'Same scale as Left.' },
      { key: 'size', label: 'Text size', type: 'number', default: 0.8, min: 0.3, max: 3, step: 0.1, help: 'Multiplier; 0.8 matches the built-in HUD mod.' },
      { key: 'color', label: 'Text colour', type: 'color', default: '#ffe68c', help: 'Pick the colour of the text.' },
      { key: 'box', label: 'Dark box behind the text', type: 'bool', default: true, help: 'Improves readability on bright maps.' },
      { key: 'toggle', label: 'Show/hide command', type: 'text', max: 32, pattern: '^([a-z][a-z0-9_]{0,31})?$', default: 'hudtoggle', help: 'Console command that shows or hides the widget. Empty for none.' },
    ],
    defaults: { name: 'my_hud', description: 'On-screen widget' },
  },
  {
    id: 'wave', title: 'Wave modifier', blurb: 'Changes every combat phase: enemy health and damage multipliers and an enemy swap. Host only.',
    fields: [
      { key: 'healthMult', label: 'Enemy health multiplier', type: 'number', default: 1.5, min: 0.1, max: 20, step: 0.1, help: '1 leaves health unchanged, 2 doubles it.' },
      { key: 'damageMult', label: 'Enemy damage multiplier', type: 'number', default: 1, min: 0.1, max: 20, step: 0.1, help: '1 leaves damage unchanged.' },
      { key: 'swapFrom', label: 'Replace enemy', type: 'select', default: 'Goblin', options: [['', '(no swap)'], ...ENEMIES.map(e => [e, e])], help: 'Enemy type that gets replaced while the modifier is active.' },
      { key: 'swapTo', label: 'With', type: 'select', default: 'Ogre', options: ENEMIES.map(e => [e, e]), showIf: { key: 'swapFrom', notValues: [''] }, help: 'The replacement.' },
      { key: 'startOn', label: 'Active when the mod loads', type: 'bool', default: true, help: 'Otherwise switch it on with the command.' },
      { ...cmdField('wavemod', 'Console command: wavemod on / off / status.') },
    ],
    defaults: { name: 'my_wave_mod', description: 'Changes every combat phase' },
  },
  {
    id: 'settings', title: 'Settings-driven mod', blurb: 'A mod with named settings kept between games (forge.store) and a command to list, get, set and reset them.',
    fields: [
      { ...cmdField('mysettings'), required: true },
      { key: 'settings', label: 'Settings (one per line: name=default)', type: 'textarea', rows: 6, max: 1500, default: 'speed=1.5\nannounce=true\ngreeting=Welcome', help: 'Defaults can be numbers, true/false or text. Names: letters, digits and _. Up to 20.' },
    ],
    defaults: { name: 'my_settings', description: 'A mod with saved settings' },
  },
  {
    id: 'items', title: 'Item pack', blurb: 'Your own items from templates, handed out with a console command (the customitems pattern).',
    fields: [
      { ...cmdField('mypack', 'Console command: <command> list or <command> <key>.') },
      { key: 'items', label: 'Items (one per line)', type: 'textarea', rows: 6, max: 3000, default: 'blade | DunDefEquipment.EquipmentSquire.BroadswordStyle2 | My Blade | 5000 | 1\npet | DunDefEquipment_Familiars.Equipment_Familiar_Giraffe | My Giraffe | 0 | 40',
        help: 'key | template path | display name | damage bonus | level. Key: letters, digits, _. Up to 40 items.' },
      { key: 'maxLevel', label: 'Max level of every item', type: 'number', default: 60, min: 1, max: 999, help: 'Written to MaxEquipmentLevel.' },
    ],
    defaults: { name: 'my_items', description: 'Custom item pack' },
  },
];

function fieldsOf(t) { return [...COMMON, ...t.fields]; }

function normalizeOptions(t, input, cfg) {
  const o = input && typeof input === 'object' ? input : {};
  const out = {}, issues = [];
  const defaults = { name: t.defaults.name, description: t.defaults.description, author: cfg.scaffold.author, version: cfg.scaffold.version };
  for (const f of fieldsOf(t)) {
    let v = o[f.key];
    if (v === undefined || v === null) v = f.default !== undefined ? f.default : defaults[f.key];
    const bad = m => issues.push(`${f.label}: ${m}`);
    if (f.type === 'bool') { if (typeof v !== 'boolean') { bad('must be on or off.'); continue; } }
    else if (f.type === 'number') {
      if (typeof v === 'string' && v.trim() !== '') v = Number(v);
      if (typeof v !== 'number' || !Number.isFinite(v) || v < f.min || v > f.max) { bad(`use a number from ${f.min} to ${f.max}.`); continue; }
    } else if (f.type === 'select') { if (!f.options.some(([val]) => val === v)) { bad('pick one of the listed options.'); continue; } }
    else if (f.type === 'color') { if (typeof v !== 'string' || !/^#[0-9a-f]{6}$/i.test(v)) { bad('pick a colour.'); continue; } }
    else { // text / textarea
      if (typeof v !== 'string') { bad('must be text.'); continue; }
      v = f.type === 'text' ? v.trim() : v.replace(/\r/g, '');
      if (v.length > f.max) { bad(`at most ${f.max} characters.`); continue; }
      if (f.type === 'text' && /[\u0000-\u001f]/.test(v)) { bad('one line only.'); continue; }
      if (f.type === 'textarea' && /[\u0000-\u0009\u000b-\u001f]/.test(v)) { bad('control characters are not allowed.'); continue; }
      if (f.pattern && !new RegExp(f.pattern).test(v)) { bad('not in the expected form (see the hint).'); continue; }
      if ((f.required || f.key === 'name') && !v) { bad('required.'); continue; }
    }
    out[f.key] = v;
  }
  if (!issues.length && out.name && /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(out.name)) issues.push('Mod file name: that is a Windows device name.');
  if (issues.length) throw fail(issues[0], { issues });
  return out;
}

function header(t, o, usage, docs) {
  const l = [`-- ${oneLine(o.description) || t.title}`, `--`, `-- ${t.title} "${o.name}"${o.author ? ' by ' + oneLine(o.author) : ''}. Version: ${o.version}`];
  for (const u of usage) l.push('--   ' + u);
  l.push(`-- Generated by Defender's Forge (Dev tools > Scaffold). Edit freely: the game reloads this file within a second.`);
  if (docs === 'full') l.push('-- Reference: ModTool\\MODDING.md (hooks, objects, forge.call, timers and stored data).');
  return l.join('\n') + '\n\n';
}
const note = (docs, ...lines) => (docs === 'full' ? lines.map(x => '-- ' + x).join('\n') + '\n' : '');

const GENERATORS = {
  command(o, docs) {
    const arg = o.action === 'say' ? '[text]' : o.action === 'mana' ? '[amount]' : o.action === 'spawn' ? '[enemy]' : '[template path]';
    let s = header(TEMPLATES[0], o, [`Console (F1): ${o.command} ${arg}`], docs);
    s += `local COMMAND = ${q(o.command)}\n\nlocal function localPC() return forge.all("DunDefPlayerController")[1] end\n\n`;
    s += note(docs, 'forge.command(name, fn): fn gets everything typed after the command as one string.');
    s += `forge.command(COMMAND, function(args)\n  local first = (args or ""):match("%S+")\n`;
    if (o.action === 'say') s += `  forge.log(${q(o.message)} .. ((args and args ~= "") and (" " .. args) or ""))\n`;
    else if (o.action === 'mana') {
      s += `  local n = tonumber(first) or ${num(o.amount)}\n  local pc = localPC()\n  if not pc then forge.log(COMMAND .. ": no hero in a level (go into a map first)") return end\n`;
      s += `  pc:set("MaxManaPower", n)\n  local pawn = pc:get("Pawn")\n  if pawn then pawn:set("MaxManaPower", n) end\n  pc:set("ManaPower", n)\n  forge.call(pc, "NotifyManaChanged", true)\n  forge.log("mana set to " .. n)\n`;
    } else if (o.action === 'spawn') {
      s += `  local name = first or ${q(o.enemy)}\n  local pc = localPC()\n  local pawn = pc and pc:get("Pawn")\n  local arch = forge.find("DunDefArchetypes.Enemy" .. name)\n`;
      s += `  if not pawn or not arch then forge.log(COMMAND .. ": no such enemy or no hero in a level: " .. name) return end\n`;
      s += `  local loc, rot = pawn:get("Location"), pawn:get("Rotation")\n  local a = rot.yaw * math.pi / 32768\n`;
      s += `  local at = {x = loc.x + math.cos(a) * 300, y = loc.y + math.sin(a) * 300, z = loc.z + 60}\n`;
      s += `  local e = forge.call(pawn, "Spawn", arch:get("Class"), nil, nil, at, {pitch = 0, yaw = rot.yaw + 32768, roll = 0}, arch, true)\n  forge.log("spawned " .. name .. ": " .. tostring(e))\n`;
    } else {
      s += `  local path = first or ${q(o.template)}\n  local pc = localPC()\n  local pawn = pc and pc:get("Pawn")\n  local tmpl = forge.find(path)\n`;
      s += `  if not pawn or not tmpl then forge.log(COMMAND .. ": no hero in a level or template not found: " .. path) return end\n`;
      s += `  local hm = forge.call(pc, "GetHeroManager")\n  local drop = forge.call(hm, "ServerCreateDroppedEquipment", tmpl, pawn, 0.01, true)\n`;
      s += `  if drop then forge.call(drop, "Server_Activate", pc, true, 0) forge.log("gave " .. path) else forge.log(COMMAND .. ": the game refused " .. path) end\n`;
    }
    return s + 'end)\n';
  },

  hook(o, docs) {
    const after = o.timing === 'after';
    if (after && o.mode !== 'log') throw fail('Only a "before" hook can block a call or change an argument.', { issues: ['What to do: block and change need "before".'] });
    let s = header(TEMPLATES[1], o, [`Hooks ${o.target} (${o.timing}), mode: ${o.mode}`, ...(o.toggle ? [`Console (F1): ${o.toggle} switches it on/off`] : [])], docs);
    s += `local TARGET = ${q(o.target)}\nlocal MAX_LOGS = ${num(o.maxLogs)}\nlocal enabled = true\nlocal count = 0\n\n`;
    s += note(docs, `forge.${after ? 'after' : 'hook'}(name, fn) runs fn(call) ${after ? 'after' : 'before'} the game function.`, 'call:self() is the object it runs on, call:get/set read and change arguments, call:block() skips the original.');
    s += `forge.${after ? 'after' : 'hook'}(TARGET, function(call)\n  if not enabled then return end\n  count = count + 1\n`;
    s += `  if count <= MAX_LOGS then forge.log(TARGET .. " called (#" .. count .. ") on " .. tostring(call:self())) end\n`;
    if (o.mode === 'block') s += `  call:block()\n`;
    if (o.mode === 'set') s += `  call:set(${q(o.argName)}, ${num(o.argValue)})\n`;
    s += 'end)\n';
    if (o.toggle) s += `\nforge.command(${q(o.toggle)}, function()\n  enabled = not enabled\n  forge.log(TARGET .. " hook " .. (enabled and "ON" or "off"))\nend)\n`;
    return s;
  },

  hud(o, docs) {
    const c = o.color.slice(1), rgb = [0, 2, 4].map(i => parseInt(c.slice(i, i + 2), 16));
    let s = header(TEMPLATES[2], o, [`Draws: ${o.content === 'hero' ? 'hero health and mana' : o.content === 'fps' ? 'frames per second' : 'a fixed text'}`, ...(o.toggle ? [`Console (F1): ${o.toggle} shows/hides it`] : [])], docs);
    s += `local show = true\nlocal WHITE = {r = 1, g = 1, b = 1, a = 1}\nlocal lines = {}\n\n`;
    if (o.content === 'hero') {
      s += `forge.every(0.25, function()\n  lines = {}\n  for _, pc in ipairs(forge.all("DunDefPlayerController")) do\n    local pawn = pc:get("Pawn")\n    if pawn then\n`;
      s += `      lines[#lines + 1] = string.format("Health %d / %d", pawn:get("Health") or 0, pawn:get("HealthMax") or 0)\n      lines[#lines + 1] = string.format("Mana %d / %d", pc:get("ManaPower") or 0, pc:get("MaxManaPower") or 0)\n    end\n  end\nend)\n\n`;
    } else if (o.content === 'fps') {
      s += `local smooth = 0\nforge.tick(function(dt)\n  if dt > 0 then smooth = smooth * 0.9 + (1 / dt) * 0.1 end\n  lines = { string.format("%d FPS", smooth + 0.5) }\nend)\n\n`;
    } else s += `lines = { ${q(o.text)} }\n\n`;
    s += note(docs, 'Draw only inside PostRender; every optional argument of DrawTextShadowed is passed (see MODDING.md).');
    s += `forge.after("DunDefViewportClient.PostRender", function(call)\n  if not show or #lines == 0 then return end\n  local cv = call:get("Canvas")\n  if not cv then return end\n`;
    s += `  local sc = forge.call(cv, "GetNudgedScaleTo768", 0.5) or 1\n  local tex = cv:get("DefaultTexture")\n  local x, y, size = ${num(o.x)} * sc, ${num(o.y)} * sc, ${num(o.size)}\n`;
    if (o.box) s += `  if tex then\n    forge.call(cv, "SetDrawColor", 0, 0, 0, 150)\n    forge.call(cv, "SetPos", x - 6 * sc, y - 4 * sc)\n    forge.call(cv, "DrawTile", tex, 260 * sc, (#lines * 24 * size + 8) * sc, 0, 0, tex:get("SizeX"), tex:get("SizeY"))\n  end\n`;
    s += `  forge.call(cv, "SetDrawColor", ${rgb.join(', ')}, 255)\n  for i, text in ipairs(lines) do\n    forge.call(cv, "SetPos", x, y + (i - 1) * 24 * size * sc)\n`;
    s += `    forge.call(cv, "DrawTextShadowed", text, false, sc * size, sc * size, false, false, WHITE, -1, -1, -1, -1)\n  end\nend)\n`;
    if (o.toggle) s += `\nforge.command(${q(o.toggle)}, function() show = not show forge.log("HUD " .. (show and "shown" or "hidden")) end)\n`;
    return s;
  },

  wave(o, docs) {
    const swap = o.swapFrom ? `Enemy "${o.swapFrom}" becomes "${o.swapTo}"` : 'no enemy swap';
    let s = header(TEMPLATES[3], o, [`Console (F1): ${o.command} on | off | status`, `Enemy health x${o.healthMult}, damage x${o.damageMult}, ${swap}. Only the host should use it.`], docs);
    s += `local enabled = ${o.startOn ? 'true' : 'false'}\nlocal HEALTH, DAMAGE = ${num(o.healthMult)}, ${num(o.damageMult)}\nlocal saved = {}   -- original values, put back when the wave ends\n\n`;
    s += `local function main() return forge.all("Main")[1] end\n\nlocal function apply()\n  local m = main()\n  if not m then return end\n`;
    s += `  saved.health = saved.health or m:get("GlobalEnemyHealthMultiplier")\n  saved.damage = saved.damage or m:get("GlobalEnemyDamageMultiplier")\n`;
    s += `  m:set("GlobalEnemyHealthMultiplier", saved.health * HEALTH)\n  m:set("GlobalEnemyDamageMultiplier", saved.damage * DAMAGE)\nend\n\n`;
    s += `local function restore()\n  local m = main()\n  if m and saved.health then m:set("GlobalEnemyHealthMultiplier", saved.health) m:set("GlobalEnemyDamageMultiplier", saved.damage) end\n  saved = {}\nend\n\n`;
    s += note(docs, 'The wave phase functions below are the ones the chaos mod uses.');
    s += `forge.after("DunDefGameReplicationInfo.BeganCombatPhase", function()\n  if enabled then apply() forge.log(${q(o.name)} .. ": modifier active") end\nend)\n`;
    s += `forge.after("DunDefGameReplicationInfo.EndedCombatPhase", function() restore() end)\n`;
    if (o.swapFrom) {
      s += `\n-- swap enemies as the wave spawner creates them\nforge.hook("Main.WaveSpawnerCreateEnemy", function(call)\n  if not enabled then return end\n  local t = call:get("EnemyTemplate")\n  if not t or (tostring(t:name()):gsub("^Enemy", "")) ~= ${q(o.swapFrom)} then return end\n`;
      s += `  local arch = forge.find("DunDefArchetypes.Enemy" .. ${q(o.swapTo)})\n  if arch then call:set("EnemyTemplate", arch) end\nend)\n`;
    }
    s += `\nforge.command(${q(o.command)}, function(args)\n  local a = (args or ""):match("%S+") or "status"\n  if a == "on" then enabled = true elseif a == "off" then enabled = false restore() end\n  forge.log(${q(o.name)} .. " is " .. (enabled and "ON" or "off"))\nend)\n`;
    return s;
  },

  settings(o, docs) {
    const defs = [], seen = new Set(), issues = [];
    for (const [i, raw] of o.settings.split('\n').entries()) {
      if (!raw.trim()) continue;
      const m = /^\s*([A-Za-z_][A-Za-z0-9_]{0,30})\s*=\s*(.*?)\s*$/.exec(raw);
      if (!m) { issues.push(`Settings line ${i + 1}: use name=default.`); continue; }
      if (seen.has(m[1])) { issues.push(`Settings line ${i + 1}: ${m[1]} is listed twice.`); continue; }
      if (LUA_KEYWORDS.test(m[1])) { issues.push(`Settings line ${i + 1}: ${m[1]} is a Lua keyword.`); continue; }
      seen.add(m[1]);
      const v = m[2];
      defs.push([m[1], v === 'true' || v === 'false' ? v : /^-?\d+(\.\d+)?$/.test(v) ? v : q(v)]);
    }
    if (!defs.length) issues.push('Settings: add at least one name=default line.');
    if (defs.length > 20) issues.push('Settings: at most 20.');
    if (issues.length) throw fail(issues[0], { issues });
    let s = header(TEMPLATES[4], o, [`Console (F1): ${o.command} list | get <name> | set <name> <value> | reset`, `Settings: ${defs.map(d => d[0]).join(', ')}`], docs);
    s += note(docs, 'DEFAULTS lists every setting and its type. forge.recall(key, default) / forge.store(key, table) keep them between games.');
    s += `local DEFAULTS = {\n${defs.map(d => `  ${d[0]} = ${d[1]},`).join('\n')}\n}\n\nlocal settings = forge.recall("settings", {})\nfor k, v in pairs(DEFAULTS) do if settings[k] == nil then settings[k] = v end end\n\n`;
    s += `-- Put what each setting does here. It runs when the mod loads and after every change.\nlocal function apply()\n  forge.log(${q(o.name)} .. " settings applied")\n  for k in pairs(DEFAULTS) do forge.log("  " .. k .. " = " .. tostring(settings[k])) end\nend\n\n`;
    s += `local function parse(key, text)\n  local kind = type(DEFAULTS[key])\n  if kind == "number" then return tonumber(text)\n  elseif kind == "boolean" then if text == "true" or text == "on" or text == "1" then return true elseif text == "false" or text == "off" or text == "0" then return false end\n  else return text end\nend\n\n`;
    s += `forge.command(${q(o.command)}, function(args)\n  local cmd, key, rest = (args or ""):match("^%s*(%S*)%s*(%S*)%s*(.-)%s*$")\n`;
    s += `  if cmd == "get" and DEFAULTS[key] ~= nil then forge.log(key .. " = " .. tostring(settings[key]))\n  elseif cmd == "set" and DEFAULTS[key] ~= nil then\n    local v = parse(key, rest)\n    if v == nil then forge.log("not a valid " .. type(DEFAULTS[key]) .. ": " .. rest) return end\n    settings[key] = v forge.store("settings", settings) apply()\n`;
    s += `  elseif cmd == "reset" then\n    for k, v in pairs(DEFAULTS) do settings[k] = v end\n    forge.store("settings", settings) apply()\n  else\n    for k in pairs(DEFAULTS) do forge.log(k .. " = " .. tostring(settings[k]) .. "   (default " .. tostring(DEFAULTS[k]) .. ")") end\n  end\nend)\n\napply()\n`;
    return s;
  },

  items(o, docs) {
    const rows = [], seen = new Set(), issues = [];
    for (const [i, raw] of o.items.split('\n').entries()) {
      if (!raw.trim()) continue;
      const p = raw.split('|').map(x => x.trim());
      const at = `Items line ${i + 1}`;
      if (p.length < 3 || p.length > 5) { issues.push(`${at}: use key | template path | display name | damage bonus | level.`); continue; }
      if (!/^[A-Za-z_][A-Za-z0-9_]{0,30}$/.test(p[0])) { issues.push(`${at}: key may only use letters, digits and _.`); continue; }
      if (seen.has(p[0])) { issues.push(`${at}: key ${p[0]} is used twice.`); continue; }
      if (LUA_KEYWORDS.test(p[0])) { issues.push(`${at}: ${p[0]} is a Lua keyword.`); continue; }
      if (!/^[A-Za-z0-9_.]{3,200}$/.test(p[1])) { issues.push(`${at}: template path looks wrong.`); continue; }
      if (!p[2] || p[2].length > 60 || /[\u0000-\u001f]/.test(p[2])) { issues.push(`${at}: display name is required, 60 characters at most.`); continue; }
      const dmg = p[3] === undefined || p[3] === '' ? 0 : Number(p[3]), lvl = p[4] === undefined || p[4] === '' ? 1 : Number(p[4]);
      if (!Number.isFinite(dmg) || dmg < 0 || dmg > 1e9) { issues.push(`${at}: damage bonus must be a number from 0 up.`); continue; }
      if (!Number.isInteger(lvl) || lvl < 1 || lvl > 999) { issues.push(`${at}: level must be a whole number from 1 to 999.`); continue; }
      seen.add(p[0]); rows.push({ key: p[0], base: p[1], name: p[2], dmg, lvl });
    }
    if (!rows.length) issues.push('Items: add at least one item line.');
    if (rows.length > 40) issues.push('Items: at most 40.');
    if (issues.length) throw fail(issues[0], { issues });
    let s = header(TEMPLATES[5], o, [`Console (F1): ${o.command} list | ${o.command} <key>`, `Items: ${rows.map(r => r.key).join(', ')}`], docs);
    s += note(docs, 'Each entry: base = template path, fields = properties set on the new item (same names as the save; see MODDING.md).', 'The result is a normal item that is saved with the hero.');
    s += `local catalog = {\n${rows.map(r => `  ${r.key} = {\n    base = ${q(r.base)},\n    fields = { UserEquipmentName = ${q(r.name)}, Level = ${r.lvl}, MaxEquipmentLevel = ${num(Math.max(o.maxLevel, r.lvl))}${r.dmg ? `, WeaponDamageBonus = ${num(r.dmg)}` : ''} },\n  },`).join('\n')}\n}\n\n`;
    s += `local function giveItem(def)\n  local pc = forge.all("DunDefPlayerController")[1]\n  local pawn = pc and pc:get("Pawn")\n  if not pawn then return nil, "no hero in a level (go into a map first)" end\n  local tmpl = forge.find(def.base)\n  if not tmpl then return nil, "template not found: " .. def.base end\n`;
    s += `  local hm = forge.call(pc, "GetHeroManager")\n  local drop = forge.call(hm, "ServerCreateDroppedEquipment", tmpl, pawn, 0.01, true)\n  if not drop then return nil, "the game refused to create the item" end\n  local obj = drop:get("MyEquipmentObject")\n  if not obj then return nil, "item has no object" end\n`;
    s += `  for k, v in pairs(def.fields) do\n    local ok, err = pcall(function() obj:set(k, v) end)\n    if not ok then forge.log("could not set " .. k .. ": " .. tostring(err)) end\n  end\n  forge.call(drop, "Server_Activate", pc, true, 0)\n  return obj\nend\n\n`;
    s += `forge.command(${q(o.command)}, function(args)\n  local key = (args or ""):match("%S+")\n  if not key or key == "list" then\n    local names = {}\n    for k in pairs(catalog) do names[#names + 1] = k end\n    table.sort(names)\n    forge.log("items: " .. table.concat(names, ", "))\n    return\n  end\n`;
    s += `  local def = catalog[key]\n  if not def then forge.log("no item called " .. key .. " (try: ${o.command} list)") return end\n  local obj, err = giveItem(def)\n  if obj then forge.log("gave " .. def.fields.UserEquipmentName) else forge.log("item failed: " .. err) end\nend)\n`;
    return s;
  },
};

// ---------------------------------------------------------------- log parsing

const LINE_RE = /^\[(\d\d:\d\d:\d\d)\] (.*)$/;
function classify(text) {
  if (/^C\+\+ exception thrown/.test(text)) return 'debug';
  if (/\b(error|failed|exception|crash|fatal|access violation|switched off after|could not|cannot)\b/i.test(text)) return 'error';
  if (/\b(warn(ing)?|too slow|took too long|blocked|refus|deprecated|ignored|timed out|timeout|skipped|not found|layout check failed|stale)\b/i.test(text)) return 'warn';
  if (/^(Engine tables|Hooks:|Calling game functions|Console commands|Intro videos|Struct and list)/.test(text)) return 'debug';
  return 'info';
}
function modOf(text) {
  let m = /^\[([A-Za-z0-9_-]{1,100})\] /.exec(text) || /^Mod ([A-Za-z0-9_-]{1,100})(?: |:)/.exec(text);
  return m ? m[1] : '';
}
function parseLogText(text, { collapse, minLevel, mod, search, limit }) {
  const raw = text.split(/\r?\n/);
  if (raw.length && raw[raw.length - 1] === '') raw.pop();
  const all = [], mods = new Set(), counts = { debug: 0, info: 0, warn: 0, error: 0 };
  let prev = null;
  for (let i = 0; i < raw.length; i++) {
    const m = LINE_RE.exec(raw[i]);
    let e;
    if (m) {
      const level = classify(m[2]), tag = modOf(m[2]);
      e = { n: i + 1, time: m[1], text: m[2], level, mod: tag, repeat: 1 };
      if (tag) mods.add(tag);
    } else if (prev) e = { n: i + 1, time: '', text: raw[i], level: prev.level, mod: prev.mod, repeat: 1, cont: true };
    else continue;
    if (collapse && prev && !e.cont && !prev.cont && prev.text === e.text) { prev.repeat++; counts[e.level]++; continue; }
    counts[e.level]++;
    all.push(e); prev = e;
  }
  const min = LEVELS.indexOf(minLevel), s = (search || '').toLowerCase();
  const rows = all.filter(e => LEVELS.indexOf(e.level) >= min && (!mod || e.mod.toLowerCase() === mod.toLowerCase()) && (!s || e.text.toLowerCase().includes(s)));
  return { rows: rows.slice(-limit), matched: rows.length, total: all.length, mods: [...mods].sort((a, b) => a.localeCompare(b)), counts };
}

// ---------------------------------------------------------------- crash report parsing

function parseCrash(text) {
  const pick = re => { const m = re.exec(text); return m ? m[1].trim() : ''; };
  const out = {
    time: pick(/^Time: (.*)$/m), build: pick(/^Build: (.*)$/m), what: pick(/^What happened: (.*)$/m),
    exception: pick(/^Exception: (.*)$/m), address: pick(/^Address: (.*)$/m), access: pick(/^(It tried to .*)$/m),
    blamed: null, cause: 'game', advice: '', lastFunctions: [], gameError: '', mods: [],
  };
  const lua = /^Lua code from the mod "([^"]*)" was running \(([^)]*)\)\.?$/m.exec(text);
  if (lua) {
    out.cause = 'mod';
    out.blamed = { mod: lua[1], what: lua[2], lastCall: pick(/^The last game function that mod called: (.*?)\.?$/m), definedIn: pick(/^That command is defined in: (.*)$/m) };
  } else if (/crash was inside the Forge loader/.test(text)) out.cause = 'loader';
  const cause = /Most likely cause\n-+\n([\s\S]*?)\n\nLast game script functions/.exec(text);
  if (cause) out.advice = cause[1].trim();
  const fns = /Last game script functions that ran \(newest first\)\n-+\n([\s\S]*?)(?:\n\n|$)/.exec(text);
  if (fns) out.lastFunctions = fns[1].split('\n').map(l => l.trim()).filter(Boolean);
  const ge = /The game's own error text\n-+\n([\s\S]*?)\n\nMods installed/.exec(text);
  if (ge) out.gameError = ge[1].trim();
  const mi = /Mods installed\n-+\n([\s\S]*?)\n\nEnd of forge\.log/.exec(text);
  if (mi) out.mods = mi[1].split('\n').map(l => l.trim()).filter(Boolean);
  out.summary = out.blamed ? `Mod "${out.blamed.mod}" was running (${out.blamed.what})` : out.cause === 'loader' ? 'Crash inside the Forge loader' : 'No mod code was running';
  return out;
}

// ---------------------------------------------------------------- the extension

module.exports = function devtools(ctx) {
  const { builds, gameRunning, data: DATA, game: GAME, root: ROOT } = ctx;
  const STORE = path.join(DATA, 'devtools.json');
  const REPORTS = path.join(DATA, 'bug-reports');
  const INI_BACKUPS = path.join(DATA, 'backup-forge-ini');

  // ---- stored state ----
  let store = null;
  const loadStore = () => {
    if (store) return store;
    const s = safe.readJson(STORE, {});
    store = { settings: s.settings && typeof s.settings === 'object' ? s.settings : {}, snippets: Array.isArray(s.snippets) ? s.snippets : [], history: Array.isArray(s.history) ? s.history : [] };
    return store;
  };
  const saveStore = () => { fs.mkdirSync(DATA, { recursive: true }); safe.write(STORE, JSON.stringify(store, null, 1)); };
  function settings() {
    const st = loadStore().settings, out = {};
    for (const [sec, defs] of Object.entries(DEFAULTS)) {
      out[sec] = {};
      for (const [k, d] of Object.entries(defs)) {
        let v = st[sec] && Object.hasOwn(st[sec], k) ? st[sec][k] : d;
        try { v = checkValue(SCHEMA[sec][k], v, k); } catch { v = d; } // a hand-edited bad value falls back
        out[sec][k] = v;
      }
    }
    return out;
  }
  const schemaForClient = () => Object.fromEntries(Object.entries(SCHEMA).map(([sec, f]) => [sec, Object.fromEntries(Object.entries(f).map(([k, s]) => [k, { ...s, pattern: s.pattern ? s.pattern.source : undefined, default: DEFAULTS[sec][k] }]))]));

  // ---- helpers ----
  const mgr = b => builds.modsFor(builds.normBuild(b));
  const refuseRunning = what => { if (gameRunning()) throw fail(`Close Dungeon Defenders first (${what}).`); };
  const exists = f => { try { fs.lstatSync(f); return true; } catch { return false; } };
  const regular = f => { const st = fs.lstatSync(f); if (!st.isFile()) throw fail('Not a regular file.'); return st; };
  const stamp = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };
  function readTail(file, max) {
    if (!exists(file)) return { text: '', size: 0, mtime: 0, cut: false };
    const st = regular(file), want = Math.min(st.size, max), buf = Buffer.alloc(want), fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, buf, 0, want, st.size - want); } finally { fs.closeSync(fd); }
    let text = buf.toString('utf8');
    if (want < st.size) text = text.slice(text.indexOf('\n') + 1);
    return { text, size: st.size, mtime: st.mtimeMs, cut: want < st.size };
  }
  const readIniText = M => (exists(M.paths.INI) ? fs.readFileSync(M.paths.INI).toString('latin1') : '');

  // ---- scrubbing of personal data ----
  function scrubber(extra) {
    const rx = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const both = p => [...new Set([p, p.replace(/\\/g, '/'), p.replace(/\//g, '\\')])].filter(Boolean).sort((a, b) => b.length - a.length);
    const reps = [];
    const addPath = (p, to) => { if (p && p.length > 3) for (const v of both(path.resolve(p))) reps.push([new RegExp(rx(v) + '(?![A-Za-z0-9_-])', 'gi'), to]); };
    addPath(ROOT, '<modtool>'); addPath(GAME, '<game>'); addPath(DATA, '<data>'); addPath(os.homedir(), '%USERPROFILE%'); addPath(os.tmpdir(), '<temp>');
    reps.push([/([A-Za-z]:[\\/]+Users[\\/]+)[^\\/\s"'<>|:*?]+/gi, '$1<user>'], [/(\/(?:Users|home)\/)[^/\s"']+/g, '$1<user>']);
    reps.push([/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<email>']);
    const words = [];
    let user = ''; try { user = os.userInfo().username; } catch { /* no user info */ }
    for (const w of [user, os.hostname(), process.env.USERNAME, process.env.COMPUTERNAME, process.env.USERDOMAIN, ...(extra || '').split(',').map(x => x.trim())]) if (w && w.length >= 2 && !words.includes(w.toLowerCase())) words.push(w.toLowerCase());
    const names = words.filter(w => w.length >= 3 || w === (user || '').toLowerCase());
    if (names.length) reps.push([new RegExp('(?<![A-Za-z0-9])(' + names.map(rx).join('|') + ')(?![A-Za-z0-9])', 'gi'), '<name>']);
    return text => { let n = 0; for (const [re, to] of reps) text = text.replace(re, (...m) => { n++; return typeof to === 'string' ? to.replace(/\$1/g, m[1] || '') : to; }); return { text, n }; };
  }

  // ---------------- logs & crashes ----------------
  function logGet(q) {
    const M = mgr(q.get('build')), cfg = settings().log;
    const intq = (k, d, lo, hi) => Math.max(lo, Math.min(hi, parseInt(q.get(k), 10) || d));
    const minLevel = LEVELS.includes(q.get('level')) ? q.get('level') : cfg.minLevel;
    const t = readTail(M.paths.LOG, 2 * 1024 * 1024);
    const r = parseLogText(t.text, {
      collapse: q.has('collapse') ? q.get('collapse') === '1' : cfg.collapse, minLevel, mod: (q.get('mod') || '').slice(0, 100),
      search: (q.get('q') || '').slice(0, 100), limit: intq('lines', cfg.lines, 10, 1000),
    });
    return { exists: exists(M.paths.LOG), size: t.size, modified: t.mtime, cutAtStart: t.cut, minLevel, ...r };
  }
  function crashList(M) {
    const dir = M.paths.FORGE;
    if (!exists(dir)) return [];
    return fs.readdirSync(dir).filter(n => CRASH_RE.test(n)).map(n => {
      const f = path.join(dir, n);
      try {
        const st = regular(f), c = parseCrash(readTail(f, 64 * 1024).text);
        return { name: n, size: st.size, modified: st.mtimeMs, time: c.time, summary: c.summary, cause: c.cause, mod: c.blamed ? c.blamed.mod : '', exception: c.exception || c.what };
      } catch { return null; }
    }).filter(Boolean).sort((a, b) => b.modified - a.modified);
  }
  function crashFile(M, name) {
    if (typeof name !== 'string' || !CRASH_RE.test(name)) throw fail('Not a crash report name.');
    const f = path.join(M.paths.FORGE, name);
    if (!exists(f)) throw fail('No such crash report.');
    regular(f);
    return f;
  }

  // ---------------- Lua console ----------------
  let consoleOn = null; // { since }
  const consoleCheck = () => {
    if (!consoleOn) throw fail('The Lua console is switched off. Switch it on first.');
    const m = settings().console.autoOffMinutes;
    if (m && Date.now() - consoleOn.since > m * 60000) { consoleOn = null; throw fail('The Lua console switched itself off (time limit in Settings). Switch it on again.'); }
  };
  const consoleState = () => {
    const m = settings().console.autoOffMinutes;
    if (consoleOn && m && Date.now() - consoleOn.since > m * 60000) consoleOn = null;
    return { enabled: !!consoleOn, since: consoleOn ? consoleOn.since : 0, offAt: consoleOn && m ? consoleOn.since + m * 60000 : 0 };
  };
  function bridgeStatus(M) {
    let ini = '', iniError = '';
    try { ini = readIniText(M); } catch (e) { iniError = e.message; }
    const v = iniGet(ini, 'Forge', 'Bridge');
    return { enabled: !!v, iniExists: exists(M.paths.INI), loaderInstalled: exists(M.paths.LOADER), forgeFolder: exists(M.paths.FORGE), iniError };
  }
  function backupIni(M, build) {
    if (!exists(M.paths.INI)) return null;
    fs.mkdirSync(INI_BACKUPS, { recursive: true });
    const to = path.join(INI_BACKUPS, `forge-${build}-${stamp()}.ini`);
    safe.copy(M.paths.INI, to);
    const olds = fs.readdirSync(INI_BACKUPS).filter(n => /^forge-(32|64)-[\d-]+\.ini$/.test(n)).sort();
    for (const n of olds.slice(0, Math.max(0, olds.length - 30))) { try { fs.unlinkSync(path.join(INI_BACKUPS, n)); } catch { /* keep */ } }
    return path.basename(to);
  }
  function setBridge(b) {
    refuseRunning('forge.ini is read by the running loader; change the bridge setting while the game is closed');
    const build = builds.normBuild(b.build), M = mgr(build);
    if (typeof b.enabled !== 'boolean') throw fail('enabled must be true or false.');
    const backup = backupIni(M, build);
    M.post('/api/mods/setting', { key: 'Bridge', value: b.enabled ? 1 : 0 });
    return { ...bridgeStatus(M), backup };
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function luaRun(b) {
    consoleCheck();
    const build = builds.normBuild(b.build), M = mgr(build), cfg = settings();
    const kind = b.kind === 'command' ? 'command' : 'lua';
    if (typeof b.code !== 'string' || !b.code.trim()) throw fail('Type something to run.');
    if (b.code.length > 16000) throw fail('That is too long (16000 characters at most).');
    if (b.code.includes('\0')) throw fail('The text contains NUL bytes.');
    if (kind === 'command' && (/[\r\n]/.test(b.code) || b.code.length > 500)) throw fail('A console command is one line of at most 500 characters.');
    if (!gameRunning()) throw fail('The game is not running. Start it (the bridge only works while the game is up).');
    const br = bridgeStatus(M);
    if (!br.loaderInstalled) throw fail(`The ${build}-bit loader is not installed.`);
    if (!br.enabled) throw fail('The bridge is switched off (Bridge=0 in forge.ini). Enable it on this tab, then restart the game or wait for the loader to re-read forge.ini.');
    const code = kind === 'command' ? `return forge.call(forge.all("Console")[1], "ConsoleCommand", ${q(b.code.trim())})` : b.code;
    const dir = path.join(M.paths.FORGE, 'bridge');
    fs.mkdirSync(dir, { recursive: true });
    for (const n of fs.readdirSync(dir)) { // stale results of earlier runs
      if (/^dt-[a-f0-9]{12}\.(out|part|tmp)$/.test(n)) { try { if (Date.now() - fs.statSync(path.join(dir, n)).mtimeMs > 3600000) fs.unlinkSync(path.join(dir, n)); } catch { /* ignore */ } }
    }
    const id = crypto.randomBytes(6).toString('hex'), base = path.join(dir, 'dt-' + id);
    fs.writeFileSync(base + '.part', code, { flush: true });
    fs.renameSync(base + '.part', base + '.lua'); // the loader only looks at *.lua, so it never sees a half-written file
    const t0 = Date.now(), limit = cfg.console.timeoutSec * 1000;
    let output = null;
    while (Date.now() - t0 < limit) {
      if (exists(base + '.out')) { await sleep(30); output = fs.readFileSync(base + '.out', 'utf8'); try { fs.unlinkSync(base + '.out'); } catch { /* ignore */ } break; }
      await sleep(120);
    }
    let cancelled = false;
    if (output === null) { try { fs.unlinkSync(base + '.lua'); cancelled = true; } catch { /* already picked up */ } }
    const s = loadStore();
    s.history.unshift({ t: Date.now(), kind, code: b.code.slice(0, 16000), ok: output !== null && !/^ERROR:/m.test(output) });
    s.history.length = Math.min(s.history.length, cfg.console.historyMax);
    saveStore();
    const ms = Date.now() - t0;
    if (output === null) return { done: false, cancelled, ms, output: '', hint: cancelled ? 'No answer: the request was cancelled. The game only runs bridge scripts while its window is in the foreground.' : 'The game picked the script up but has not answered yet.' };
    const text = output.replace(/\n$/, '');
    return { done: true, ms, output: text, error: /^ERROR:/m.test(text) };
  }

  // ---------------- bug-report bundle ----------------
  function modVersion(src) {
    const m = /^\s*--\s*(?:@?version\s*[:=]?\s*|.*\bVersion:\s*)v?(\d+(?:\.\d+){0,2})/im.exec(src.slice(0, 3000));
    return m ? m[1] : '';
  }
  function bundleItems(build, opt = {}) {
    const M = mgr(build), cfg = settings().bundle, scrub = scrubber(cfg.extraScrub);
    const items = [], add = (id, group, label, text, checked, file, hint) => {
      const r = scrub(text);
      items.push({ id, group, label, file, checked, bytes: Buffer.byteLength(r.text), scrubbed: r.n, text: r.text, hint: hint || '' });
    };
    const logLines = opt.logLines || cfg.logLines;
    const log = readTail(M.paths.LOG, 4 * 1024 * 1024);
    const ll = log.text.split(/\r?\n/); if (ll.length && ll[ll.length - 1] === '') ll.pop();
    add('log', 'Logs', `forge.log (last ${Math.min(logLines, ll.length)} lines)`, ll.slice(-logLines).join('\n') + '\n', exists(M.paths.LOG), 'forge.log', exists(M.paths.LOG) ? '' : 'No log yet');
    crashList(M).forEach((c, i) => {
      add('crash:' + c.name, 'Crash reports', `${c.name}  (${c.summary})`, readTail(path.join(M.paths.FORGE, c.name), 256 * 1024).text, i < cfg.crashCount, c.name);
    });
    add('ini', 'Settings', 'forge.ini', readIniText(M), exists(M.paths.INI), 'forge.ini', exists(M.paths.INI) ? '' : 'No forge.ini yet');

    // mods + versions
    const list = M.get('/api/mods', new URLSearchParams());
    const rows = list.mods.map(m => {
      let src = '', sha = '';
      try { const b = M.bytes(m.name); src = b.bytes.toString('utf8'); sha = safe.hash(b.bytes).slice(0, 10); } catch { /* too big or odd */ }
      return { m, src, sha, version: modVersion(src) };
    });
    const modsTxt = [`Mods (${build}-bit): ${rows.length}`, '', 'name | enabled | state | version | size | sha1 | modified', ...rows.map(r =>
      `${r.m.name} | ${r.m.enabled ? 'on' : 'off'} | ${r.m.status.state}${r.m.status.problems.length ? ' (' + r.m.status.problems.length + ' problem(s))' : ''} | ${r.version || '-'} | ${r.m.size} | ${r.sha || '-'} | ${new Date(r.m.modified).toISOString()}`),
    ...rows.filter(r => r.m.status.error || r.m.status.problems.length).flatMap(r => ['', `${r.m.name}: ${r.m.status.error}`, ...r.m.status.problems]), ''];
    let packs = '';
    try { const p = builds.packsFor(build).list(); packs = JSON.stringify(p, null, 1); } catch { /* none */ }
    if (packs && packs.length < 20000) modsTxt.push('Installed packages', packs, '');
    add('mods', 'Mods', 'Mod list with versions and load state', modsTxt.join('\n'), true, 'mods.txt');

    // loader build id
    const loaderLines = [`Build: ${build}-bit`, `Mod tool version: ${exists(path.join(ROOT, 'VERSION')) ? fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim() : '?'}`];
    if (exists(M.paths.LOADER)) { const st = fs.statSync(M.paths.LOADER); loaderLines.push(`Loader (dinput8.dll): ${st.size} bytes, sha1 ${safe.hash(fs.readFileSync(M.paths.LOADER))}, modified ${st.mtime.toISOString()}`); } else loaderLines.push('Loader (dinput8.dll): not installed');
    const started = ll.filter(l => /Forge loader started/.test(l)).pop();
    if (started) loaderLines.push('Last start: ' + started);
    const lay = ll.filter(l => /layout check|Engine tables|Hooks:|Struct and list/.test(l)).slice(-6); if (lay.length) loaderLines.push('', ...lay);
    add('loader', 'System', 'Loader build id', loaderLines.join('\n') + '\n', true, 'loader.txt');
    const cpus = os.cpus() || [];
    add('system', 'System', 'Operating system and hardware', [
      `OS: ${os.type()} ${os.release()} (${os.version ? os.version() : ''}) ${os.arch()}`, `CPU: ${cpus[0] ? cpus[0].model.trim() : '?'} x${cpus.length}`,
      `Memory: ${(os.totalmem() / 2 ** 30).toFixed(1)} GB total, ${(os.freemem() / 2 ** 30).toFixed(1)} GB free`, `Node: ${process.version}`, `Game running: ${gameRunning() ? 'yes' : 'no'}`, `Report made: ${new Date().toISOString()}`, ''].join('\n'), true, 'system.txt');
    for (const r of rows) if (r.src) add('src:' + r.m.name, 'Mod source files (private by default)', `mods/${r.m.name}.lua`, r.src, !!cfg.includeSources, `mods/${r.m.name}.lua`);
    return items;
  }
  function bundleMeta(it) { const { text, ...rest } = it; return { ...rest, preview: text.slice(0, 6000), truncated: text.length > 6000 }; }
  function bundlePreview(b) {
    const build = builds.normBuild(b.build), items = bundleItems(build);
    return { build, items: items.map(bundleMeta), settings: settings().bundle };
  }
  function bundleCreate(b) {
    const build = builds.normBuild(b.build), cfg = settings().bundle;
    if (!Array.isArray(b.ids) || !b.ids.every(x => typeof x === 'string') || b.ids.length > 400) throw fail('Pick what to include.');
    const items = bundleItems(build).filter(i => b.ids.includes(i.id));
    if (!items.length) throw fail('Tick at least one item.');
    const files = items.map(i => ({ name: i.file, data: Buffer.from(i.text, 'utf8') }));
    files.push({ name: 'README.txt', data: Buffer.from(['Defender\'s Forge bug report', `Created ${new Date().toISOString()} (${build}-bit)`, '',
      'Files:', ...items.map(i => `  ${i.file}  (${i.bytes} bytes, ${i.scrubbed} personal detail(s) replaced)`), '',
      'Replaced: your Windows user name, computer name, home and game folders, e-mail addresses and any extra words from Settings.', 'Check the files before you share the zip.', ''].join('\r\n')) });
    const zip = zipWrite(files);
    fs.mkdirSync(REPORTS, { recursive: true });
    let name = `bugreport-${build}-${stamp()}.zip`, n = 1;
    while (exists(path.join(REPORTS, name))) name = `bugreport-${build}-${stamp()}-${n++}.zip`;
    safe.write(path.join(REPORTS, name), zip);
    const all = fs.readdirSync(REPORTS).filter(f => REPORT_RE.test(f)).map(f => ({ f, t: fs.statSync(path.join(REPORTS, f)).mtimeMs })).sort((a, c) => c.t - a.t);
    for (const old of all.slice(cfg.keep)) { try { fs.unlinkSync(path.join(REPORTS, old.f)); } catch { /* keep */ } }
    return { name, size: zip.length, files: files.map(f => f.name), folder: REPORTS, redactions: items.reduce((s, i) => s + i.scrubbed, 0) };
  }
  const reportList = () => (exists(REPORTS) ? fs.readdirSync(REPORTS).filter(n => REPORT_RE.test(n)).map(n => { const st = fs.statSync(path.join(REPORTS, n)); return { name: n, size: st.size, modified: st.mtimeMs }; }).sort((a, b) => b.modified - a.modified) : []);
  function reportFile(name) {
    if (typeof name !== 'string' || !REPORT_RE.test(name)) throw fail('Not a bug report name.');
    const f = path.join(REPORTS, name);
    if (!exists(f)) throw fail('No such report.');
    return f;
  }

  // ---------------- scaffold ----------------
  const template = id => { const t = TEMPLATES.find(x => x.id === id); if (!t) throw fail('Unknown template.'); return t; };
  function scaffoldGenerate(b) {
    const t = template(b.template), cfg = settings(), o = normalizeOptions(t, b.options, cfg);
    return { template: t.id, options: o, source: GENERATORS[t.id](o, cfg.scaffold.docs) };
  }
  function scaffoldCreate(b) {
    refuseRunning('mods are written while the game is closed so a half-finished file is never loaded');
    const build = builds.normBuild(b.build), g = scaffoldGenerate(b), M = mgr(build);
    if (g.source.length > 150 * 1024) throw fail('The generated file is too large.');
    const r = M.install({ name: g.options.name, source: g.source, overwrite: b.overwrite === true }); // refuses an existing file unless confirmed; the old one is moved to mods-removed
    return { ...r, build, path: path.join(M.paths.MODS, g.options.name + '.lua'), source: g.source };
  }

  // ---------------- snippets & history ----------------
  function snippetSave(b) {
    const s = loadStore(), name = typeof b.name === 'string' ? b.name.trim() : '';
    if (!name || name.length > 60 || /[\u0000-\u001f]/.test(name)) throw fail('Give the snippet a name (60 characters at most).');
    if (typeof b.code !== 'string' || !b.code.trim() || b.code.length > 16000) throw fail('The snippet is empty or too long.');
    const kind = b.kind === 'command' ? 'command' : 'lua', i = s.snippets.findIndex(x => x.name.toLowerCase() === name.toLowerCase());
    if (i < 0 && s.snippets.length >= 100) throw fail('At most 100 snippets. Delete some first.');
    const item = { name, kind, code: b.code };
    if (i >= 0) s.snippets[i] = item; else s.snippets.push(item);
    saveStore();
    return { snippets: s.snippets };
  }

  const need = b => (b && typeof b === 'object' ? b : {});
  const consoleView = M => ({ ...consoleState(), bridge: bridgeStatus(M), gameRunning: !!gameRunning(), snippets: loadStore().snippets, history: loadStore().history });

  return {
    async get(p, q) {
      if (!p.startsWith('/api/devtools/')) return undefined;
      const sub = p.slice('/api/devtools/'.length);
      const build = builds.normBuild(q.get('build'));
      if (sub === 'state') {
        const M = mgr(build);
        return { build, running: !!gameRunning(), settings: settings(), schema: schemaForClient(), defaults: DEFAULTS, console: consoleView(M), folder: M.paths.FORGE, reportsFolder: REPORTS, user: { scrubs: true } };
      }
      if (sub === 'log') return logGet(q);
      if (sub === 'crashes') return { crashes: crashList(mgr(build)) };
      if (sub === 'crash') { const f = crashFile(mgr(build), q.get('name')); const text = fs.readFileSync(f, 'utf8').slice(0, 300000); return { name: q.get('name'), parsed: parseCrash(text), text }; }
      if (sub === 'crash/export') {
        const f = crashFile(mgr(build), q.get('name')), text = fs.readFileSync(f, 'utf8').slice(0, 300000);
        return { __raw: true, type: 'text/plain; charset=utf-8', body: q.get('scrub') === '0' ? text : scrubber(settings().bundle.extraScrub)(text).text };
      }
      if (sub === 'console') return consoleView(mgr(build));
      if (sub === 'templates') return { templates: TEMPLATES.map(t => ({ id: t.id, title: t.title, blurb: t.blurb, fields: fieldsOf(t).map(f => ({ ...f, default: f.default !== undefined ? f.default : ({ name: t.defaults.name, description: t.defaults.description, author: settings().scaffold.author, version: settings().scaffold.version })[f.key] })) })) };
      if (sub === 'bundle/reports') return { reports: reportList(), folder: REPORTS };
      if (sub === 'bundle/file') return { __raw: true, type: 'application/zip', body: fs.readFileSync(reportFile(q.get('name'))) };
      return undefined;
    },

    async post(p, body) {
      if (!p.startsWith('/api/devtools/')) return undefined;
      const sub = p.slice('/api/devtools/'.length), b = need(body);
      switch (sub) {
        case 'settings': { // partial update: { section, values }
          const sec = b.section;
          if (!Object.hasOwn(SCHEMA, sec) || !b.values || typeof b.values !== 'object') throw fail('Unknown settings section.');
          const s = loadStore(), next = { ...(s.settings[sec] || {}) };
          for (const [k, v] of Object.entries(b.values)) {
            if (!Object.hasOwn(SCHEMA[sec], k)) throw fail('Unknown setting ' + k + '.');
            next[k] = checkValue(SCHEMA[sec][k], v, SCHEMA[sec][k].label);
          }
          s.settings[sec] = next; saveStore();
          return { settings: settings() };
        }
        case 'settings/reset': {
          const s = loadStore();
          if (b.section === undefined) s.settings = {};
          else if (Object.hasOwn(SCHEMA, b.section)) delete s.settings[b.section];
          else throw fail('Unknown settings section.');
          saveStore();
          return { settings: settings() };
        }
        case 'console/enable': {
          if (b.enabled === true) {
            if (b.acknowledged !== true) throw fail('Confirm the warning first.');
            consoleOn = { since: Date.now() };
          } else consoleOn = null;
          return consoleState();
        }
        case 'console/bridge': return setBridge(b);
        case 'console/run': return luaRun(b);
        case 'console/snippet': return snippetSave(b);
        case 'console/snippet/delete': { const s = loadStore(); s.snippets = s.snippets.filter(x => x.name !== b.name); saveStore(); return { snippets: s.snippets }; }
        case 'console/history/clear': { loadStore().history = []; saveStore(); return { history: [] }; }
        case 'crash/delete': { // moved aside, not erased
          refuseRunning('crash reports are in the game folder');
          const M = mgr(b.build), f = crashFile(M, b.name), dir = path.join(M.paths.FORGE, 'crash-removed');
          fs.mkdirSync(dir, { recursive: true });
          fs.renameSync(f, path.join(dir, `${stamp()}-${b.name}`));
          return { name: b.name, movedTo: 'ForgeMods/crash-removed' };
        }
        case 'scaffold/preview': return scaffoldGenerate(b);
        case 'scaffold/create': return scaffoldCreate(b);
        case 'bundle/preview': return bundlePreview(b);
        case 'bundle/create': return bundleCreate(b);
        case 'bundle/delete': { fs.unlinkSync(reportFile(b.name)); return { reports: reportList() }; }
        default: return undefined;
      }
    },
  };
};
module.exports.internals = { parseLogText, classify, parseCrash, TEMPLATES, GENERATORS, normalizeOptions, q, DEFAULTS, SCHEMA, checkValue };
