'use strict';

const utf=new TextEncoder(),decoder=new TextDecoder();
function currentProject(){
  if(draft.length)throw Error('Завершите контур или отмените его перед сохранением');
  return readProject(snapshot());
}
function saved(){dirty=false;buttons();}
el('importBtn').onclick=()=>el('upload').click();
el('upload').onchange=async e=>{
  const file=e.target.files[0];e.target.value='';
  if(!file)return;
  try{
    if(file.size>2000000)throw Error('Файл проекта больше 2 МБ');
    replaceProject(readProject(await file.text()));
  }catch(err){toast('Не удалось открыть JSON. '+err.message);}
};
el('download').onclick=()=>{
  try{
    const p=currentProject();
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob([JSON.stringify(p,null,2)],{type:'application/json'}));
    link.download=p.name+'.vibemapper.json';link.click();saved();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  }catch(err){toast(err.message);}
};

async function entry(root,name,folder=false){
  try{return await root[folder?'getDirectoryHandle':'getFileHandle'](name);}
  catch(e){if(e.name==='NotFoundError')return null;throw e;}
}
async function bytes(dir,name){
  const f=await entry(dir,name);
  return f?new Uint8Array(await(await f.getFile()).arrayBuffer()):null;
}
async function digest(data){
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),x=>x.toString(16).padStart(2,'0')).join('');
}
async function writeVerified(dir,name,value){
  const file=await dir.getFileHandle(name,{create:true});
  const stream=await file.createWritable();
  await stream.write(value);await stream.close();
  if(await digest(await bytes(dir,name))!==await digest(value))throw Error('Ошибка записи '+name);
}

