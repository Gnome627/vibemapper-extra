'use strict';

const el=id=>document.getElementById(id);
const board=el('map'), ctx=board.getContext('2d');
const raster=document.createElement('canvas'), painter=raster.getContext('2d');
const worker=new Worker('studio-worker.js');
let project=exampleProject(), selected=-1, tool='', draft=[], drag=null, pointer=null;
let time='day', guides=true, zoom=1, dx=0, dy=0, dirty=false;
let preview=null, active=false, timer=0, revision=0, pending=false, noticeTimer;
const past=[],future=[];
const icons={
  mountain:'M1 19 9 4l5 9 3-5 6 11Z M6 10l3 2 2-3',
  hill:'M2 18Q12 -5 22 18Z',plain:'M2 9h13M9 14h13M4 19h12',
  pad:'M2 14 9 6h13l-7 8Z M2 18h13l7-8',
  lake:'M4 8Q18 0 20 9Q25 16 14 18Q2 21 3 14Z',
  river:'M6 2C24 8 0 16 17 22M11 2C29 8 5 16 22 22',
  sea:'M2 9q3 4 7 0 3 4 7 0 3 4 6 0M2 15q3 4 7 0 3 4 7 0 3 4 6 0',
  road:'M2 21 9 3h6l7 18M12 5v3m0 4v2m0 4v3',
  forest:'M12 2 5 12h3l-5 6h18l-5-6h3Z M12 18v4',
  rock:'M2 18 5 9l6-4 5 7 4 1 2 5Z M5 9l6 3 5 6',
  city:'M3 21V9h6v12M9 21V3h7v18M16 11h5v10M1 21h22M12 7h1m-1 4h1'
};
function icon(t){return '<span class="icon" style="color:'+kinds[t][2]+'"><svg viewBox="0 0 24 24"><path d="'+icons[t]+'"/></svg></span>';}
function toast(s){clearTimeout(noticeTimer);el('toast').textContent=s;el('toast').hidden=false;noticeTimer=setTimeout(()=>el('toast').hidden=true,4500);}
function btn(text,fn,host,on=false){
  const b=document.createElement('button');b.textContent=text;b.onclick=fn;
  if(on)b.className='on';
  host.append(b);return b;
}
function snapshot(){return JSON.stringify(project);}
function remember(before){
  if(before===snapshot())return;
  past.push(before);if(past.length>80)past.shift();future.length=0;dirty=true;
  buttons();
}
function buttons(){
  el('undo').disabled=!past.length;el('redo').disabled=!future.length;
  el('drop').disabled=selected<0;
  document.title=(dirty?'• ':'')+'VibeMapper Extra';
}
function edit(fn,refresh=true){
  const b=snapshot();fn();remember(b);
  if(refresh)panels();
  requestPreview();draw();
}
function restore(stack,other){
  if(!stack.length)return;
  other.push(snapshot());project=JSON.parse(stack.pop());dirty=true;select(-1);panels();requestPreview();
}
el('undo').onclick=()=>restore(past,future);
el('redo').onclick=()=>restore(future,past);
function replaceProject(p){
  if((dirty||draft.length)&&!confirm('Закрыть текущий проект без сохранения?'))return;
  project=p;past.length=future.length=0;dirty=false;preview=null;time='day';guides=true;
  select(-1);fit();panels();requestPreview();
}
el('reset').onclick=()=>replaceProject(blankProject());
function requestPreview(){
  revision++;pending=true;el('save').disabled=true;
  clearTimeout(timer);timer=setTimeout(dispatch,60);
}
function dispatch(){
  if(active||!pending)return;
  active=true;pending=false;
  el('busy').hidden=false;
  worker.postMessage({id:revision,project,time});
}
let compilation;
worker.onerror=e=>{toast(e.message);el('busy').hidden=true;active=false;compilation?.reject(Error(e.message));};
worker.onmessage=({data:{id,result,error}})=>{
  if(id==='export'){
    if(error)compilation.reject(Error(error));else compilation.resolve(result);
    compilation=null;return;
  }
  active=false;
  if(id===revision){
    el('busy').hidden=true;
    if(error)toast(error);
    else {preview=result;paintRaster();draw();}
  }
  dispatch();
};
function paintRaster(){
  const {size,rgb,wet,sprites,world,roads}=preview;
  el('save').disabled=false;
  const k=world>4096?2:1;
  const buffer=document.createElement('canvas');
  buffer.width=buffer.height=size;
  const c=buffer.getContext('2d'),image=c.createImageData(size,size);
  for(let i=0;i<wet.length;i++){
    const water=wet[i],edge=water&&(!wet[i-1]||!wet[i+1]||!wet[i+size]||!wet[i-size]);
    const light=rgb[i*3+1];
    for(let ch=0;ch<3;ch++){
      const v=rgb[i*3+ch];
      image.data[i*4+ch]=water?light*.79+[5,48,66][ch]+(edge?31:0):v*1.13;
    }
    image.data[i*4+3]=255;
  }
  c.putImageData(image,0,0);
  raster.width=raster.height=size*k;
  painter.drawImage(buffer,0,0,raster.width,raster.height);
  const unit=raster.width/world;
  painter.lineJoin=painter.lineCap='round';
  for(const {points,highway} of roads){
    painter.beginPath();
    for(const pt of points)painter.lineTo(pt.x*unit,raster.height-pt.z*unit);
    painter.strokeStyle='#342f28ad';painter.lineWidth=Math.max(2,(highway?22:15)*unit);painter.stroke();
    painter.strokeStyle=highway?'#a09b8b':'#ccad83';painter.lineWidth=Math.max(1,(highway?15:9)*unit);painter.stroke();
  }
  for(const ob of sprites){
    const x=ob.x*unit,y=raster.height-ob.z*unit,r=(ob.stone?9:7)*unit;
    painter.fillStyle='#111e1c99';painter.beginPath();painter.arc(x+r*.5,y+r*.6,r*1.25,0,7);painter.fill();
    painter.fillStyle=ob.stone?'#b4aa93':ob.x%3>1?'#314930':'#536334';
    painter.beginPath();painter.arc(x,y,r,0,7);painter.fill();
  }
  el('stats').innerHTML='<span>'+project.size+' × '+project.size+' км</span><span>Дороги '+(preview.length/1000).toFixed(1)+' км</span><span>Деревья '+preview.trees+'</span><span>Камни '+preview.rocks+'</span>'+
    (preview.crossings?'<strong>Дорога под водой · перенесите точки</strong>':'');
}
function frame(){
  const w=board.clientWidth,h=board.clientHeight,s=(Math.min(w,h)-32)*zoom;
  return {x:(w-s)/2+dx,y:(h-s)/2+dy,s};
}
function draw(){
  const {x,y,s}=frame(),d=devicePixelRatio;
  const w=board.clientWidth,h=board.clientHeight;
  if(board.width!==Math.round(w*d)||board.height!==Math.round(h*d)){board.width=Math.round(w*d);board.height=Math.round(h*d);}
  ctx.setTransform(d,0,0,d,0,0);ctx.clearRect(0,0,w,h);
  if(preview)ctx.drawImage(raster,x,y,s,s);
  el('fit').textContent=Math.round(zoom*100)+'%';
  const m=[25,50,100,200,500,1000,2000].find(a=>a*s/(project.size*1024)>=50)||2000;
  el('scale').textContent=m+' м';el('scale').style.width=m*s/(project.size*1024)+'px';
  ctx.save();ctx.translate(x,y);ctx.scale(s,s);
  const dot=([u,v],r,fill)=>{
    ctx.beginPath();ctx.arc(u,v,r/s,0,7);ctx.fillStyle=fill;ctx.fill();
    ctx.lineWidth=1.6/s;ctx.strokeStyle='#1a2729';ctx.stroke();
  };
  function shape(t,points,chosen,l){
    if(!points.length)return;
    const color=kinds[t][2];
    ctx.beginPath();
    if(l?.radius)ctx.arc(...points[0],l.radius/100,0,7);
    else if(t==='sea'&&l){
      const [a,b]=points[0],horizontal=['north','south'].includes(l.edge);
      if(horizontal){ctx.moveTo(0,b);ctx.lineTo(1,b);}else{ctx.moveTo(a,0);ctx.lineTo(a,1);}
    }else if(curves.includes(t)&&points.length>1){
      for(const p of pathFor({points},513))ctx.lineTo(p.c/512,1-p.r/512);
    }else{
      for(const pt of points)ctx.lineTo(...pt);
      if(zones.includes(t)&&points.length>=3)ctx.closePath();
    }
    if(zones.includes(t)){ctx.fillStyle=color+(chosen?'35':'10');ctx.fill();}
    ctx.setLineDash(chosen||curves.includes(t)?[]:[5/s,4/s]);
    ctx.lineWidth=(chosen?2:1.3)/s;ctx.strokeStyle=chosen?'#fff4c7':color+'bf';ctx.stroke();
    ctx.setLineDash([]);
    if(chosen)points.forEach((p,i)=>dot(p,5.3,i===0?'#ffce74':'#fff'));
    else if(points.length===1)dot(points[0],3.6,color);
  }
  if(guides){
    project.layers.forEach((l,i)=>{if(l.visible&&i!==selected&&(zones.includes(l.type)||curves.includes(l.type)))shape(l.type,l.points,false,l);});
    const l=project.layers[selected];
    if(l?.visible){
      shape(l.type,l.points,true,l);
      if(l.radius)dot([l.points[0][0]+(l.points[0][0]>.5?-1:1)*l.radius/100,l.points[0][1]],5,'#8de1c3');
    }
  }
  if(tool&&pointer){
    const pts=[...draft,pointer];
    shape(tool,pts,true,pts.length===1?newLayer(tool,pts):null);
  }else if(tool)shape(tool,draft,true);
  ctx.restore();
}
function fit(){zoom=1;dx=dy=0;draw();}
function magnify(f,x=0,y=0){
  const next=Math.max(.65,Math.min(8,zoom*f));
  dx=x-(x-dx)*next/zoom;dy=y-(y-dy)*next/zoom;zoom=next;draw();
}
el('fit').onclick=fit;el('in').onclick=()=>magnify(1.25);el('out').onclick=()=>magnify(.8);
board.onwheel=e=>{e.preventDefault();magnify(e.deltaY>0?.87:1/.87,e.offsetX-board.clientWidth/2,e.offsetY-board.clientHeight/2);};
new ResizeObserver(draw).observe(board.parentNode);

