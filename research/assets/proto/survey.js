'use strict';
// usage: node survey.js <pkgname> -> class histogram of audio/anim/mesh classes + imports packages
const {load}=require('../../newmaps/scripts/pk');
const m=load(process.argv[2]);const {pkg,X}=m;
const want=/^(SkeletalMesh|StaticMesh|AnimSet|AnimSequence|AnimTree|PhysicsAsset|SoundNodeWave|SoundCue|SoundNode.*|Texture2D|Material|MaterialInstanceConstant|Texture2DDynamic|TextureCube|ParticleSystem|DunDef.*Archetype.*|MorphTarget.*)$/;
const h={};pkg.exports.forEach((e,k)=>{const c=pkg.className(k+1);h[c]=(h[c]||0)+1;});
console.log(process.argv[2],'exports',pkg.exports.length,'rawSize',m.rawSize,'decomp',m.d.length);
console.log(Object.entries(h).filter(([k])=>want.test(k)).sort((a,b)=>b[1]-a[1]).map(([k,v])=>k+':'+v).join('  '));
