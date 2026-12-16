const fs=require('fs');
const proj={version:1,name:'Cubes',
 textures:[{name:'Checker',file:'checker.png'},{name:'CheckerRaw',file:'checker.png',format:'PF_A8R8G8B8',mips:false},{name:'CheckerNoMip',file:'checker.png',mips:false},{name:'Glass',file:'glass.png',format:'PF_DXT5'}],
 materials:[{name:'CheckerMat',texture:'Checker',parent:'unlit'},{name:'RawMat',texture:'CheckerRaw',parent:'unlit'},{name:'NoMipMat',texture:'CheckerNoMip',parent:'unlit'},{name:'LitMat',texture:'Checker',parent:'lit'},{name:'GlassMat',texture:'Glass',parent:'unlit'}],
 meshes:[]};
const mk=(name,col,mat)=>proj.meshes.push({name,file:'cube.obj',collision:col,materials:{Brick:mat}});
mk('CubeNone','none','CheckerMat');mk('CubeBox','box','CheckerMat');mk('CubeHullC','hull','CheckerMat');mk('CubeLit','hull','LitMat');
mk('CubeRaw','hull','RawMat');mk('CubeNoMip','hull','NoMipMat');mk('CubeGlassBox','box','GlassMat');mk('CubeGlassNone','none','GlassMat');
fs.writeFileSync(process.argv[2]+'/projects/Cubes/project.json',JSON.stringify(proj,null,1));
const lv=JSON.parse(fs.readFileSync('D:/ddassets/kit/FG_AssetDemo.level.json','utf8'));
lv.name='Asset Demo 2';lv.id='FG_AssetDemo2';lv.assets=['Cubes'];
const names=proj.meshes.map(m=>m.name);
lv.props=names.map((n,i)=>({mesh:'FG_Assets_Cubes.'+n,pos:[i<4?-100:250,-360+(i%4)*240],scale:1}));
lv.props.push({mesh:'cube',pos:[-100,600],scale:0.5,material:'wood'});
delete lv.file;
fs.writeFileSync(process.argv[2]+'/FG_AssetDemo2.level.json',JSON.stringify(lv,null,1));
console.log(Object.keys(lv));
