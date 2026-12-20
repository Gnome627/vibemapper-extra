'use strict';
// Все координаты проекта задаются долями стороны, начало в левом верхнем углу.
const kinds = {
  mountain:['Гора','▲','#d4b597',{radius:20,height:290}],
  hill:['Холм','∩','#b6cc88',{radius:15,height:90}],
  plain:['Равнина','≋','#a1cc97',{radius:22,level:245}],
  pad:['Площадка','▱','#deca9c',{radius:7,level:255}],
  lake:['Озеро','◯','#62bfed',{radius:8,level:222,depth:18}],
  river:['Река','∿','#62bfed',{width:86,level:222,depth:10}],
  sea:['Море','≈','#62bfed',{edge:'south',level:222,depth:36}],
  road:['Дорога','↝','#ffd68c',{set:'road_highway',grade:7}],
  forest:['Лес','♧','#78cf92',{density:65}],
  rock:['Камни','◆','#bdb6ad',{density:52}],
  city:['Город','▦','#e1bc84',{level:250}]
};
const zones=['forest','rock','city'];
const curves=['river','road'];
const phases=[['mountain','hill','plain','pad'],['lake','river','sea'],['road'],zones];
const phaseOf=k=>phases.findIndex(g=>g.includes(k));
const newLayer=(type,points,props={})=>({type,points,...kinds[type][3],...props,visible:true});
function blankProject(){
  return {format:'VibeMapper Extra',version:1,name:'my_map',size:4,seed:2849,region:'region1',
    relief:0,weather:'haze',fog:25,sun:45,humidity:52,grass:0,
    bloom:22,sepia:10,exposure:100,layers:[]};
}
function exampleProject(){
  const p=blankProject();
  p.name='pine_valley';
  p.relief=42; p.grass=45;
  const add=(k,pts,values)=>p.layers.push(newLayer(k,pts,values));
  add('mountain',[[.12,.24]],{radius:32,height:365});
  add('mountain',[[.37,.06]],{radius:25,height:320});
  add('mountain',[[.91,.58]],{radius:29,height:385});
  add('hill',[[.64,.78]],{radius:20,height:140});
  add('plain',[[.39,.54]],{radius:23});
  add('pad',[[.37,.55]],{radius:6,level:245});
  add('lake',[[.73,.22]],{radius:13});
  add('river',[[.71,.27],[.59,.35],[.49,.33],[.36,.39],[.25,.36],[.13,.48],[0,.46]]);
  add('sea',[[.5,.91]]);
  add('road',[[0,.73],[.15,.69],[.23,.57],[.37,.55],[.48,.61],[.6,.53],[.67,.42],[.84,.38],[.97,.21],[1,.2]]);
  add('forest',[[.06,.55],[.19,.5],[.27,.42],[.44,.45],[.29,.65],[.1,.68]]);
  add('forest',[[.49,.06],[.66,.02],[.54,.26],[.38,.32],[.31,.26]]);
  add('forest',[[.44,.69],[.62,.59],[.75,.68],[.71,.84],[.37,.83]]);
  add('rock',[[.75,.44],[.91,.41],[.98,.56],[.84,.65],[.7,.6]]);
  add('city',[[.31,.51],[.4,.49],[.44,.57],[.37,.61],[.3,.58]],{level:245});
  return p;
}

const ranges={
  radius:[2,60],height:[10,650],level:[100,600],depth:[3,80],width:[48,400],
  density:[1,100],grade:[2,18],relief:[0,160],fog:[0,100],sun:[0,359],
  humidity:[0,100],grass:[0,100],bloom:[0,100],sepia:[0,100],exposure:[55,150],seed:[0,999999999]
};
const choices={region:{region1:'Смешанный лес',region2:'Редколесье',region3:'Тропики',region4:'Пустыня'},
  set:{road_highway:'Шоссе',road_small_highway:'Узкое шоссе',road_country:'Просёлок',road_gravel:'Гравий',road_old_highway:'Старое шоссе'},
  edge:{south:'Юг',north:'Север',east:'Восток',west:'Запад'},
  weather:{haze:'Мягкая дымка',sunny:'Ясный день',cold:'Холодное утро',steppe:'Сухая степь'}};
function readProject(raw){
  const data=JSON.parse(raw);
  const check=(ok,msg='Неверный формат проекта')=>{ if(!ok)throw Error(msg); };
  const result=blankProject();
  check(data && data.format===result.format && data.version===1,'Нужен JSON проекта VibeMapper Extra версии 1');
  check([2,4,8].includes(data.size));
  check(typeof data.name==='string' && /^[A-Za-z0-9_-]{1,32}$/.test(data.name) &&
    !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(data.name),'Название папки должно содержать от 1 до 32 латинских букв, цифр, дефисов или знаков подчёркивания');
  function param(obj,k){
    const v=obj[k];
    if(choices[k])check(typeof v==='string' && Object.hasOwn(choices[k],v));
    else check(Number.isInteger(v) && v>=ranges[k][0] && v<=ranges[k][1]);
    return v;
  }
  result.name=data.name; result.size=data.size;
  for(const k of Object.keys(result))if(ranges[k]||choices[k])result[k]=param(data,k);
  check(Array.isArray(data.layers)&&data.layers.length<=160,'В одном проекте может быть до 160 объектов');
  let total=0;
  for(const l of data.layers){
    const t=l.type;
    check(typeof t==='string' && Object.hasOwn(kinds,t) && typeof l.visible==='boolean');
    const min=zones.includes(t)?3:curves.includes(t)?2:1;
    check(Array.isArray(l.points)&&l.points.length>=min&&l.points.length<=(min===1?1:128));
    total+=l.points.length;
    check(total<=1500,'Слишком много точек');
    for(const pt of l.points)check(Array.isArray(pt)&&pt.length===2&&pt.every(v=>Number.isFinite(v)&&v>=0&&v<=1));
    const layer=newLayer(t,l.points);
    for(const k of Object.keys(kinds[t][3]))layer[k]=param(l,k);
    layer.visible=l.visible; result.layers.push(layer);
  }
  return result;
}
function pathFor(l,n){
  const control=l.points.map(([x,y])=>({r:(1-y)*(n-1),c:x*(n-1)}));
  return roadSmooth(control,1).map(p=>({r:Math.min(n-1,Math.max(0,p.r)),c:Math.min(n-1,Math.max(0,p.c))}));
}
