'use strict';
// Player and world rules kept in the game's ini file.
const fs = require('fs');
const safe = require('./safe');

// id, section, key, label, help
const RULES = [
  ['jump', 'UDKGame.main', 'JumpZMultiplier', 'Jump height', 'Multiplier. 3 gives moon jumps.'],
  ['dmg', 'UDKGame.DunDefPlayer', 'PlayerWeaponDamageMultiplier', 'Hero weapon damage', 'Multiplier on all hero weapon damage.'],
  ['loot', 'UDKGame.main', 'GlobalEquipmentQualityMultiplier', 'Loot quality', 'Higher means better drops.'],
  ['ehp', 'UDKGame.main', 'GlobalEnemyHealthMultiplier', 'Enemy health', ''],
  ['edmg', 'UDKGame.main', 'GlobalEnemyDamageMultiplier', 'Enemy damage', ''],
  ['ecount', 'UDKGame.main', 'MaxNumberOfEnemiesMultiplier', 'Enemy count', ''],
  ['thp', 'UDKGame.main', 'GlobalTowerHealthMultiplier', 'Defense health', ''],
  ['tdmg', 'UDKGame.main', 'GlobalTowerDamageMultiplier', 'Defense damage', ''],
  ['players', 'UDKGame.main', 'MaxPlayers', 'Players per game', 'Whole number.'],
  ['friendly', 'UDKGame.main', 'AllowFriendlyFire', 'Friendly fire', 'true or false'],
];
// None of the keys above is a config property in the game's script (Main.uc, DunDefPlayer.uc:
// flags have no CPF_Config; MaxPlayers is overwritten by Main.InitGame), so the game never
// reads them. They stay listed only so that values written by older versions can be put back.
const DEAD = new Set(RULES.map(r => r[0]));
const NO_EFFECT = 'This setting has no effect: Dungeon Defenders does not read it from the ini file.';

/**
 * Game rules kept in UDKDundef.ini, with the original value remembered so Restore can put it back.
 * Rules the game does not read are listed as "dead" and can only be cleared. Values are validated strings (check()).
 */
class Rules {
/** @param {string} ini path of UDKDundef.ini @param {string} store path of the tool's rules.json */
  constructor(ini, store) {
    this.ini = ini; this.store = store;
    const saved = safe.readJson(store, {});
    // wanted by the user (rules without effect are dropped)
    this.values = Object.fromEntries(Object.entries(saved.values || {}).filter(([id]) => !DEAD.has(id)));
    this.originals = saved.originals || {}; // what the game had before we wrote
  }
  save() { safe.write(this.store, JSON.stringify({ values: this.values, originals: this.originals }, null, 1)); }
  read() {
    const b = fs.readFileSync(this.ini);
    const wide = b[0] === 0xff && b[1] === 0xfe;
    return { wide, text: wide ? b.toString('utf16le', 2) : b.toString('latin1') };
  }
  // [start, end] of a key's value within its section
  locate(text, section, key) {
    const head = text.indexOf(`[${section}]`);
    if (head < 0) return null;
    const next = text.slice(head + 1).search(/^\[/m);
    const end = next < 0 ? text.length : head + 1 + next;
    const m = new RegExp(`^${key}=([^\\r\\n]*)`, 'm').exec(text.slice(head, end));
    if (!m) return null;
    const start = head + m.index + key.length + 1;
    return [start, start + m[1].length];
  }
/** Rules found in the ini: [{id, label, help, original, value, current, dead}]. Empty when the ini is missing. */
  list() {
    if (!fs.existsSync(this.ini)) return [];
    const { text } = this.read();
    return RULES.flatMap(([id, section, key, label, help]) => {
      const at = this.locate(text, section, key);
      if (!at) return [];
      const current = text.slice(...at);
      const original = this.originals[id] ?? current;
      // a rule without effect is only shown while an older version's value is still in the ini
      if (DEAD.has(id) && !(id in this.originals)) return [];
      return [{ id, label, help: DEAD.has(id) ? NO_EFFECT : help, original, value: this.values[id] ?? original, current, dead: DEAD.has(id) }];
    });
  }
/** Validates a value for a rule. @returns {string} the cleaned value @throws {Error} Unknown rule / Invalid value */
  check(id, value) {
    value = String(value).trim();
    if (!RULES.some(r => r[0] === id)) throw new Error('Unknown rule');
    if (id === 'friendly' ? !/^(true|false)$/i.test(value) : id === 'players' ? !/^[1-9]\d?$/.test(value) : !/^\d{1,6}(\.\d{1,4})?$/.test(value)) throw new Error('Invalid value: ' + value);
    return value;
  }
/** Sets (or with null, clears) the wanted value of one rule and saves. */
  set(id, value) {
    if (value === null) delete this.values[id];
    else {
      value = this.check(id, value);
      if (DEAD.has(id)) throw new Error(NO_EFFECT);
      this.values[id] = value;
    }
    this.save();
  }
  load(values) {
    // older mod files may carry rules without effect; those are ignored
    this.values = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, this.check(k, v)]).filter(([k]) => !DEAD.has(k)));
    this.save();
  }
  clear() { this.values = {}; this.save(); }
  changed() { return Object.keys(this.values).length; }
  // values an older version wrote that Apply or Restore will put back
  pending() { return Object.keys(this.originals).length; }
  write(wanted) {
    if (!fs.existsSync(this.ini) || !Object.keys(wanted).length) return;
    let { text, wide } = this.read();
    for (const [id, section, key] of RULES) {
      if (!(id in wanted)) continue;
      const at = this.locate(text, section, key);
      if (!at) continue;
      this.originals[id] ??= text.slice(...at);
      text = text.slice(0, at[0]) + wanted[id] + text.slice(at[1]);
    }
    this.save(); // originals must be on disk before the ini changes
    const backup = this.store.replace(/\.json$/, '.ini.backup');
    if (!fs.existsSync(backup)) safe.copy(this.ini, backup);
    safe.write(this.ini, wide ? Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]) : Buffer.from(text, 'latin1'));
  }
  // Rules no longer wanted go back to their original value.
/** Writes wanted values into the ini and puts back the rest (called by Apply). */
  install() {
    this.write({ ...this.originals, ...this.values });
    for (const id of Object.keys(this.originals)) if (!(id in this.values)) delete this.originals[id];
    this.save();
  }
  restore() {
    this.write({ ...this.originals });
    this.originals = {};
    this.save();
  }
}

module.exports = { Rules };