const propLabels={radius:'Радиус',height:'Подъём',level:'Высота',depth:'Глубина',width:'Ширина',density:'Плотность',grade:'Уклон',relief:'Холмистость',fog:'Дымка',sun:'Солнце',humidity:'Влажность',grass:'Трава',bloom:'Свечение',sepia:'Сепия',exposure:'Яркость',seed:'Номер'};
function control(host,obj,key){
  const input=document.createElement(choices[key]?'select':'input');
  input.id='prop-'+key;input.setAttribute('aria-label',propLabels[key]||key);
  if(choices[key]){
    for(const [value,title] of Object.entries(choices[key]))input.add(new Option(title,value));
    input.value=obj[key];host.append(input);
    input.onchange=()=>edit(()=>obj[key]=input.value);
  }else{
    const row=document.createElement('label');row.className='prop';row.textContent=propLabels[key];
    const out=document.createElement('output');
    input.type=key==='seed'?'number':'range';[input.min,input.max]=ranges[key];input.value=obj[key];
    row.append(input,out);host.append(row);
    function update(){out.textContent=key==='seed'?'':obj[key]+(['radius','density','fog','humidity','grass','bloom','sepia','exposure'].includes(key)?'%':['sun','grade'].includes(key)?'°':'');}
    update();
    input.style.setProperty('--fill',100*(obj[key]-input.min)/(input.max-input.min)+'%');
    let before;
    input.oninput=()=>{
      before??=snapshot();
      obj[key]=Math.max(+input.min,Math.min(+input.max,Math.round(+input.value)));
      input.style.setProperty('--fill',100*(obj[key]-input.min)/(input.max-input.min)+'%');
      dirty=true;update();requestPreview();draw();
    };
    input.onchange=()=>{input.value=obj[key];if(before)remember(before);before=null;};
  }
}
function buttonsFor(host,values,current,fn){
  el(host).replaceChildren();
  for(const [k,text] of Object.entries(values))btn(text,()=>fn(k),el(host),k===String(current));
}
function panels(){
  el('name').value=project.name;
  buttonsFor('sizes',{2:'2 км',4:'4 км',8:'8 км'},project.size,k=>edit(()=>project.size=+k));
  buttonsFor('times',{sunrise:'Утро',day:'День',sunset:'Вечер',night:'Ночь'},time,k=>{time=k;requestPreview();panels();});
  for(const [id,keys] of Object.entries({settings:['region','relief','grass'],weather:['weather','fog','sun','humidity'],post:['bloom','sepia','exposure'],random:['seed']})){
    const host=el(id);host.replaceChildren();keys.forEach(k=>control(host,project,k));
  }
  btn('Случайный вариант',()=>edit(()=>project.seed=Math.floor(Math.random()*1e8)),el('random'));
  renderSelection();
}
el('name').onchange=()=>{
  const before=snapshot();
  project.name=el('name').value.trim();
  el('name').value=project.name;
  remember(before);
};
function select(i){
  selected=i;tool='';draft=[];pointer=null;drag=null;
  if(i>=0){guides=true;el('layers').children[i]?.scrollIntoView({block:'nearest'});}
  renderSelection();draw();
}
const titles=['Рельеф','Вода','Дороги','Зоны'];
phases.forEach((group,i)=>{
  const title=document.createElement('h3');title.textContent=titles[i];el('palette').append(title);
  const box=document.createElement('div');box.className='grid';el('palette').append(box);
  for(const k of group){
    const b=btn('',()=>{
      const old=tool;select(-1);tool=old===k?'':k;guides=true;renderSelection();
    },box);
    b.dataset.kind=k;b.innerHTML=icon(k)+kinds[k][0];
  }
});
function renderSelection(){
  buttons();
  for(const b of el('palette').querySelectorAll('button'))b.classList.toggle('on',b.dataset.kind===tool);
  el('guides').classList.toggle('on',guides);
  board.style.cursor=tool?'crosshair':'default';
  el('count').textContent=project.layers.length;
  const host=el('layers'),scroll=host.scrollTop;host.replaceChildren();
  const numbers={};
  project.layers.forEach((l,i)=>{
    const t=l.type,row=document.createElement('div');row.className='layer'+(l.visible?'':' faded');
    numbers[t]=(numbers[t]||0)+1;
    const b=btn('',()=>select(i),row,selected===i);b.classList.add('entry');
    b.innerHTML=icon(t)+kinds[t][0]+' '+numbers[t];
    const eye=btn(l.visible?'◉':'○',()=>edit(()=>l.visible=!l.visible),row);
    eye.className='eye';eye.title=l.visible?'Скрыть при сборке':'Показать при сборке';
    host.append(row);
  });
  host.scrollTop=scroll;
  const l=project.layers[selected],side=el('inspector');
  side.hidden=!l;side.replaceChildren();
  if(l){
    side.innerHTML='<h3>'+kinds[l.type][0]+'</h3>';
    for(const key in kinds[l.type][3])control(side,l,key);
    const note=document.createElement('small');
    note.textContent=l.radius?'Перетащите центр для перемещения, зелёную точку для изменения размера.':({city:'Ровное место под застройку. Дома ставятся отдельно.',road:'Перетащите точки. Двойной щелчок по линии добавит точку.',river:'У реки один уровень воды. Для впадения в озеро задайте ту же высоту.',sea:'Точка задаёт берег. Выберите сторону, где будет море.'})[l.type]||'Тяните точки на карте. Правый клик по точке удалит её.';
    const actions=document.createElement('div');actions.className='actions';side.append(note,actions);
    for(const [text,dir] of [['↑ Выше',-1],['↓ Ниже',1]]){
      const j=selected+dir;
      const b=btn(text,()=>edit(()=>{
        project.layers[selected]=project.layers[j];project.layers[j]=l;selected=j;
      }),actions);
      b.disabled=!project.layers[j]||phaseOf(project.layers[j].type)!==phaseOf(l.type);
    }
    el('right').scrollTop=0;
  }
  hints();
}
function hints(){
  const multi=zones.includes(tool)||curves.includes(tool);
  el('cancel').hidden=!tool;el('finish').hidden=!multi;
  el('finish').disabled=draft.length<(zones.includes(tool)?3:2);
  el('hint').textContent=tool?(multi?(zones.includes(tool)?'Обведите зону точками. ':'Отметьте путь точками. ')+'Enter завершает, Backspace убирает точку.':'Нажмите на карте, чтобы добавить объект.') :
    selected>=0?'Перетащите точку или весь объект. Delete удаляет слой.':'Выберите инструмент слева. Колесо меняет масштаб, правая кнопка двигает карту.';
}
function finish(){
  if(!tool||!draft.length||(!el('finish').hidden&&el('finish').disabled))return;
  if(project.layers.length>=160)return toast('Достигнут предел в 160 объектов');
  const layer=newLayer(tool,draft);
  let i=project.layers.findIndex(l=>phaseOf(l.type)>phaseOf(tool));
  if(i<0)i=project.layers.length;
  edit(()=>{project.layers.splice(i,0,layer);selected=i;tool='';draft=[];pointer=null;});
  el('layers').children[i].scrollIntoView({block:'nearest'});
}
el('finish').onclick=finish;el('cancel').onclick=()=>select(-1);
el('guides').onclick=()=>{guides=!guides;el('guides').classList.toggle('on',guides);draw();};
el('drop').onclick=()=>{if(selected>=0)edit(()=>{project.layers.splice(selected,1);selected=-1;});};
function position(e){
  const rect=board.getBoundingClientRect(),{x,y,s}=frame();
  return [(e.clientX-rect.left-x)/s,(e.clientY-rect.top-y)/s];
}
function inside([x,y]){return x>=0&&x<=1&&y>=0&&y<=1;}
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
function hit(l,p){
  const limit=10/frame().s;
  const point=l.points.findIndex(a=>distance(a,p)<limit);
  if(point>=0)return {point};
  if(l.radius)return distance(l.points[0],p)<l.radius/100?{point:-1}:null;
  if(l.type==='sea')return null;
  const poly=zones.includes(l.type);
  // Учитываем изгибы сплайна между опорами, в том числе при сильном увеличении.
  if(!poly){
    const path=pathFor(l,513);
    let best=Infinity,index=0,segment=0;
    for(const a of path){
      const pos=[a.c/512,1-a.r/512], d=distance(pos,p);
      if(d<best){best=d;segment=index;}
      if(index<l.points.length-2&&distance(pos,l.points[index+1])<1e-6)index++;
    }
    return best<limit+1/512?{point:-1,segment}:null;
  }
  let within=false,best=Infinity,segment=0;
  for(let i=0;i<l.points.length-(poly?0:1);i++){
    const [x,y]=l.points[i],[x2,y2]=l.points[(i+1)%l.points.length];
    const dx=x2-x,dy=y2-y;
    if(poly&&(y>p[1])!==(y2>p[1])&&p[0]<x+(p[1]-y)*dx/dy)within=!within;
    const t=Math.min(1,Math.max(0,((p[0]-x)*dx+(p[1]-y)*dy)/(dx*dx+dy*dy||1)));
    const d=distance(p,[x+t*dx,y+t*dy]);
    if(d<best){best=d;segment=i;}
  }
  if(within||best<limit*1.7)return {point:-1,segment:best<limit*1.7?segment:null};
  return null;
}
board.oncontextmenu=e=>e.preventDefault();
board.onpointerdown=e=>{
  const p=position(e);
  board.focus();board.setPointerCapture(e.pointerId);
  if(e.button!==0||e.altKey){
    if(e.button===2&&guides&&selected>=0){
      const l=project.layers[selected],i=hit(l,p)?.point;
      if(i>=0&&l.points.length>(zones.includes(l.type)?3:2)){edit(()=>l.points.splice(i,1));return;}
    }
    drag={pan:true,x:e.clientX-dx,y:e.clientY-dy};return;
  }
  if(!inside(p))return;
  if(tool){
    if(project.layers.reduce((a,l)=>a+l.points.length,0)+draft.length>=1500)return toast('В проекте уже 1500 точек');
    if(draft.length>=128)return toast('В одном контуре до 128 точек');
    if(!draft.length||distance(draft.at(-1),p)*frame().s>3)draft.push(p);
    pointer=null;hints();
    if(el('finish').hidden)finish();
    draw();return;
  }
  const chosen=project.layers[selected];
  if(chosen?.visible && chosen.radius && guides){
    const [x,y]=chosen.points[0];
    if(distance([x+(x>.5?-1:1)*chosen.radius/100,y],p)*frame().s<9){
      drag={radius:true,before:snapshot()};return;
    }
  }
  const order=project.layers.map((_,i)=>i).reverse().sort((a,b)=>Number(!curves.includes(project.layers[a].type))-Number(!curves.includes(project.layers[b].type)));
  if(selected>=0&&guides)order.unshift(selected);
  for(const i of order){
    const layer=project.layers[i];if(!layer.visible)continue;
    const result=hit(layer,p);if(!result)continue;
    select(i);drag={p,point:result.point,pts:structuredClone(layer.points),before:snapshot()};
    return;
  }
  select(-1);
};
board.onpointermove=e=>{
  const p=position(e);
  if(drag?.pan){dx=e.clientX-drag.x;dy=e.clientY-drag.y;draw();return;}
  if(tool){pointer=inside(p)?p:null;draw();return;}
  if(!drag)return;
  if(drag.radius){
    const l=project.layers[selected];
    l.radius=Math.max(2,Math.min(60,Math.round(distance(l.points[0],p)*100)));
    el('prop-radius').value=l.radius;
    el('prop-radius').nextSibling.textContent=l.radius+'%';
    requestPreview();draw();return;
  }
  const pts=drag.pts;
  const offset=p.map((v,k)=>Math.max(-Math.min(...pts.map(a=>a[k])),Math.min(1-Math.max(...pts.map(a=>a[k])),v-drag.p[k])));
  const l=project.layers[selected];
  if(drag.point>=0)l.points[drag.point]=p.map(v=>Math.min(1,Math.max(0,v)));
  else l.points=pts.map(([x,y])=>[x+offset[0],y+offset[1]]);
  requestPreview();draw();
};
board.onpointerup=board.onpointercancel=()=>{
  if(drag?.before)remember(drag.before);
  if(drag?.radius)renderSelection();
  drag=null;
};
board.onpointerleave=()=>{pointer=null;draw();};
board.ondblclick=e=>{
  if(tool){finish();return;}
  const l=project.layers[selected],p=position(e);
  if(!l||l.points.length>=128||!inside(p))return;
  const i=hit(l,p)?.segment;
  if(i!=null&&project.layers.reduce((a,v)=>a+v.points.length,0)<1500)edit(()=>l.points.splice(i+1,0,p));
};
window.addEventListener('keydown',e=>{
  if(e.target.matches('input,select')||el('task').open)return;
  if(e.key==='Escape')select(-1);
  if(e.key==='Enter'&&tool&&e.target===board){e.preventDefault();finish();}
  if(e.key==='Backspace'&&draft.length){draft.pop();hints();draw();}
  if(e.key==='Delete')el('drop').click();
  if(e.ctrlKey&&['KeyZ','KeyY'].includes(e.code)){e.preventDefault();el(e.shiftKey||e.code==='KeyY'?'redo':'undo').click();}
  if(e.ctrlKey&&e.code==='KeyS'){e.preventDefault();el('download').click();}
});
window.onbeforeunload=e=>{if(dirty||draft.length){e.preventDefault();e.returnValue=true;}};
panels();requestPreview();
