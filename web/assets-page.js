'use strict';
const T = (k, d, v) => Forge.t(k, d, v);
// Assets page: projects of OBJ meshes / PNG textures, live previews (software renderer, web/assets-render.js), checks, build, install policy.
// Server side: server/ext/assets-import.js, server/assetgen/pack.js. Guide: docs/custom-assets.md.
(function () {
  const $ = s => document.querySelector(s);
  const el = (tag, attrs, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== false && v !== undefined && v !== null) e.setAttribute(k, v === true ? '' : v); }
    for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
    return e;
  };
  const F = () => (window.Forge && window.Forge.loaded ? window.Forge : null);
  const toast = (m, bad) => { const f = F(); if (f) return f.toast(m, bad ? 'bad' : 'ok'); const t = $('#toast'); t.textContent = m; t.className = 'show' + (bad ? ' bad' : ''); clearTimeout(toast.t); toast.t = setTimeout(() => { t.className = ''; }, bad ? 7000 : 2600); };
  const whenForge = fn => { const F = (window.Forge = window.Forge || {}); if (!F.loaded && !F._q) { F._q = []; F.ready = f => { F._q.push(f); }; } F.ready(fn); }; // runs once the shared UI script (ui.js) is ready
  const ask = (message, o) => { if (!F()) return Promise.resolve(confirm(message)); const body = document.createElement('div'); body.style.whiteSpace = 'pre-line'; body.textContent = message; return F().confirm(Object.assign({ body }, o)); };
  const api = async (url, body) => {
    const r = await fetch(url, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({ error: T('assets.rt.the_tool_returned_something', 'The tool returned something unexpected (is it still running?)') }));
    if (!r.ok) throw new Error(j.error || T('assets.rt.request_failed', 'Request failed'));
    return j;
  };
  const fmtBytes = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
  const busy = on => { $('#veil').style.display = on ? 'flex' : 'none'; };

  let state = null, cur = '', proj = null, files = [], sel = null, check = null, build = null;
  let view = { yaw: 0.9, pitch: 0.45, zoom: 1 }, meshPrev = null, texPrev = null, texCache = new Map();
  let saveTimer = 0, prevTimer = 0, checkTimer = 0;

  // ------------------------------------------------------------------ loading
  async function loadState(keep) {
    state = await api('/api/assets/state');
    $('#lim').textContent = (state.limits.uploadBytes >> 20);
    const s = $('#projSel'); s.textContent = '';
    if (!state.projects.length) s.append(el('option', { value: '' }, T('assets.rt.no_projects_yet', '(no projects yet)')));
    for (const p of state.projects) s.append(el('option', { value: p.name }, p.name + (p.damaged ? ' (damaged)' : '') + (p.build ? '' : T('assets.rt.not_built', '  - not built'))));
    if (!keep || !state.projects.some(p => p.name === cur)) cur = state.projects[0] ? state.projects[0].name : '';
    s.value = cur;
    $('#status').textContent = state.gameRunning ? T('devtools.rt.game_running', 'Game running') : T('assets.rt.game_closed', 'Game closed');
    $('#status').className = 'pill' + (state.gameRunning ? ' live' : '');
    renderBuilds(); renderInstall();
    await loadProject();
  }
  async function loadProject() {
    if (!cur) { proj = null; files = []; sel = null; check = null; renderAll(); return; }
    const r = await api('/api/assets/project?name=' + encodeURIComponent(cur));
    proj = r.project; files = r.files; build = r.build;
    if (!sel || !find(sel)) sel = firstEntry();
    renderAll(); runCheck(0); preview(0);
  }
  const find = s => s && (proj[s.kind === 'texture' ? 'textures' : s.kind === 'material' ? 'materials' : 'meshes'] || []).find(x => x.name === s.name);
  const firstEntry = () => proj.meshes[0] ? { kind: 'mesh', name: proj.meshes[0].name } : proj.textures[0] ? { kind: 'texture', name: proj.textures[0].name } : proj.materials[0] ? { kind: 'material', name: proj.materials[0].name } : null;

  // ------------------------------------------------------------------ saving (every edit is saved a moment later, then checked and re-previewed)
  function touch() {
    clearTimeout(saveTimer);
    $('#status').textContent = T('assets.rt.saving', 'Saving…'); $('#status').className = 'pill dirty';
    saveTimer = setTimeout(async () => {
      try { await api('/api/assets/save', { name: cur, project: proj }); $('#status').textContent = T('workshop.rt.saved', 'Saved'); $('#status').className = 'pill live'; }
      catch (e) { toast(e.message, true); }
      runCheck(0); preview(0);
    }, 450);
  }
  function runCheck(delay) {
    clearTimeout(checkTimer);
    checkTimer = setTimeout(async () => {
      if (!cur) return;
      try { check = await api('/api/assets/check', { name: cur }); } catch (e) { check = { errors: [e.message], warnings: [], info: { meshes: {}, textures: {} } }; }
      renderChecks(); renderInsp();
    }, delay);
  }

  // ------------------------------------------------------------------ lists
  function renderAll() { renderLists(); renderInsp(); renderChecks(); renderSnippet(); }
  const EMPTY = { texture: T('assets.rt.no_textures_yet_drop', 'No textures yet. Drop a .png file on the page.'), material: T('assets.rt.no_materials_yet_add', 'No materials yet. Add one once you have a texture.'), mesh: T('assets.rt.no_meshes_yet_drop', 'No meshes yet. Drop an .obj file on the page.') };
  function listInto(box, kind, items, extra) {
    box.textContent = '';
    if (!items.length) box.append(el('div', { class: 'note', style: 'padding:6px 8px' }, EMPTY[kind]));
    for (const o of items) {
      const on = sel && sel.kind === kind && sel.name === o.name;
      box.append(el('div', { class: 'it' + (on ? ' sel' : ''), tabindex: 0, onclick: () => pick(kind, o.name), onkeydown: e => { if (e.key === 'Enter') pick(kind, o.name); } }, el('span', {}, o.name), el('small', {}, extra ? extra(o) : '')));
    }
  }
  function renderLists() {
    if (!proj) for (const id of ['lTex', 'lMat', 'lMesh', 'lFiles']) { const b = $('#' + id); b.textContent = ''; b.append(el('div', { class: 'note', style: 'padding:6px 8px' }, T('assets.rt.create_a_project_first', 'Create a project first.'))); }
    else {
      listInto($('#lTex'), 'texture', proj.textures, t => { const i = check && check.info.textures[t.name]; return i ? `${i.width}x${i.height}` : ''; });
      listInto($('#lMat'), 'material', proj.materials, m => m.texture);
      listInto($('#lMesh'), 'mesh', proj.meshes, m => { const i = check && check.info.meshes[m.name]; return i ? `${i.triangles} tris` : ''; });
      const box = $('#lFiles'); box.textContent = '';
      if (!files.length) box.append(el('div', { class: 'note', style: 'padding:6px 8px' }, T('assets.rt.imported_source_files_show', 'Imported source files show up here.')));
      for (const f of files) box.append(el('div', { class: 'it' }, el('span', {}, f.name), el('small', {}, fmtBytes(f.bytes)), el('button', { class: 'ghost', title: T('assets.rt.remove_this_source_file', 'Remove this source file (only when no entry uses it)'), style: 'padding:0 6px', onclick: async () => { try { const r = await api('/api/assets/remove-file', { project: cur, file: f.name }); files = r.files; renderLists(); } catch (e) { toast(e.message, true); } } }, '×')));
    }
    $('#buildBtn').disabled = !proj || !(proj.textures.length || proj.meshes.length);
    $('#buildBtn').title = $('#buildBtn').disabled ? T('assets.rt.add_a_texture_or', 'Add a texture or a mesh first') : T('assets.rt.build_the_asset_package', 'Build the asset package (Ctrl+Enter)');
    $('#delProj').disabled = !proj;
    renderStageEmpty();
  }
  // empty stage: a friendly next step instead of a black rectangle
  function renderStageEmpty() {
    const box = $('#stageEmpty'); if (!box) return;
    const f = F(); const none = !proj || !(proj.textures.length || proj.meshes.length);
    box.hidden = !none; box.textContent = '';
    if (!none || !f) return;
    box.append(f.empty(proj
      ? { icon: 'gem', title: T('assets.rt.drop_your_first_mesh', 'Drop your first mesh or texture'), text: T('assets.rt.use_a_obj_file', 'Use a .obj file for a 3D model and a .png for its colours. Everything you add is previewed here.'), actions: [{ label: T('assets.rt.choose_files', 'Choose files'), primary: true, onClick: () => $('#pick').click() }] }
      : { icon: 'anvil', title: T('assets.rt.start_an_asset_project', 'Start an asset project'), text: T('assets.rt.a_project_holds_your', 'A project holds your own meshes and textures and builds them into one package for the level editor.'), actions: [{ label: T('assets.rt.name_a_project', 'Name a project'), primary: true, onClick: () => $('#newName').focus() }] }));
  }
  function pick(kind, name) { sel = { kind, name }; renderLists(); renderInsp(); renderSnippet(); preview(0); }

  // ------------------------------------------------------------------ inspector
  const fld = (label, input, full) => [el('label', {}, label), full ? el('div', { class: 'full' }, input) : input];
  const inp = (type, value, on, attrs) => { const i = el('input', { type, ...attrs }); if (type === 'checkbox') i.checked = !!value; else i.value = value === undefined ? '' : value; i.addEventListener(type === 'checkbox' || type === 'number' ? 'change' : 'change', () => on(type === 'checkbox' ? i.checked : i.value)); return i; };
  const selectEl = (opts, value, on) => { const s = el('select', {}, opts.map(o => { const [v, l] = Array.isArray(o) ? o : [o, o]; return el('option', { value: v }, l); })); s.value = value; s.addEventListener('change', () => on(s.value)); return s; };
  function renderInsp() {
    const box = $('#insp'); box.textContent = '';
    const o = proj && sel && find(sel);
    $('#inspTitle').textContent = o ? `${sel.kind[0].toUpperCase() + sel.kind.slice(1)}: ${o.name}` : T('play.options', 'Options');
    if (!o) { box.append(el('div', { class: 'note full' }, proj ? T('assets.rt.select_a_texture_material', 'Select a texture, material or mesh, or drop files on the left.') : T('assets.rt.create_a_project_first', 'Create a project first.'))); return; }
    const set = (k, v) => { o[k] = v; touch(); };
    const num = (k, min, max, step) => inp('number', o[k], v => set(k, v === '' ? undefined : +v), { min, max, step });
    const rename = v => {
      const old = o.name; v = v.trim();
      if (!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(v)) { toast(T('assets.rt.names_start_with_a', 'Names start with a letter and use letters, digits and _ (up to 40).'), true); return renderInsp(); }
      if ([...proj.textures, ...proj.materials, ...proj.meshes].some(x => x !== o && x.name.toLowerCase() === v.toLowerCase())) { toast(T('assets.rt.another_object_already_has', 'Another object already has that name.'), true); return renderInsp(); }
      o.name = v; sel.name = v;
      if (sel.kind === 'texture') proj.materials.forEach(m => { if (m.texture === old) m.texture = v; });
      if (sel.kind === 'material') proj.meshes.forEach(m => { for (const k of Object.keys(m.materials || {})) if (m.materials[k] === old) m.materials[k] = v; });
      touch(); renderLists(); renderSnippet();
    };
    box.append(...fld(T('builds.rt.name', 'Name'), inp('text', o.name, rename, { maxlength: 40 })));
    if (sel.kind === 'texture') {
      const info = check && check.info.textures[o.name];
      box.append(...fld(T('assets.rt.source', 'Source'), el('span', { class: 'note' }, o.file + (info ? `  (${info.width}x${info.height})` : ''))));
      box.append(...fld(T('assets.rt.purpose', 'Purpose'), selectEl([['color', T('assets.rt.colour_diffuse', 'Colour (diffuse)')], ['normal', T('assets.rt.normal_map', 'Normal map')], ['grey', T('assets.rt.greyscale_mask', 'Greyscale mask')], ['ui', T('assets.rt.ui_icon', 'UI / icon')]], o.kind || 'color', v => { o.kind = v; if (v === 'normal' || v === 'grey') o.srgb = false; touch(); renderInsp(); })));
      box.append(...fld(T('assets.rt.compression', 'Compression'), selectEl([['auto', T('assets.rt.automatic_dxt1_dxt5_with', 'Automatic (DXT1, DXT5 with alpha)')], ['PF_DXT1', T('assets.rt.dxt1_smallest', 'DXT1 (smallest)')], ['PF_DXT5', T('assets.rt.dxt5_smooth_alpha', 'DXT5 (smooth alpha)')], ['PF_A8R8G8B8', T('assets.rt.uncompressed_32_bit', 'Uncompressed 32-bit')], ['PF_G8', T('assets.rt.greyscale_8_bit', 'Greyscale 8-bit')]], o.format || 'auto', v => set('format', v))));
      box.append(...fld(T('assets.rt.largest_side', 'Largest side'), selectEl([256, 512, 1024, 2048, 4096].map(String), String(o.maxSize || 2048), v => set('maxSize', +v))));
      box.append(...fld(T('assets.rt.odd_sizes', 'Odd sizes'), selectEl([['stretch', T('assets.rt.stretch_to_nearest_power', 'Stretch to nearest power of 2')], ['down', T('assets.rt.shrink_to_power_of', 'Shrink to power of 2')], ['up', T('assets.rt.enlarge_to_power_of', 'Enlarge to power of 2')]], o.npot || 'stretch', v => set('npot', v))));
      box.append(...fld(T('assets.rt.mip_maps', 'Mip maps'), inp('checkbox', o.mips !== false, v => set('mips', v))));
      box.append(...fld(T('assets.rt.mip_filter', 'Mip filter'), selectEl(['box', 'triangle', 'lanczos'], o.mipFilter || 'box', v => set('mipFilter', v))));
      box.append(...fld(T('assets.rt.srgb', 'sRGB (gamma)'), inp('checkbox', o.srgb !== false, v => set('srgb', v))));
      const t = o.tint || [1, 1, 1];
      const tint = i => inp('number', t[i], v => { const n = (o.tint || [1, 1, 1]).slice(); n[i] = +v; o.tint = n; touch(); }, { min: 0, max: 4, step: 0.05 });
      box.append(el('label', {}, T('assets.rt.tint_r_g_b', 'Tint (R G B)')), el('div', { class: 'row2' }, tint(0), tint(1), tint(2)));
      box.append(el('div', { class: 'note full' }, T('assets.rt.the_tint_is_multiplied', 'The tint is multiplied into the pixels when the package is built (the game\'s materials cannot take a tint here). 1 1 1 = unchanged.')));
      box.append(el('div', { class: 'full row2' }, el('button', { onclick: () => removeEntry('textures') }, T('assets.rt.remove_texture', 'Remove texture'))));
    } else if (sel.kind === 'material') {
      box.append(...fld(T('assets.texture', 'Texture'), selectEl(proj.textures.map(t => t.name), o.texture, v => set('texture', v))));
      const parents = Object.entries(state.options.parents);
      box.append(...fld(T('assets.rt.shader', 'Shader'), selectEl(parents.map(([k, v]) => [k, k === 'unlit' ? T('assets.rt.unlit_full_bright_safest', 'Unlit (full-bright, safest)') : T('assets.rt.lit_uses_level_lights', 'Lit (uses level lights, unproven)')]), o.parent || 'unlit', v => { set('parent', v); renderInsp(); })));
      const par = state.options.parents[o.parent || 'unlit'];
      box.append(el('div', { class: 'note full' }, T('assets.rt.stock_parent_path_status', 'Stock parent: {path}. {status}', { path: par.path, status: par.status })));
      box.append(el('div', { class: 'full row2' }, el('button', { onclick: () => removeEntry('materials') }, T('assets.rt.remove_material', 'Remove material'))));
    } else {
      const info = check && check.info.meshes[o.name];
      box.append(...fld(T('assets.rt.source', 'Source'), el('span', { class: 'note' }, o.file + (info ? `  (${info.vertices} v, ${info.triangles} tris)` : ''))));
      const ax = typeof o.axes === 'string' ? o.axes : Array.isArray(o.axes) ? 'custom' : 'ue';
      box.append(...fld(T('assets.rt.axes', 'Axes'), selectEl([['ue', T('assets.rt.already_z_up_ue', 'Already Z up (UE / 3ds Max)')], ['z-up', T('assets.rt.blender_style_z_up', 'Blender-style Z up')], ['y-up', T('assets.rt.y_up_maya_unity', 'Y up (Maya, Unity-style)')], ['custom', T('assets.rt.custom', 'Custom…')]], ax, v => { if (v === 'custom') o.axes = ['-z', 'x', 'y']; else o.axes = v; touch(); renderInsp(); })));
      if (Array.isArray(o.axes)) box.append(...fld(T('assets.rt.custom_x_y_z', 'Custom (x,y,z)'), inp('text', o.axes.join(','), v => { const a = v.split(',').map(s => s.trim()); if (a.length === 3) { o.axes = a; touch(); } else toast(T('assets.rt.three_axes_like_z', 'Three axes like -z,x,y'), true); })));
      box.append(...fld(T('assets.rt.scale', 'Scale'), inp('text', Array.isArray(o.scale) ? o.scale.join(',') : (o.scale === undefined ? 1 : o.scale), v => { const a = v.split(',').map(Number); if (a.length === 1 && Number.isFinite(a[0]) && a[0]) o.scale = a[0]; else if (a.length === 3 && a.every(x => Number.isFinite(x) && x)) o.scale = a; else return toast(T('assets.rt.scale_one_number_or', 'Scale: one number, or three separated by commas'), true); touch(); })));
      box.append(el('div', { class: 'note full' }, T('assets.rt.one_unit_is_about', 'One unit is about 1 cm; a hero is roughly 180 units tall. The info line under the preview shows the size.')));
      box.append(...fld(T('assets.rt.flip_v_textures', 'Flip V (textures)'), inp('checkbox', o.flipV !== false, v => set('flipV', v))));
      box.append(...fld(T('assets.rt.split_by', 'Split by'), selectEl([['material', T('assets.rt.material_usemtl', 'Material (usemtl)')], ['group', T('assets.rt.group_g_o', 'Group (g / o)')], ['single', T('assets.rt.one_slot', 'One slot')]], o.by || 'material', v => { set('by', v); })));
      box.append(...fld(T('assets.rt.collision', 'Collision'), selectEl([['none', T('assets.rt.none_walk_through', 'None (walk through)')], ['box', T('assets.rt.box', 'Box')], ['hull', T('assets.rt.convex_hull', 'Convex hull')]], o.collision || 'box', v => set('collision', v))));
      box.append(...fld(T('assets.rt.smoothing_angle', 'Smoothing angle'), num('normalAngle', 0, 180, 5)));
      box.append(...fld(T('assets.rt.uv_precision', 'UV precision'), selectEl([['auto', T('backups.rt.kind_auto', 'Automatic')], ['half', T('assets.rt.half_smaller', 'Half (smaller)')], ['full', T('assets.rt.full_accurate', 'Full (accurate)')]], o.uv || 'auto', v => set('uv', v))));
      box.append(...fld(T('assets.rt.lightmap_size', 'Lightmap size'), num('lightMapResolution', 0, 1024, 16)));
      const slots = info ? info.slots : [];
      box.append(el('div', { class: 'full note', style: 'margin-top:4px' }, slots.length ? T('assets.rt.material_slots_what_each', 'Material slots (what each part of the OBJ uses):') : T('assets.rt.no_slots_yet_fix', 'No slots yet (fix the checks below).')));
      const dl = el('datalist', { id: 'matNames' }, [...proj.materials.map(m => m.name), 'JordansGameplay_Assets.Materials.Magic_ForgeStone_Mat', 'JordansGameplay_Assets.Materials.Magic_ForgeWood_Mat', 'EngineMaterials.DefaultMaterial'].map(v => el('option', { value: v })));
      box.append(dl);
      for (const s of slots) box.append(...fld(s, inp('text', (o.materials || {})[s] || '', v => { o.materials = o.materials || {}; if (v.trim()) o.materials[s] = v.trim(); else delete o.materials[s]; touch(); }, { list: 'matNames', placeholder: 'automatic' })));
      if (slots.length) box.append(el('div', { class: 'note full' }, T('assets.rt.type_a_project_material', 'Type a project material name or a stock material path. Empty = a project material with the slot\'s name, else the plain grey default.')));
      box.append(el('div', { class: 'full row2' }, el('button', { onclick: () => removeEntry('meshes') }, T('assets.rt.remove_mesh', 'Remove mesh'))));
    }
  }
  function removeEntry(list) {
    const o = find(sel);
    if (list === 'textures' && proj.materials.some(m => m.texture === o.name)) return toast(T('assets.rt.material_name_uses_this', 'Material "{name}" uses this texture; remove the material first.', { name: proj.materials.find(m => m.texture === o.name).name }), true);
    if (list === 'materials' && proj.meshes.some(m => Object.values(m.materials || {}).includes(o.name))) return toast(T('assets.rt.a_mesh_slot_uses', 'A mesh slot uses this material; change that slot first.'), true);
    proj[list] = proj[list].filter(x => x !== o); sel = firstEntry(); touch(); renderAll(); preview(0);
  }
  function renderChecks() {
    const box = $('#checks'); box.textContent = '';
    if (!check) { box.textContent = T('assets.nothing_to_check_yet', 'Nothing to check yet.'); return; }
    for (const e of check.errors) box.append(el('div', { class: 'msg err' }, e));
    for (const w of check.warnings) box.append(el('div', { class: 'msg warn', style: 'margin-top:4px' }, w));
    if (!check.errors.length) box.append(el('div', { class: 'msg ok', style: 'margin-top:4px' }, check.warnings.length ? T('assets.rt.ready_to_build_see', 'Ready to build (see the notes above).') : T('assets.rt.ready_to_build', 'Ready to build.')));
    renderLists();
  }
  function renderSnippet() {
    const pre = $('#snip');
    const o = proj && sel && sel.kind === 'mesh' && find(sel);
    if (!o) { pre.textContent = T('assets.rt.select_a_mesh', 'Select a mesh.'); return; }
    const stem = (proj.package || 'FG_Assets_' + proj.name);
    pre.textContent = `"assets": ["${proj.name}"],\n"props": [ { "mesh": "${stem}.${o.name}", "pos": [0, 0], "scale": 1, "yaw": 0 } ]`;
  }

  // ------------------------------------------------------------------ previews
  async function fetchTexture(t) {
    const key = JSON.stringify([cur, t]);
    if (texCache.has(key)) return texCache.get(key);
    const r = await api('/api/assets/preview/texture', { name: cur, texture: t });
    const img = new Image(); img.src = 'data:image/png;base64,' + r.view.png; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const out = { info: r, canvas: c, image: g.getImageData(0, 0, c.width, c.height) };
    if (texCache.size > 40) texCache.clear();
    texCache.set(key, out); return out;
  }
  const textureForSlot = (mesh, slot) => {
    const target = (mesh.materials || {})[slot] || slot;
    const mat = proj.materials.find(m => m.name === target) || proj.materials.find(m => m.texture === target);
    const tex = mat && proj.textures.find(t => t.name === mat.texture);
    return tex || null;
  };
  function preview(delay) {
    clearTimeout(prevTimer);
    prevTimer = setTimeout(async () => {
      if (!proj || !sel) { $('#info').textContent = T('assets.add_an_obj_or', 'Add an OBJ or PNG to start.'); clearView(); return; }
      const o = find(sel);
      try {
        if (sel.kind === 'texture' || (sel.kind === 'material' && proj.textures.some(t => t.name === o.texture))) {
          const t = sel.kind === 'texture' ? o : proj.textures.find(x => x.name === o.texture);
          texPrev = await fetchTexture(t); showTab('tex'); drawTexture();
          const i = texPrev.info;
          $('#info').textContent = T('assets.rt.name_source_width_x', '{name}: source {width}x{height} → {w}x{h} {format}, {mips, plural, one {# mip level} other {# mip levels}}, {bytes} in the package{alpha}. The picture shows the compressed result.', { name: t.name, width: i.source.width, height: i.source.height, w: i.width, h: i.height, format: i.format.replace('PF_', ''), mips: i.mips, bytes: fmtBytes(i.bytes), alpha: i.hasAlpha ? T('assets.rt.has_alpha', ', has alpha') : '' });
        } else if (sel.kind === 'mesh') {
          meshPrev = await api('/api/assets/preview/mesh', { name: cur, mesh: o });
          meshPrev.tex = [];
          for (let k = 0; k < meshPrev.slots.length; k++) {
            const t = textureForSlot(o, meshPrev.slots[k]);
            if (t) { try { meshPrev.tex[k] = (await fetchTexture(t)).image; } catch { /* untextured */ } }
          }
          showTab('mesh'); drawMesh();
          const sz = [0, 1, 2].map(a => Math.round(meshPrev.max[a] - meshPrev.min[a]));
          $('#info').textContent = T('assets.rt.mesh_info', '{name}: {vertices, plural, one {# OBJ vertex} other {# OBJ vertices}}, {triangles, plural, one {# triangle} other {# triangles}}{preview}, {w} x {h} x {d} units, {uv}, {normals}. Drag to rotate, wheel to zoom.', { name: o.name, vertices: meshPrev.vertices, triangles: meshPrev.triangles, preview: meshPrev.decimated ? T('assets.rt.preview_shows', ' (preview shows {n})', { n: meshPrev.shown }) : '', w: sz[0], h: sz[1], d: sz[2], uv: meshPrev.hasUV ? T('assets.rt.uvs', 'UVs') : T('assets.rt.no_uvs', 'no UVs'), normals: meshPrev.hasNormals ? T('assets.rt.normals', 'normals') : T('assets.rt.normals_generated', 'normals generated') });
        } else clearView();
      } catch (e) { clearView(); $('#info').textContent = e.message; }
    }, delay);
  }
  function clearView() { const c = $('#cv'); const g = c.getContext('2d'); g.clearRect(0, 0, c.width, c.height); const t = $('#tcv'); t.getContext('2d').clearRect(0, 0, t.width, t.height); meshPrev = null; texPrev = null; }
  function showTab(w) { $('#tabMesh').classList.toggle('on', w === 'mesh'); $('#tabTex').classList.toggle('on', w === 'tex'); $('#cv').style.display = w === 'mesh' ? 'block' : 'none'; $('#tcv').style.display = w === 'tex' ? 'block' : 'none'; $('#meshOpts').style.display = w === 'mesh' ? '' : 'none'; $('#texOpts').style.display = w === 'tex' ? '' : 'none'; }
  function drawMesh() {
    const cv = $('#cv'), box = $('#view');
    const W = Math.min(900, Math.max(160, Math.round(box.clientWidth))), H = Math.max(120, Math.round(W * box.clientHeight / Math.max(1, box.clientWidth)));
    cv.width = W; cv.height = H;
    if (!meshPrev) return;
    const r = AssetRender.render(meshPrev, { width: W, height: H, yaw: view.yaw, pitch: view.pitch, zoom: view.zoom, textures: $('#oTex').checked ? meshPrev.tex : null, wire: $('#oWire').checked, solidWire: $('#oWire').checked && $('#oTex').checked, backMark: $('#oBack').checked, box: $('#oBox').checked });
    cv.getContext('2d').putImageData(new ImageData(r.data, W, H), 0, 0);
    if ($('#oBack').checked && r.drawn && r.backFaces / r.drawn > 0.4) $('#info').textContent += T('assets.rt.most_faces_are_shown', '  Most faces are shown red: the mesh is probably inside out (try the other axes option, or a negative scale).');
  }
  function drawTexture() {
    const c = $('#tcv'); if (!texPrev) return;
    const src = texPrev.image, mode = $('#chan').value;
    c.width = src.width; c.height = src.height;
    const d = AssetRender.channelView(src.data, mode);
    c.getContext('2d').putImageData(new ImageData(d, src.width, src.height), 0, 0);
    const z = $('#zoom').value;
    const box = $('#view');
    if (z === 'fit') { c.style.width = '100%'; c.style.height = '100%'; c.style.objectFit = 'contain'; c.style.inset = '0'; c.style.imageRendering = 'auto'; c.parentElement.style.overflow = 'hidden'; }
    else { c.style.width = src.width * +z + 'px'; c.style.height = src.height * +z + 'px'; c.style.objectFit = ''; c.style.imageRendering = 'pixelated'; c.parentElement.style.overflow = 'auto'; }
  }

  // ------------------------------------------------------------------ builds / install
  function renderBuilds() {
    const box = $('#lBuilds'); box.textContent = '';
    const outs = state.outputs.filter(Boolean);
    if (!outs.length) box.append(el('div', { class: 'note', style: 'padding:4px 6px' }, T('assets.rt.no_packages_built_yet', 'No packages built yet.')));
    for (const b of outs) {
      const inst = state.install.installed.find(i => i.file === b.file);
      box.append(el('div', { class: 'it', style: 'flex-wrap:wrap' }, el('span', { title: b.objects.map(o => o.path).join('\n') }, b.file), el('small', {}, fmtBytes(b.bytes) + (inst ? ' · ' + T('assets.rt.installed', 'installed') : '')),
        el('a', { href: '/api/assets/download?file=' + encodeURIComponent(b.file), download: b.file, style: 'color:var(--blue);font-size:12px' }, T('devtools.rt.download', 'Download')),
        el('button', { class: 'ghost', style: 'padding:0 6px', disabled: !state.install.enabled || state.gameRunning || undefined, title: state.install.enabled ? (state.gameRunning ? T('history.rt.close_game_first', 'Close the game first') : T('assets.rt.copy_into_the_game', 'Copy into the game folder')) : T('assets.rt.install_is_off_see', 'Install is off (see below)'), onclick: () => doInstall(b.file, inst) }, inst ? T('assets.rt.remove_from_game', 'Remove from game') : T('workshop.rt.install', 'Install')),
        el('button', { class: 'ghost', style: 'padding:0 6px', title: T('assets.rt.delete_this_build', 'Delete this build'), onclick: async () => { if (!await ask(T('assets.rt.the_project_stays_you', 'The project stays; you can build it again.'), { title: T('assets.rt.delete_file_q', 'Delete {file}?', { file: b.file }), confirmLabel: T('assets.rt.delete_build', 'Delete build'), danger: true })) return; try { await api('/api/assets/builds/delete', { file: b.file }); await loadState(true); } catch (e) { toast(e.message, true); } } }, '×')));
    }
  }
  async function doInstall(file, inst) {
    try {
      if (inst) { await api('/api/assets/uninstall', { file }); toast(T('assets.rt.removed', 'Removed {file} from the game folder.', { file })); }
      else { const r = await api('/api/assets/install', { file }); toast(r.backup ? T('assets.rt.installed_to_backup', 'Installed to {to} (previous copy backed up)', { to: r.to }) : T('assets.rt.installed_to', 'Installed to {to}', { to: r.to })); }
      await loadState(true);
    } catch (e) { toast(e.message, true); }
  }
  function renderInstall() {
    const box = $('#install'); box.textContent = '';
    const i = state.install;
    box.append(el('div', {}, i.enabled ? T('assets.rt.experimental_install_is_on', 'Experimental install is ON: Install copies a built package into UDKGame\\CookedPCConsole (refused while the game runs, never replaces a file it did not install).') : i.reason));
    box.append(el('label', { style: 'display:block;margin:6px 0' }, el('input', { type: 'checkbox', id: 'expInst', checked: i.enabled, onchange: async e => { try { await api('/api/assets/config', { experimentalInstall: e.target.checked }); await loadState(true); } catch (er) { toast(er.message, true); } } }), T('assets.rt.enable_the_experimental_install', 'Enable the experimental Install button')));
    box.append(el('div', {}, T('assets.rt.manual_steps', 'Manual steps:')), el('ol', { style: 'margin:4px 0 0 18px' }, i.manual.map(s => el('li', {}, s))));
    box.append(el('details', { style: 'margin-top:6px' }, el('summary', {}, T('assets.rt.what_is_proven_and', 'What is proven and what is not')), el('ul', { style: 'margin:4px 0 0 18px' }, state.hypotheses.map(h => el('li', {}, h)))));
  }

  // ------------------------------------------------------------------ events
  async function addFiles(list) {
    const fl = [...list];
    if (!fl.length) return;
    busy(true);
    try {
      if (!cur) { const n = (fl[0].name.replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9_]/g, '_').replace(/^[^A-Za-z]+/, 'P_') || T('assets.project', 'Project')).slice(0, 32); await api('/api/assets/save', { name: n }); cur = n; await loadState(true); }
      for (const f of fl) {
        if (!/\.(png|obj)$/i.test(f.name)) { toast(T('assets.rt.name_only_obj_and', '"{name}": only .obj and .png files can be imported (convert other formats first).', { name: f.name }), true); continue; }
        if (f.size > state.limits.uploadBytes) { toast(T('assets.rt.name_is_size_the', '"{name}" is {size}; the limit is {v1} MB. Shrink it, or use tools/asset-cli.js pack init.', { name: f.name, size: fmtBytes(f.size), v1: state.limits.uploadBytes >> 20 }), true); continue; }
        const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result.split(',')[1]); r.onerror = () => rej(new Error(T('assets.rt.could_not_read', 'Could not read {name}', { name: f.name }))); r.readAsDataURL(f); });
        try {
          const r = await api('/api/assets/upload', { project: cur, file: f.name.replace(/[^A-Za-z0-9_. -]/g, '_'), data });
          proj = r.project; files = r.files;
          if (r.added[0]) sel = r.added[0];
          toast(r.replaced ? T('assets.rt.added_replaced', 'Added {name} (replaced the earlier copy)', { name: f.name }) : T('assets.rt.added_name', 'Added {name}', { name: f.name }));
        } catch (e) { toast(e.message, true); }
      }
      await loadState(true);
    } finally { busy(false); }
  }
  const drop = $('#drop');
  drop.addEventListener('click', () => $('#pick').click());
  drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#pick').click(); } });
  $('#pick').addEventListener('change', e => { addFiles(e.target.files); e.target.value = ''; });
  for (const t of [document.body]) {
    t.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
    t.addEventListener('dragleave', e => { if (e.target === document.body || !e.relatedTarget) drop.classList.remove('over'); });
    t.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); addFiles(e.dataTransfer.files); });
  }
  $('#projSel').addEventListener('change', e => { cur = e.target.value; sel = null; texCache.clear(); loadProject(); });
  $('#newBtn').addEventListener('click', async () => {
    const n = $('#newName').value.trim();
    try { await api('/api/assets/save', { name: n, overwrite: false }); $('#newName').value = ''; cur = n; sel = null; await loadState(true); toast(T('assets.rt.project_created_drop_obj', 'Project created. Drop OBJ / PNG files on the page.')); } catch (e) { toast(e.message, true); }
  });
  $('#delProj').addEventListener('click', async () => {
    if (!cur) return;
    if (!await ask(T('assets.rt.this_removes_its_source', 'This removes its source files and its built package. It cannot be undone.'), { title: T('assets.rt.delete_the_project_cur', 'Delete the project "{cur}"?', { cur }), confirmLabel: T('assets.rt.delete_project', 'Delete project'), danger: true })) return;
    try { await api('/api/assets/delete', { name: cur, confirm: cur }); cur = ''; sel = null; await loadState(false); toast(T('assets.rt.project_deleted', 'Project deleted.')); } catch (e) { toast(e.message, true); }
  });
  $('#addMat').addEventListener('click', () => {
    if (!proj) return; if (!proj.textures.length) return toast(T('assets.rt.add_a_png_texture', 'Add a PNG texture first.'), true);
    let n = 'Material', i = 1; const used = new Set([...proj.textures, ...proj.materials, ...proj.meshes].map(x => x.name.toLowerCase()));
    while (used.has((n + i).toLowerCase())) i++;
    proj.materials.push({ name: n + i, texture: proj.textures[0].name, parent: 'unlit' }); sel = { kind: 'material', name: n + i }; touch(); renderAll(); preview(0);
  });
  $('#tabMesh').addEventListener('click', () => { if (meshPrev) { showTab('mesh'); drawMesh(); } else { const m = proj && proj.meshes[0]; if (m) pick('mesh', m.name); } });
  $('#tabTex').addEventListener('click', () => { if (texPrev) { showTab('tex'); drawTexture(); } else { const t = proj && proj.textures[0]; if (t) pick('texture', t.name); } });
  for (const id of ['oTex', 'oWire', 'oBack', 'oBox']) $('#' + id).addEventListener('change', drawMesh);
  for (const id of ['chan', 'zoom']) $('#' + id).addEventListener('change', drawTexture);
  $('#reset').addEventListener('click', () => { view = { yaw: 0.9, pitch: 0.45, zoom: 1 }; drawMesh(); });
  const cv = $('#cv');
  let drag = null;
  cv.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY }; cv.setPointerCapture(e.pointerId); cv.style.cursor = 'grabbing'; });
  cv.addEventListener('pointermove', e => { if (!drag) return; view.yaw -= (e.clientX - drag.x) * 0.01; view.pitch = Math.max(-1.5, Math.min(1.5, view.pitch + (e.clientY - drag.y) * 0.01)); drag = { x: e.clientX, y: e.clientY }; drawMesh(); });
  cv.addEventListener('pointerup', () => { drag = null; cv.style.cursor = 'grab'; });
  cv.addEventListener('wheel', e => { e.preventDefault(); view.zoom = Math.max(0.3, Math.min(8, view.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1))); drawMesh(); }, { passive: false });
  cv.addEventListener('keydown', e => { const k = { ArrowLeft: [0.1, 0], ArrowRight: [-0.1, 0], ArrowUp: [0, -0.1], ArrowDown: [0, 0.1] }[e.key]; if (k) { e.preventDefault(); view.yaw += k[0]; view.pitch = Math.max(-1.5, Math.min(1.5, view.pitch + k[1])); drawMesh(); } });
  window.addEventListener('resize', () => { if ($('#cv').style.display !== 'none') drawMesh(); });
  $('#buildBtn').addEventListener('click', async () => {
    if (!proj) return;
    clearTimeout(saveTimer);
    busy(true); $('#buildOut').textContent = T('assets.rt.building', 'Building…');
    try {
      await api('/api/assets/save', { name: cur, project: proj });
      const r = await api('/api/assets/build', { name: cur, seed: $('#seedOn').checked ? cur : undefined });
      $('#buildOut').textContent = T('assets.rt.built_file_bytes_with', 'Built {file} ({bytes}) with {length} objects. Output: data/assets-out/. Objects: {join}', { file: r.build.file, bytes: fmtBytes(r.build.bytes), length: r.build.objects.length, join: r.build.objects.map(o => o.path).join(', ') });
      toast(T('assets.rt.package_built', 'Package built.')); await loadState(true);
    } catch (e) { $('#buildOut').textContent = ''; toast(e.message, true); $('#buildOut').append(el('div', { class: 'msg err' }, e.message)); }
    finally { busy(false); }
  });
  $('#chan').value = 'rgba';
  document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !$('#buildBtn').disabled) { e.preventDefault(); $('#buildBtn').click(); } });
  whenForge(f => {
    f.registerShortcut({ keys: ['Ctrl', 'Enter'], label: T('assets.rt.build_the_package', 'Build the package'), group: T('nav.assets.t', 'Assets') });
    f.registerCommand({ id: 'assets-build', title: T('assets.rt.assets_build_package', 'Assets: build package'), group: T('nav.assets.t', 'Assets'), keywords: 'package compile', run: () => { if (!$('#buildBtn').disabled) $('#buildBtn').click(); } });
    f.registerCommand({ id: 'assets-add', title: T('assets.rt.assets_add_obj_or', 'Assets: add OBJ or PNG files'), group: T('nav.assets.t', 'Assets'), keywords: T('assets.rt.import_mesh_texture', 'import mesh texture'), run: () => $('#pick').click() });
    if (!state) for (const id of ['lTex', 'lMat', 'lMesh']) f.skeleton.show($('#' + id), 'lines', 2);
    else renderStageEmpty();
  });
  loadState(false).catch(e => { $('#status').textContent = T('ui.error', 'Error'); toast(e.message, true); });
})();