async function climateDigest(weather,post,name){
  const item=[...weather.matchAll(/<WeatherItem\b[^>]*>[\s\S]*?<\/WeatherItem>/g)]
    .find(m=>m[0].includes('name="'+name+'_clear"'));
  const models=[...post.matchAll(/<Model\s+Name="([^"]+)">[\s\S]*?<\/Model>/g)]
    .filter(m=>['wSunrise_','wDay_','wSunset_','wNight_'].some(k=>m[1]===k+name));
  if(!item||models.length!==4)throw Error('Не удалось проверить погоду и постэффекты');
  return digest(utf.encode(item[0]+models.map(m=>m[0]).join('')));
}
async function saveGame(root,p,progress){
  const data=await entry(root,'data',true)||root;
  const maps=await entry(data,'maps',true),tiles=await entry(data,'tiles',true);
  if(!maps||!tiles)throw Error('Выберите корень установки игры или папку data');
  const name=p.name,ssl=name+'.ssl',json='vibemapper.json';
  for await(const key of maps.keys()){
    if([name.toLowerCase(),ssl.toLowerCase()].includes(key.toLowerCase())&&key!==name&&key!==ssl)
      throw Error('Карта с похожим именем уже есть. Измените название.');
  }
  const old=await entry(maps,name,true),prevSSL=await bytes(maps,ssl);
  const previous=old&&await bytes(old,json);
  const collision='Имя занято. Введите новое название, чтобы сохранить отдельную карту.';
  if((old||prevSSL)&&(!previous||!prevSSL))throw Error(collision);
  let hashes;
  if(previous){
    const prev=decoder.decode(previous);
    if(readProject(prev).name!==name)throw Error(collision);
    hashes=JSON.parse(prev).generated;
    if(!hashes||hashes.ssl!==await digest(prevSSL))throw Error(collision);
  }
  const original={},input={update:!!old};
  for(const [key,file] of Object.entries({weather:'weather.xml',post:'posteffects.xml',info:'tileinfo.xml',props:'tilesprops.xml'})){
    const value=await bytes(['info','props'].includes(key)?tiles:data,file);
    if(!value)throw Error('Не найден '+file);
    original[key]=value;input[key]=cp1251Decode(value);
  }
  const roads=await fetch('roads_full.xml');
  if(!roads.ok)throw Error('Не загрузился каталог дорог');
  input.roads=new Uint8Array(await roads.arrayBuffer());
  progress('Создаю игровые файлы и четыре текстуры освещения…');
  const bundle=await new Promise((resolve,reject)=>{
    compilation={resolve,reject};worker.postMessage({id:'export',project:p,input});
  });
  const prior={},generated={ssl:await digest(bundle.ssl)};
  const foreign='Файлы карты менялись вне редактора. Чтобы сохранить правки, выберите другое имя.';
  generated.climate=await climateDigest(cp1251Decode(bundle.weather),cp1251Decode(bundle.post),name);
  if(old&&hashes.climate!==await climateDigest(input.weather,input.post,name))throw Error(foreign);
  for(const [file,content] of Object.entries(bundle.files)){
    generated[file]=await digest(content);
    if(old){
      prior[file]=await bytes(old,file);
      if(!prior[file]||hashes[file]!==await digest(prior[file]))throw Error(foreign);
    }
  }
  if(old&&!confirm('Обновить карту '+name+'? Перед записью сохранится копия предыдущей версии.'))throw new DOMException('Отмена','AbortError');
  for(const value of [bundle.weather,bundle.post]){
    const doc=new DOMParser().parseFromString(cp1251Decode(value),'application/xml');
    if(doc.querySelector('parsererror'))throw Error('Ошибка структуры XML. Сохранение остановлено.');
  }
  progress('Проверяю файлы и сохраняю резервную копию…');
  const backups=await data.getDirectoryHandle('vibemapper_backup',{create:true});
  const backup=await backups.getDirectoryHandle(name+'-'+Date.now(),{create:true});
  await writeVerified(backup,'weather.xml',original.weather);
  await writeVerified(backup,'posteffects.xml',original.post);
  if(old){
    await writeVerified(backup,ssl,prevSSL);
    await writeVerified(backup,json,previous);
    for(const [file,content] of Object.entries(prior))await writeVerified(backup,file,content);
  }
  if(!old&&((await entry(maps,name,true))||(await entry(maps,ssl))))throw Error(collision);
  const dir=old||await maps.getDirectoryHandle(name,{create:true});
  const actions=[...Object.entries(bundle.files).map(([file,value])=>[dir,file,value,prior[file]]),
    [data,'posteffects.xml',bundle.post,original.post],[data,'weather.xml',bundle.weather,original.weather],
    [dir,json,utf.encode(JSON.stringify({...p,generated},null,2)),previous],[maps,ssl,bundle.ssl,prevSSL]];
  const changed=[];
  try{
    for(const action of actions){
      const [where,file,value,before]=action;
      const now=await bytes(where,file);
      if(before?!now||await digest(now)!==await digest(before):now)throw Error(foreign);
      progress('Записываю '+file+'…');
      changed.push(action);await writeVerified(where,file,value);
    }
  }catch(err){
    const failed=[];
    for(const [where,file,,before] of changed.reverse()){
      try{if(before)await writeVerified(where,file,before);else await where.removeEntry(file);}
      catch{failed.push(file);}
    }
    if(!old)try{await maps.removeEntry(name);}catch{}
    throw Error(err.message+' '+(failed.length?'Проверьте '+failed.join(', ')+'. ':'')+'Резервная копия в data/vibemapper_backup/'+backup.name);
  }
}
el('closeTask').onclick=()=>el('task').close();
el('task').oncancel=e=>{if(el('closeTask').hidden)e.preventDefault();};
el('save').onclick=async()=>{
  const progress=s=>el('progress').textContent=s;
  try{
    const p=currentProject();
    if(!window.showDirectoryPicker)throw Error('Для записи в игру откройте сайт в Chrome или Edge. JSON можно скачать в любом браузере.');
    if(preview?.crossings&&!confirm('Часть дороги под водой. Мосты не создаются автоматически. Всё равно записать карту?'))return;
    const root=await window.showDirectoryPicker({mode:'readwrite'});
    el('closeTask').hidden=true;el('task').showModal();progress('Проверяю папку игры…');
    const run=()=>saveGame(root,p,progress);
    if(navigator.locks)await navigator.locks.request('vibemapper-export',run);else await run();
    saved();progress('Готово. Проект для повторного открытия находится в data/maps/'+p.name+'/vibemapper.json');
  }catch(e){
    if(e.name==='AbortError'){el('task').close();return;}
    if(el('task').open)progress(e.message);else toast(e.message);
  }finally{el('closeTask').hidden=false;}
};
