'use strict';
// node tools/check_studio.js [папка игры]. Ничего не пишет на диск.
const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
const folder=path.join(__dirname,'../static');
const context=globalThis;context.onmessage=null;
context.importScripts=(...files)=>files.forEach(f=>vm.runInThisContext(fs.readFileSync(path.join(folder,f),'utf8'),{filename:f}));
context.importScripts('studio-worker.js');
const api=context;
const project=api.exampleProject();
const fromJson=p=>api.readProject(JSON.stringify(p));
assert.deepEqual(fromJson(project),project);
for(const name of ['../file','demo/a','COM1','con','a.xml','x"'])assert.throws(()=>fromJson({...project,name}));
assert.throws(()=>fromJson({...project,layers:[{type:'road',points:[[0,0]],visible:true}]}));
assert.throws(()=>fromJson({...project,version:9}));
const disabled=api.exampleProject();
disabled.layers.forEach(l=>l.visible=false);
const blank=api.blankProject();
const empty=api.terrain(blank);
assert.equal(blank.layers.length,0);
assert.equal(blank.grass,0);
assert(empty.h.every(v=>v===empty.h[0]));
assert(!empty.w.some(Boolean));
assert.equal(empty.nodes.length+empty.trees.length+empty.rocks.length,0);
assert.deepEqual(api.terrain(disabled).h,api.terrain({...blank,relief:disabled.relief}).h);
const g=api.terrain(project);
assert(g.trees.length&&g.nodes.length&&g.rocks.length);
assert.equal(g.crossings,0);
for(const t of g.trees)assert(g.near(t.x,t.z)>=20);
assert(g.h.every(x=>Number.isFinite(x)&&x>0));
assert.deepEqual(g.nodes,api.terrain(fromJson(project)).nodes);
const base=api.cover(project,g,128);
const render=p=>api.renderTime(p,g,base,128,'day');
for(const change of [{exposure:85},{sepia:100},{weather:'cold'},{fog:90},{bloom:80}])
  assert.notDeepEqual(render(project),render({...project,...change}));
console.log('Project, validation, terrain, visibility, roads and climate OK');

if(process.argv[2]){
  const xml=file=>api.cp1251Decode(fs.readFileSync(path.join(process.argv[2],'data',file+'.xml')));
  const input={info:xml('tiles/tileinfo'),props:xml('tiles/tilesprops'),weather:xml('weather'),post:xml('posteffects'),
    roads:fs.readFileSync(path.join(folder,'roads_full.xml'))};
  for(const [size,region] of [[2,'region1'],[4,'region2'],[8,'region3'],[4,'region4']]){
    const p=fromJson({...project,size,region});
    const scene=api.terrain(p);
    const result=api.compileMap(p,scene,input),files=result.files;
    assert.equal(files['displace.bin'].length,(size*128)**2*4);
    assert.equal(files['passmap.raw'].length,(size*64)**2);
    assert.equal(files['water.raw'].length,(size*32)**2*2);
    assert.equal(api.parseTilemap(files['level.tile'].buffer).side,size*32);
    api.parseGrass(files['grass.xml']);api.parseShoreline(files['shoreline.bin']);
    const text=f=>api.cp1251Decode(files[f]);
    assert.equal(api.parseScene(text('dynamicscene.xml')).trees.length,scene.trees.length);
    assert.equal(api.parseWorld(text('world.xml')).items.length,scene.rocks.length);
    const net=api.parseRoadNet(text('levelroads.xml'));
    assert.equal(net.nodes.length,scene.nodes.length);
    assert(!net.broken);
    const lights=Object.keys(files).filter(f=>f.endsWith('.dds'));
    assert.equal(lights.length,4);
    for(const key of lights)assert.equal(files[key].length,699192);
    const weather=api.cp1251Decode(result.weather),post=api.cp1251Decode(result.post);
    const updated=api.assembleClimate({...p,sepia:77},weather,post,true);
    assert.equal(updated.weatherXml,weather);
    assert.equal(updated.postXml.split('Name="wDay_pine_valley"').length,2);
    assert(updated.postXml.includes('InitVal="0.770"'));
    console.log(size,region,'OK',scene.trees.length,scene.rocks.length,net.nodes.length);
  }
}
