'use strict';
// MaterialInstanceConstant (MIC) generation over a STOCK parent material.
//
// Why a MIC and not a new Material: a cooked Material export carries a compiled FMaterialResource whose shaders live in the
// cooked shader caches (Startup_INT / package ShaderCache). We cannot compile HLSL shaders offline, so a new Material would
// have no shaders. A MIC with bHasStaticPermutationResource absent (= no static switches overridden) renders with the PARENT's
// compiled resource and only feeds new texture / scalar / vector parameter values to it, so it needs no shaders of its own.
// Stock proof: 249 of the 2,501 MICs in Startup_INT have exactly this form (head + 4 property arrays/guids, empty native tail).
//
// Layout of such a MIC export (measured, research/assets/02-texture-material.md):
//   int32 head | TextureParameterValues[] | ScalarParameterValues[] | VectorParameterValues[] | Parent | ReferencedTextureGuids |
//   ParentLightingGuid | (LastModifiedParentGUID) | LightingGuid | (ModificationGUID) | None      (native tail: 0 bytes)
//   each array element is its own tagged property list: ParameterName (NameProperty), ParameterValue, ExpressionGUID (Guid), None.

const crypto = require('crypto');

const MIC_FLAGS = 0x000F000500000000n;

// Stock parents, with the facts that were read out of Startup_INT.upk (see the research doc). `proven` = rendering result known.
const PARENTS = {
  // EngineMaterials.EmissiveTexturedMaterial: MLM_Unlit opaque, EmissiveColor = TextureSampleParameter2D "Texture". No static params,
  // no usage flags set (valid on StaticMeshComponents), size 528 bytes. Full-bright, independent of any light in the level.
  unlit: {
    path: 'EngineMaterials.EmissiveTexturedMaterial',
    chain: [{ name: 'EngineMaterials', pkg: 'Core', cls: 'Package' }, { name: 'EmissiveTexturedMaterial', pkg: 'Engine', cls: 'Material' }],
    lightingGuid: 'd3f90f4d29f6f645ac8adb10a04ef3d2',
    textures: { Texture: '2f819d1bfcde4048bb0dfdaea717f761' },
    scalars: {}, vectors: {},
    lit: false, status: 'offline-verified; in-game render not yet seen',
  },
  // Base_Materials.StaticMeshes.StaticLit.SM_Opaque_Lit: the artists' lit static mesh master. 45 StaticSwitch params, ALL default false,
  // so with no static permutation the default permutation is used: DiffuseMap (+ default flat normal/spec). Tint / emissive tweakers
  // sit behind static switches, therefore they cannot be driven without a static permutation (which needs cooked shaders).
  lit: {
    path: 'Base_Materials.StaticMeshes.StaticLit.SM_Opaque_Lit',
    chain: [{ name: 'Base_Materials', pkg: 'Core', cls: 'Package' }, { name: 'StaticMeshes', pkg: 'Core', cls: 'Package' },
      { name: 'StaticLit', pkg: 'Core', cls: 'Package' }, { name: 'SM_Opaque_Lit', pkg: 'Engine', cls: 'Material' }],
    lightingGuid: 'b1f877ac9847914c85de962139fbd438',
    textures: { DiffuseMap: '34b90192b6b75f4996697809377f1ae5', NormalMap: '22695740db64694bb38035b8fa62f06e', MergeMap: '39e907fa0519804f85e04528d9648636' },
    scalars: {}, vectors: {},
    lit: true, status: 'HYPOTHESIS: default static permutation assumed; needs an in-game test (needs lights / lightmaps on the level)',
  },
};

const i32b = v => { const b = Buffer.alloc(4); b.writeInt32LE(v); return b; };
const f32b = v => { const b = Buffer.alloc(4); b.writeFloatLE(v); return b; };
const hex16 = h => { const b = Buffer.from(h, 'hex'); if (b.length !== 16) throw new Error('bad guid ' + h); return b; };

// Build an array property value: count + one property list per element
function arrayProp(pkg, name, elements) {
  const parts = [i32b(elements.length)];
  for (const el of elements) parts.push(pkg.writeProps(el));
  return pkg.mkProp(name, 'ArrayProperty', Buffer.concat(parts));
}

function paramElement(pkg, name, valueProp, guid) {
  const els = [pkg.mkProp('ParameterName', 'NameProperty', pkg.nameBytes(name)), valueProp];
  els.push(pkg.mkProp('ExpressionGUID', 'StructProperty', guid, 'Guid'));
  return els;
}

