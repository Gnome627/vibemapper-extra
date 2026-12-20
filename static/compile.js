'use strict';

function assembleClimate(p,weather,post,update){
  const name=p.name, weatherName=name+'_clear';
  // При повторной сборке заменяем только собственные блоки.
  if(update){
    function without(text,pattern){
      const blocks=text.match(pattern);
      if(blocks?.length!==1)throw Error('В общих файлах игры изменена структура профиля. Выберите другое имя карты.');
      return text.replace(pattern,'');
    }
    weather=without(weather,new RegExp('\\t<WeatherItem\\s+class="WeatherClear"\\s+name="'+weatherName+'"[^>]*>[\\s\\S]*?</WeatherItem>\\r?\\n?', 'g'));
    for(const model of nmPostNames(name))
      post=without(post,new RegExp('\\t<Model\\s+Name="'+model+'">[\\s\\S]*?</Model>\\r?\\n?\\r?\\n?', 'g'));
  }
  const raw=nmPatchWeather(weather,name,weatherName);
  const start=raw.lastIndexOf('<WeatherItem',raw.indexOf('name="'+weatherName+'"'));
  const end=raw.indexOf('</WeatherItem>',start);
  if(start<0||end<0)throw Error('Не найден профиль погоды');
  const block=raw.slice(start,end).replace(/<(Sky|Ambient|Diffuse|Sun|Fog|Plant|Specular)\b[^>]*>/g,
    (tag,key)=>tag.replace(/(sunrise|day|sunset|night)Color="[^"]*"/g,
      (_,time)=>time+'Color="'+weatherColor(p,key,time).join(' ')+'"'));
  const weatherXml=raw.slice(0,start)+block+raw.slice(end);
  const postXml=nmPatchPostEffects(post,name).replace(/<Model\s+Name="([^"]+)">[\s\S]*?<\/Model>/g,(item,key)=>{
    if(!nmPostNames(name).includes(key))return item;
    const values={Bloom:p.bloom?1:0,BloomBlurTerm:p.bloom/100,BloomIntensity:p.bloom*.0004,
      BloomOrigTerm:p.exposure*.0088,Sepia:p.sepia?1:0,SepiaIntensity:p.sepia/100};
    return item.replace(/(VarName="(\w+)"\s+InitVal=")[^"]*/g,(full,prefix,k)=>
      Object.hasOwn(values,k)?prefix+values[k].toFixed(3):full);
  });
  return {weatherXml,postXml};
}

function gameTiles(p,g,cat){
  const {n,h,w,side}=g;
  const pool={};
  for(const t of cat)if(t.region===p.region)(pool[t.group]??=[]).push(t.file);
  const tile=nmDefaultTile(cat,p.region);
  const tm=generateTiles(blankTilemap(n,tile),h,n,w,side,pool,{
    meadow:p.humidity/100,seed:p.seed,water:true,shore:true,scatter:.37});
  const groups=[],groupByFile=new Map(cat.map(t=>[t.file,t.group]));
  for(let i=0;i<tm.cells.length;i++){
    const x=(i%side)*4+2,z=Math.floor(i/side)*4+2;
    const zone=g.zone(x,z)?.type;
    let kind=({city:'tech',forest:'grass',rock:'rock'})[zone];
    if(g.near(x*8,z*8)<17)kind='ground';
    if(g.wet(x,z))kind=null;
    if(kind){
      const items=pool[kind]||pool.ground;
      if(items?.length){
        const file=items[Math.floor(tgHash(x,z,p.seed)*items.length)%items.length];
        if(!tm.palette.includes(file))tm.palette.push(file);
        tm.cells[i]=(tm.cells[i]&~255)|tm.palette.indexOf(file);
      }
    }
    groups.push(groupByFile.get(tm.palette[tm.cells[i]&255])||'ground');
  }
  if(tm.palette.length>256)throw Error('Слишком много типов поверхности');
  const grass=generateGrass(tm,h,n,w,side,{region:p.region,amount:p.grass/100,seed:p.seed,
    groupOf:(r,c)=>g.zone(c*4+2,r*4+2)?.type==='city'?'water':groups[r*side+c],
    roadSegments:g.segments});
  return {tile,tiles:serializeTilemap(tm),grass:buildGrass(grass.models,grass.cells)};
}

function mobility(g){
  const side=g.n/2, pixels=new Uint8Array(side*side).fill(255);
  const queue=[], dist=new Uint8Array(pixels.length).fill(255);
  for(let i=0;i<pixels.length;i++){
    const x=i%side*2+1,z=Math.floor(i/side)*2+1;
    if(g.wet(x,z))continue;
    if(g.near(x*8,z*8)<=13){pixels[i]=80;dist[i]=0;queue.push(i);}
    else if(gradAt(g.h,g.n,z,x).slope<=12){
      if(g.zone(x,z)?.type==='city'||!g.nodes.length){pixels[i]=128;dist[i]=0;queue.push(i);}
      else pixels[i]=0;
    }
  }
  for(let k=0;k<queue.length;k++){
    const i=queue[k];
    if(dist[i]>=18)continue;
    for(const j of [i-1,i+1,i-side,i+side]){
      if(pixels[j]===0 && Math.abs(i%side-j%side)<=1){
        pixels[j]=128;dist[j]=dist[i]+1;queue.push(j);
      }
    }
  }
  return pixels.map(v=>v||255);
}

function compileMap(p,g,input){
  const {name}=p,levelSize=p.size*8;
  const {weatherXml,postXml}=assembleClimate(p,input.weather,input.post,input.update);
  const {tile,tiles,grass}=gameTiles(p,g,parseTileCatalogue(input.info,input.props));
  const files={},put=(file,data)=>{files[file]=new Uint8Array(data);};
  for(const f of nmMapFiles({name,levelSize,tile,weather:name+'_clear',roadsXml:input.roads}))put(f.file,f.bytes);
  put('displace.bin',g.h.buffer);put('water.raw',g.w.buffer);
  put('passmap.raw',mobility(g));
  put('level.tile',tiles);put('grass.xml',grass);
  put('shoreline.bin',buildShoreline(traceShoreline(g.h,g.n,g.w,g.side)));
  put('levelroads.xml',cp1251Encode(buildLevelRoads(g.nodes)));
  put('world.xml',cp1251Encode(buildWorld(parseWorld(cp1251Decode(files['world.xml'])),g.rocks)));
  put('dynamicscene.xml',cp1251Encode(buildScene(parseScene(cp1251Decode(files['dynamicscene.xml'])),g.trees)));
  const base=cover(p,g,1024);
  for(const time of NM_WHEN)put('lightmap_'+time+'Time_'+name+'.dds',encodeDDS(renderTime(p,g,base,1024,time),1024));
  const ssl=nmBuildSsl(name,levelSize,name+'_clear').replace(/(name="SUN_AZIMUTH">)[^<]*/,(_,start)=>start+p.sun+'.000');
  return {files,ssl:cp1251Encode(ssl),weather:cp1251Encode(weatherXml),post:cp1251Encode(postXml)};
}
