'use strict';
// Converts raw property bytes to JSON-friendly values and back.

const OBJECT_TYPES = new Set(['ObjectProperty', 'ComponentProperty', 'ClassProperty', 'InterfaceProperty']);

// Element types of the dynamic arrays (the file does not record them).
const ARRAYS = {
  PrimaryColorSets: 'color', SecondaryColorSets: 'color',
  FireInterval: 'float', ProjectileSpawnOffsets: 'vector', ProjectileRotOffsets: 'rotator',
  DroppedEquipmentTemplates: 'object',
  PlayerAbilityTemplates: 'object', PlayerAbilityTemplates_Competitive: 'object',
};
const STRIDE = { color: 16, float: 4, int: 4, object: 4, vector: 12, rotator: 12 };

const ENUMS = {
  EEquipmentType: ['EQT_WEAPON', 'EQT_ARMOR_TORSO', 'EQT_ARMOR_PANTS', 'EQT_ARMOR_BOOTS', 'EQT_ARMOR_GLOVES', 'EQT_FAMILIAR', 'EQT_ACCESSORY1', 'EQT_ACCESSORY2', 'EQT_ACCESSORY3', 'EQT_MASK'],
  EWeaponType: ['EWT_WEAPON_ANYONE', 'EWT_WEAPON_APPRENTICE', 'EWT_WEAPON_SQUIRE', 'EWT_WEAPON_INITIATE', 'EWT_WEAPON_RECRUIT', 'EWT_WEAPON_NONE'],
};

function encodeString(s) {
  if (!s) return Buffer.alloc(4);
  const wide = /[^\x00-\xff]/.test(s);
  const body = Buffer.from(s + '\0', wide ? 'utf16le' : 'latin1');
  const h = Buffer.alloc(4); h.writeInt32LE(wide ? -(s.length + 1) : body.length);
  return Buffer.concat([h, body]);
}

const floats = (b, at, n) => Array.from({ length: n }, (_, i) => +b.readFloatLE(at + i * 4).toPrecision(7));
const ints = (b, at, n) => Array.from({ length: n }, (_, i) => b.readInt32LE(at + i * 4));

function element(pkg, kind, b, at) {
  switch (kind) {
    case 'color': return floats(b, at, 4);
    case 'float': return floats(b, at, 1)[0];
    case 'int': return b.readInt32LE(at);
    case 'object': return pkg.path(b.readInt32LE(at));
    case 'vector': return floats(b, at, 3);
    case 'rotator': return ints(b, at, 3);
  }
}

// An array of tagged structs: count followed by that many property lists.
function structArray(pkg, raw) {
  const count = raw.readInt32LE(0);
  let p = 4;
  const items = [];
  if (count < 0 || count > 4096) return null;
  for (let i = 0; i < count; i++) {
    const r = pkg.readProps(raw, p);
    if (!r || !r.props.length) return null;
    items.push(r.props); p = r.end;
  }
  return p === raw.length ? items : null;
}

// -> {kind, value} ; kind 'struct' carries children, 'structs' carries items
/**
 * Decodes one property into something the editor shows. kind 'struct' carries children, 'structs' carries items.
 * @param {import('./upk').Package} pkg @param {{name: string, type: string, raw: Buffer, sub?: string}} prop
 * @returns {{kind: string, value: *, children?: Array, items?: Array, ref?: number, enum?: string, of?: string}}
 */