// Import (or reuse) the parent material and return its negative ref
function parentRef(pkg, parentKey) {
  const p = PARENTS[parentKey];
  if (!p) throw new Error('unknown parent ' + parentKey + ' (have: ' + Object.keys(PARENTS).join(', ') + ')');
  return pkg.ensureChain(p.chain);
}

// opts:
//   outer        package export ref (required)
//   name         export name
//   parent       'unlit' (default) | 'lit' | custom {path, chain, lightingGuid, textures:{name: guidHex}}
//   textures     { ParamName: textureRef }   (export ref > 0, or import ref < 0). For the stock parents the first/only one may also be given as `texture`.
//   scalars      { ParamName: number }, vectors { ParamName: [r,g,b,a] } (only meaningful if the parent has such parameters)
// Returns the MIC export ref.
function addMIC(pkg, opts) {
  const parent = typeof opts.parent === 'object' ? opts.parent : PARENTS[opts.parent || 'unlit'];
  if (!parent) throw new Error('unknown parent ' + opts.parent);
  const pr = typeof opts.parent === 'object' ? pkg.ensureChain(parent.chain) : parentRef(pkg, opts.parent || 'unlit');
  const texs = Object.assign({}, opts.textures || {});
  if (opts.texture) texs[Object.keys(parent.textures)[0]] = opts.texture;
  const props = [];
  const names = Object.keys(texs);
  if (names.length) {
    props.push(arrayProp(pkg, 'TextureParameterValues', names.map(n => {
      if (!parent.textures[n]) throw new Error(`parent ${parent.path} has no texture parameter "${n}" (have: ${Object.keys(parent.textures).join(', ')})`);
      return paramElement(pkg, n, pkg.mkProp('ParameterValue', 'ObjectProperty', i32b(texs[n])), hex16(parent.textures[n]));
    })));
  }
  const sc = Object.keys(opts.scalars || {});
  if (sc.length) props.push(arrayProp(pkg, 'ScalarParameterValues', sc.map(n => {
    if (!parent.scalars || !parent.scalars[n]) throw new Error(`parent ${parent.path} has no scalar parameter "${n}"`);
    return paramElement(pkg, n, pkg.mkProp('ParameterValue', 'FloatProperty', f32b(opts.scalars[n])), hex16(parent.scalars[n]));
  })));
  const vc = Object.keys(opts.vectors || {});
  if (vc.length) props.push(arrayProp(pkg, 'VectorParameterValues', vc.map(n => {
    if (!parent.vectors || !parent.vectors[n]) throw new Error(`parent ${parent.path} has no vector parameter "${n}"`);
    const c = opts.vectors[n], b = Buffer.alloc(16);
    for (let k = 0; k < 4; k++) b.writeFloatLE(c[k] === undefined ? 1 : c[k], k * 4);
    return paramElement(pkg, n, pkg.mkProp('ParameterValue', 'StructProperty', b, 'LinearColor'), hex16(parent.vectors[n]));
  })));
  props.push(pkg.mkProp('Parent', 'ObjectProperty', i32b(pr)));
  // one zero guid per referenced texture (what the cooker leaves behind in stock MICs)
  props.push(pkg.mkProp('ReferencedTextureGuids', 'ArrayProperty', Buffer.concat([i32b(names.length), Buffer.alloc(16 * names.length)])));
  props.push(pkg.mkProp('ParentLightingGuid', 'StructProperty', hex16(parent.lightingGuid), 'Guid'));
  props.push(pkg.mkProp('LightingGuid', 'StructProperty', opts.seed !== undefined ? crypto.createHash('md5').update(String(opts.seed) + '|' + opts.name + ':light').digest() : crypto.randomBytes(16), 'Guid'));
  const data = Buffer.concat([i32b(-1), pkg.writeProps(props)]);
  const cls = pkg.ensureChain([{ name: 'Engine', pkg: 'Core', cls: 'Package' }, { name: 'MaterialInstanceConstant', pkg: 'Core', cls: 'Class' }]);
  return pkg.addExport({ cls, sup: 0, outer: opts.outer, name: pkg.nameRef(opts.name), arch: 0, flags: MIC_FLAGS, eflags: 1, nets: [], guid: Buffer.alloc(16), pflags: 0 }, data);
}

