'use strict';
// Small WebGL2 model viewer.
class Viewer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = this.gl = canvas.getContext('webgl2', { antialias: true, alpha: true });
    this.opts = { spin: true, tint: true, wire: false };
    this.primary = [1, 1, 1]; this.secondary = [1, 1, 1]; this.third = [1, 1, 1]; this.hero = false; this.scale = 1;
    this.textures = new Map();
    this.parts = [];
    if (!gl) return;
    const vs = `#version 300 es
    in vec3 p; in vec3 n; in vec2 uv; uniform mat4 proj, view, model; out vec3 vN, vP; out vec2 vUv;
    void main(){ vec4 w=model*vec4(p,1.); vN=mat3(model)*n; vUv=uv; vec4 e=view*w; vP=e.xyz; gl_Position=proj*e; vN=mat3(view)*vN; }`;
    const fs = `#version 300 es
    precision highp float;
    in vec3 vN, vP; in vec2 vUv; out vec4 o;
    uniform sampler2D map, mask; uniform bool hasMap, hasMask, tinting, flatLine, hero; uniform vec3 c1, c2, c3;
    void main(){
      if(flatLine){ o=vec4(.91,.71,.33,.55); return; }
      vec4 t = hasMap ? texture(map,vUv) : vec4(.62,.64,.7,1.);
      vec3 base = t.rgb;
      vec3 glow=vec3(0.);
      if(tinting){
        if(hasMask){
          vec3 m=texture(mask,vUv).rgb;
          // heroes: green = primary, red and blue = the two secondaries
          vec3 add = hero ? c1*m.g + c2*m.r + c3*m.b : c1*m.r + c2*m.g;
          base+=(1.-base)*clamp(add*1.4,0.,1.);
          float hi=max(add.r,max(add.g,add.b)); if(hi>1.) glow=max(add,0.)/hi*min((hi-1.)*.2,.85);
        }
        else { base*=mix(vec3(1.),clamp(c1,0.,1.),.65); float hi=max(c1.r,max(c1.g,c1.b)); if(hi>1.) glow=max(c1,0.)/hi*min((hi-1.)*.1,.45); }
      }
      vec3 n=normalize(vN); if(!gl_FrontFacing) n=-n;
      vec3 v=normalize(-vP);
      float key=max(dot(n,normalize(vec3(.5,.7,.6))),0.), fill=max(dot(n,normalize(vec3(-.7,.1,.4))),0.);
      float rim=pow(1.-max(dot(n,v),0.),3.);
      vec3 c=base*(.42+key*.85+fill*vec3(.2,.28,.45)) + rim*vec3(.25,.4,.75)*.5 + glow;
      o=vec4(c,1.);
    }`;
    const shader = (type, src) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s));
      return s;
    };
    const prog = this.prog = gl.createProgram();
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, vs)); gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, fs));
    ['p', 'n', 'uv'].forEach((a, i) => gl.bindAttribLocation(prog, i, a));
    gl.linkProgram(prog); gl.useProgram(prog);
    this.u = {};
    for (const n of ['proj', 'view', 'model', 'map', 'mask', 'hasMap', 'hasMask', 'tinting', 'flatLine', 'hero', 'c1', 'c2', 'c3']) this.u[n] = gl.getUniformLocation(prog, n);
    gl.uniform1i(this.u.map, 0); gl.uniform1i(this.u.mask, 1);
    this.reset();
    this.controls();
    const loop = () => { if (this.opts.spin && !this.dragging) this.yaw += 0.005; this.draw(); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }
  reset() { this.yaw = 0.7; this.pitch = 0.22; this.dist = 3.2; this.pan = [0, 0]; }
  controls() {
    const c = this.canvas;
    let last, button;
    c.addEventListener('pointerdown', e => { this.dragging = true; button = e.button; last = [e.clientX, e.clientY]; c.setPointerCapture(e.pointerId); });
    c.addEventListener('pointerup', () => { this.dragging = false; });
    c.addEventListener('contextmenu', e => e.preventDefault());
    c.addEventListener('pointermove', e => {
      if (!this.dragging) return;
      const dx = e.clientX - last[0], dy = e.clientY - last[1];
      last = [e.clientX, e.clientY];
      if (button === 2) { this.pan[0] += dx * this.dist / 700; this.pan[1] -= dy * this.dist / 700; }
      else { this.yaw += dx * 0.01; this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch + dy * 0.01)); }
    });
    c.addEventListener('wheel', e => { e.preventDefault(); this.dist = Math.max(0.6, Math.min(14, this.dist * Math.exp(e.deltaY * 0.001))); }, { passive: false });
  }
  async texture(ref) {
    if (!ref) return null;
    if (!this.textures.has(ref)) this.textures.set(ref, (async () => {
      const res = await fetch('/api/texture?ref=' + ref);
      if (!res.ok) return null;
      const img = await createImageBitmap(await res.blob(), { premultiplyAlpha: 'none' });
      const gl = this.gl, t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      return t;
    })());
    return this.textures.get(ref);
  }
  async load(mesh) {
    const gl = this.gl;
    if (!gl) return;
    const token = this.token = Symbol();
    if (!mesh) { this.parts = []; return; }
    const maps = await Promise.all(mesh.textures.map(r => this.texture(r)));
    const masks = await Promise.all((mesh.masks || []).map(r => this.texture(r)));
    if (token !== this.token) return;
    // Unreal is Z-up and left handed; convert, centre and normalise.
    const n = mesh.pos.length / 3, pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3);
    const min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9];
    for (let i = 0; i < n; i++) {
      const p = [mesh.pos[i * 3], mesh.pos[i * 3 + 2], mesh.pos[i * 3 + 1]];
      for (let k = 0; k < 3; k++) { pos[i * 3 + k] = p[k]; min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); }
      nrm[i * 3] = mesh.nrm[i * 3]; nrm[i * 3 + 1] = mesh.nrm[i * 3 + 2]; nrm[i * 3 + 2] = mesh.nrm[i * 3 + 1];
    }
    const radius = Math.max(...[0, 1, 2].map(k => max[k] - min[k])) / 2 || 1;
    for (let i = 0; i < n * 3; i++) pos[i] = (pos[i] - (min[i % 3] + max[i % 3]) / 2) / radius;
    if (this.vao) { gl.deleteVertexArray(this.vao); this.buffers.forEach(b => gl.deleteBuffer(b)); }
    this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao);
    this.buffers = [];
    const buffer = (target, data) => { const b = gl.createBuffer(); this.buffers.push(b); gl.bindBuffer(target, b); gl.bufferData(target, data, gl.STATIC_DRAW); return b; };
    [[pos, 3], [nrm, 3], [new Float32Array(mesh.uv), 2]].forEach(([data, size], i) => {
      buffer(gl.ARRAY_BUFFER, data); gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, gl.FLOAT, false, 0, 0);
    });
    const lines = new Uint32Array(mesh.idx.length * 2);
    for (let i = 0; i < mesh.idx.length; i += 3) for (let k = 0; k < 3; k++) { lines[i * 2 + k * 2] = mesh.idx[i + k]; lines[i * 2 + k * 2 + 1] = mesh.idx[i + (k + 1) % 3]; }
    this.lineBuf = buffer(gl.ELEMENT_ARRAY_BUFFER, lines); this.lineCount = lines.length;
    this.triBuf = buffer(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(mesh.idx));
    this.parts = mesh.sections.map((s, i) => ({ ...s, map: maps[i], mask: masks[i] }));
  }
  draw() {
    const gl = this.gl, c = this.canvas;
    const w = Math.round(c.clientWidth * devicePixelRatio), h = Math.round(c.clientHeight * devicePixelRatio);
    if (!w || !h) return;
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!this.parts.length) return;
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    const f = 1 / Math.tan(0.35), near = 0.05, far = 60;
    gl.uniformMatrix4fv(this.u.proj, false, [f * h / w, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0]);
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch), cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    gl.uniformMatrix4fv(this.u.view, false, [1, 0, 0, 0, 0, cp, sp, 0, 0, -sp, cp, 0, this.pan[0], this.pan[1], -this.dist, 1]);
    const s = this.scale;
    gl.uniformMatrix4fv(this.u.model, false, [cy * s, 0, -sy * s, 0, 0, s, 0, 0, sy * s, 0, cy * s, 0, 0, 0, 0, 1]);
    gl.uniform3fv(this.u.c1, this.primary); gl.uniform3fv(this.u.c2, this.secondary); gl.uniform3fv(this.u.c3, this.third);
    gl.uniform1i(this.u.hero, this.hero);
    gl.uniform1i(this.u.tinting, this.opts.tint);
    gl.bindVertexArray(this.vao);
    gl.uniform1i(this.u.flatLine, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.triBuf);
    for (const p of this.parts) {
      gl.uniform1i(this.u.hasMap, !!p.map); gl.uniform1i(this.u.hasMask, !!p.mask);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, p.mask);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, p.map);
      gl.drawElements(gl.TRIANGLES, p.count, gl.UNSIGNED_INT, p.first * 4);
    }
    if (this.opts.wire) {
      gl.uniform1i(this.u.flatLine, 1);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.lineBuf);
      gl.drawElements(gl.LINES, this.lineCount, gl.UNSIGNED_INT, 0);
    }
  }
}