function decode(pkg, prop) {
  const b = prop.raw;
  const t = prop.type;
  if (t === 'IntProperty') return { kind: 'int', value: b.readInt32LE(0) };
  if (t === 'FloatProperty') return { kind: 'float', value: floats(b, 0, 1)[0] };
  if (t === 'BoolProperty') return { kind: 'bool', value: !!b[0] };
  if (t === 'StrProperty') {
    const n = b.readInt32LE(0);
    return { kind: 'string', value: n > 0 ? b.toString('latin1', 4, 3 + n) : n < 0 ? b.toString('utf16le', 4, b.length - 2) : '' };
  }
  if (t === 'NameProperty') return { kind: 'name', value: pkg.fname(b.readInt32LE(0), b.readInt32LE(4)) };
  if (t === 'ByteProperty') {
    if (b.length === 1) return { kind: 'byte', value: b[0] };
    return { kind: 'enum', value: pkg.fname(b.readInt32LE(0), b.readInt32LE(4)), enum: prop.sub };
  }
  if (OBJECT_TYPES.has(t)) return { kind: 'object', value: pkg.path(b.readInt32LE(0)), ref: b.readInt32LE(0) };
  if (t === 'StructProperty') {
    if (prop.sub === 'LinearColor' && b.length === 16) return { kind: 'color', value: floats(b, 0, 4) };
    if (prop.sub === 'Color' && b.length === 4) return { kind: 'rgba8', value: [b[2], b[1], b[0], b[3]] };
    if (prop.sub === 'Vector' && b.length === 12) return { kind: 'vector', value: floats(b, 0, 3) };
    if (prop.sub === 'Rotator' && b.length === 12) return { kind: 'rotator', value: ints(b, 0, 3) };
    const r = pkg.readProps(b, 0);
    if (r && r.end === b.length) return { kind: 'struct', children: r.props };
  }
  if (t === 'ArrayProperty' && b.length >= 4) {
    const count = b.readInt32LE(0), kind = ARRAYS[prop.name];
    if (kind && 4 + count * STRIDE[kind] === b.length)
      return { kind: 'array', of: kind, value: Array.from({ length: count }, (_, i) => element(pkg, kind, b, 4 + i * STRIDE[kind])) };
    if (count > 0) { const items = structArray(pkg, b); if (items) return { kind: 'structs', items }; }
  }
  return { kind: 'raw', value: `${b.length} bytes` };
}

function num(v) {
  if (typeof v === 'string' ? !v.trim() : typeof v !== 'number') throw new Error('Not a number: ' + v);
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error('Not a number: ' + v);
  return n;
}
// a value that still fits a 32-bit float
function float(v) {
  const n = num(v);
  if (!Number.isFinite(Math.fround(n))) throw new Error('Number too large: ' + v);
  return n;
}
function byte(v) {
  const n = num(v);
  if (!Number.isInteger(n) || n < 0 || n > 255) throw new Error('Must be a whole number from 0 to 255: ' + v);
  return n;
}

// Object references must keep their kind: a mesh stays a mesh of the same type, a projectile a projectile.
const family = c => /^(Material|MaterialInstance\w*)$/.test(c) ? 'material' : /Projectile/.test(c) ? 'projectile'
  : /^Texture/.test(c) ? 'texture' : c.split('_')[0];
function compatible(pkg, oldRef, newRef) {
  if (!oldRef || !newRef) return true;
  const a = pkg.className(oldRef), b = pkg.className(newRef);
  if (a !== b && family(a) !== family(b)) throw new Error(`${pkg.path(newRef)} is a ${b}; this needs a ${a}`);
  return true;
}

function objectRef(pkg, path) {
  if (!path) return 0;
  const ref = pkg.findPath(path);
  if (!ref) throw new Error('Unknown object ' + path);
  return ref;
}

function writeElement(pkg, kind, b, at, v) {
  if ((kind === 'color' || kind === 'vector' || kind === 'rotator') && !Array.isArray(v)) throw new Error('Expected a list of numbers');
  if (kind === 'color' || kind === 'vector') for (let i = 0; i < STRIDE[kind] / 4; i++) b.writeFloatLE(float(v[i]), at + i * 4);
  else if (kind === 'rotator') for (let i = 0; i < 3; i++) b.writeInt32LE(num(v[i]) | 0, at + i * 4);
  else if (kind === 'float') b.writeFloatLE(float(v), at);
  else if (kind === 'int') b.writeInt32LE(num(v) | 0, at);
  else if (kind === 'object') b.writeInt32LE(objectRef(pkg, v), at);
}

// New raw bytes for `prop` holding `value`.
/**
 * Encodes an edited value back to property bytes (the inverse of decode). Throws an Error with a plain message for values that do not fit.
 * @param {import('./upk').Package} pkg @param {object} prop @param {*} value @returns {Buffer}
 */