// Read a MIC back: {parent: path, textures: {name: path}, scalars, vectors, tail}
function parseMIC(pkg, ref) {
  const o = pkg.parseObj(ref);
  if (!o) throw new Error('MIC does not parse');
  const out = { parent: '', textures: {}, scalars: {}, vectors: {}, tail: o.tail.length, props: o.props.map(p => p.name) };
  const nameOf = p => pkg.fname([p.raw.readInt32LE(0), p.raw.readInt32LE(4)]);
  for (const p of o.props) {
    if (p.name === 'Parent') out.parent = pkg.path(p.raw.readInt32LE(0));
    else if (/^(Texture|Scalar|Vector)ParameterValues$/.test(p.name)) {
      const n = p.raw.readInt32LE(0); let q = 4;
      for (let k = 0; k < n; k++) {
        const r = pkg.readProps(p.raw, q);
        if (!r) throw new Error('bad parameter element in ' + p.name);
        q = r.end;
        const pn = nameOf(r.props.find(x => x.name === 'ParameterName'));
        const pv = r.props.find(x => x.name === 'ParameterValue');
        if (p.name[0] === 'T') out.textures[pn] = pkg.path(pv.raw.readInt32LE(0));
        else if (p.name[0] === 'S') out.scalars[pn] = pv.raw.readFloatLE(0);
        else out.vectors[pn] = [0, 1, 2, 3].map(i => pv.raw.readFloatLE(i * 4));
      }
      if (q !== p.raw.length) throw new Error('trailing bytes in ' + p.name);
    }
  }
  return out;
}

// Parameter inventory of a Material in a loaded donor package (Startup_INT.upk through pkgmodel.Pkg): used to document / extend PARENTS
function listParameters(pkg, materialPath) {
  const mref = pkg.findPath(materialPath);
  if (!mref) throw new Error('material not found: ' + materialPath);
  const res = { path: materialPath, lightingGuid: null, textures: {}, scalars: {}, vectors: {}, staticSwitches: [], usage: {} };
  const mo = pkg.parseObj(mref);
  for (const p of mo.props) {
    if (p.name === 'LightingGuid') res.lightingGuid = p.raw.toString('hex');
    else if (p.type === 'BoolProperty' && /^bUsedWith|^TwoSided$/.test(p.name)) res.usage[p.name] = !!p.raw[0];
    else if (p.type === 'ByteProperty' && (p.name === 'BlendMode' || p.name === 'LightingModel')) res.usage[p.name] = pkg.fname([p.raw.readInt32LE(0), p.raw.readInt32LE(4)]);
  }
  for (let r = 1; r <= pkg.exports.length; r++) {
    if (pkg.exports[r - 1].outer !== mref) continue;
    const c = pkg.className(r);
    if (!/^MaterialExpression.*Parameter/.test(c)) continue;
    const o = pkg.parseObj(r);
    const pn = o.props.find(p => p.name === 'ParameterName'), g = o.props.find(p => p.name === 'ExpressionGUID');
    if (!pn) continue;
    const name = pkg.fname([pn.raw.readInt32LE(0), pn.raw.readInt32LE(4)]);
    const guid = g ? g.raw.toString('hex') : null;
    const dv = o.props.find(p => p.name === 'DefaultValue');
    if (/^MaterialExpressionTextureSampleParameter/.test(c)) { if (!res.textures[name]) res.textures[name] = guid; }
    else if (c === 'MaterialExpressionScalarParameter') res.scalars[name] = guid;
    else if (c === 'MaterialExpressionVectorParameter') res.vectors[name] = guid;
    else if (/^MaterialExpressionStatic/.test(c)) res.staticSwitches.push({ name, def: dv ? !!dv.raw[0] : false });
  }
  return res;
}

// Multiply an RGBA image by a colour (0..1 per channel) - the offline replacement for a tint parameter. Alpha untouched.
function tintImage(img, rgb) {
  const out = Buffer.from(img.rgba);
  for (let i = 0; i < out.length; i += 4) for (let c = 0; c < 3; c++) out[i + c] = Math.max(0, Math.min(255, Math.round(out[i + c] * rgb[c])));
  return { width: img.width, height: img.height, rgba: out };
}

module.exports = { PARENTS, addMIC, parseMIC, listParameters, tintImage, MIC_FLAGS };
