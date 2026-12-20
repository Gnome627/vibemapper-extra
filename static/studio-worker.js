'use strict';
importScripts('cp1251.js','weather.js','dds.js','tilemap.js','tilecat.js','tilegen.js','roads.js',
  'texgen.js','shoreline.js','grass.js','scene.js','world.js','brushes.js','newmap.js',
  'project.js','terrain.js','compile.js');
let structure='',model,paint='',base;
onmessage=({data:{id,project,time,input}})=>{
  try {
    const p=readProject(JSON.stringify(input?project:{...project,name:'preview'}));
    const key=JSON.stringify([p.size,p.seed,p.region,p.relief,p.layers]);
    if(key!==structure){
      model=terrain(p);structure=key;paint='';
    }
    const g=model;
    if(input){postMessage({id,result:compileMap(p,g,input)});return;}
    const size=576, colorKey=p.weather+':'+p.humidity+':'+p.grass;
    if(paint!==colorKey){base=cover(p,g,size);paint=colorKey;}
    const rgb=renderTime(p,g,base,size,time);
    const wet=new Uint8Array(size*size);
    for(let i=0;i<wet.length;i++){
      const x=Math.floor(i%size*g.n/size),z=Math.floor((size-1-Math.floor(i/size))*g.n/size);
      wet[i]=g.wet(x,z)?1:0;
    }
    postMessage({id,result:{rgb,size,wet,world:g.world,sprites:g.sprites,roads:g.roads,
      trees:g.trees.length,rocks:g.rocks.length,crossings:g.crossings,length:g.length}},[rgb.buffer,wet.buffer]);
  } catch(e){postMessage({id,error:e.message});}
};