function encode(pkg, prop, value) {
  const d = decode(pkg, prop);
  const buf = n => Buffer.alloc(n);
  let b;
  switch (d.kind) {
    case 'int': b = buf(4); b.writeInt32LE(Math.max(-2147483648, Math.min(2147483647, Math.round(num(value))))); return b;
    case 'float': b = buf(4); b.writeFloatLE(float(value)); return b;
    case 'bool': return Buffer.from([value ? 1 : 0]);
    case 'byte': return Buffer.from([byte(value)]);
    case 'string':
      if (typeof value !== 'string' && typeof value !== 'number') throw new Error('Expected text');
      return encodeString(String(value));
    case 'name': return pkg.nameBytes(String(value));
    case 'enum': {
      // only values of this enum; anything else is an out-of-range byte to the game
      const list = ENUMS[d.enum];
      if (list?.length && !list.includes(String(value))) throw new Error(`${value} is not a value of ${d.enum}`);
      return pkg.nameBytes(String(value));
    }
    case 'object': {
      const ref = objectRef(pkg, value);
      compatible(pkg, d.ref, ref);
      b = buf(4); b.writeInt32LE(ref); return b;
    }
    case 'color': case 'vector': case 'rotator': b = buf(STRIDE[d.kind]); writeElement(pkg, d.kind, b, 0, value); return b;
    case 'rgba8':
      if (!Array.isArray(value) || value.length < 4) throw new Error('Expected four numbers');
      return Buffer.from([value[2], value[1], value[0], value[3]].map(byte));
    case 'array': {
      if (!Array.isArray(value) || value.length > 4096) throw new Error('Expected a list');
      const s = STRIDE[d.of];
      if (d.of === 'object' && d.value.length) {
        const first = pkg.findPath(d.value.find(Boolean) || '');
        value.forEach(v => compatible(pkg, first, objectRef(pkg, v)));
      }
      b = buf(4 + value.length * s); b.writeInt32LE(value.length);
      value.forEach((v, i) => writeElement(pkg, d.of, b, 4 + i * s, v));
      return b;
    }
  }
  throw new Error(`"${prop.name}" cannot be edited directly`);
}

// A fresh zero-valued property, used when adding one the item inherits.
function blank(pkg, spec, index) {
  const prop = {
    name: spec.name, type: spec.type, index, sub: spec.sub,
    nameRaw: pkg.nameBytes(spec.name), typeRaw: pkg.nameBytes(spec.type),
    subRaw: spec.sub ? pkg.nameBytes(spec.sub) : undefined,
  };
  const t = spec.type;
  if (index > (spec.maxIndex || 0)) throw new Error(`${spec.name} has no element ${index}`);
  const size = t === 'BoolProperty' ? 1 : t === 'NameProperty' ? 8 : t === 'StructProperty'
    ? ({ LinearColor: 16, Vector: 12, Rotator: 12, Color: 4 })[spec.sub] : t === 'ByteProperty' ? (spec.sub === 'None' ? 1 : 8) : 4;
  if (!size) throw new Error('Cannot add ' + spec.name);
  prop.raw = Buffer.alloc(size);
  if (t === 'ByteProperty' && size === 8) prop.raw = pkg.nameBytes((ENUMS[spec.sub] || [])[0] || 'None');
  if (t === 'NameProperty') prop.raw = pkg.nameBytes('None');
  return prop;
}

/*
 * Applies one edit to a property list (mutates it).
 * edit.path = [[name, index], ...]; for arrays of structs a number selects the element.
 */
function applyEdit(pkg, props, path, value, spec) {
  const [step, ...rest] = path;
  const [name, index] = step;
  let prop = props.find(p => p.name === name && p.index === index);
  if (!prop) {
    if (rest.length || !spec) throw new Error('Missing property ' + name);
    prop = blank(pkg, spec, index);
    props.push(prop);
  }
  const copy = () => { const i = props.indexOf(prop); props[i] = prop = { ...prop }; };
  copy();
  if (!rest.length) { prop.raw = encode(pkg, prop, value); return; }
  const d = decode(pkg, prop);
  if (d.kind === 'struct') {
    applyEdit(pkg, d.children, rest, value);
    prop.raw = pkg.writeProps(d.children);
  } else if (d.kind === 'structs' && typeof rest[0] === 'number') {
    if (!d.items[rest[0]]) throw new Error(`${name} has no entry ${rest[0] + 1}`);
    applyEdit(pkg, d.items[rest[0]], rest.slice(1), value);
    const h = Buffer.alloc(4); h.writeInt32LE(d.items.length);
    prop.raw = Buffer.concat([h, ...d.items.map(x => pkg.writeProps(x))]);
  } else throw new Error('Cannot edit inside ' + name);
}

module.exports = { decode, encode, applyEdit, ARRAYS, ENUMS };
