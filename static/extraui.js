'use strict';

function extraSeed() { return Number($('extraSeed').value) | 0; }
function extraCover() {
  const seed=extraSeed();
  return {seed, habitat:(x,z,e) => extraHabitat(x,z,e,seed,fbm)};
}

$('extraRandom').onclick = () => {
  $('extraSeed').value = Math.floor(Math.random()*1e9);
  $('extraSeed').dispatchEvent(new Event('input'));
};
$('extraSeed').oninput = () => { TEX.dirtyAlbedo = true; };

// Храним только предпросмотр. Любая правка точек сбрасывает его.
let extraPlan = null;
function plannedRoad() {
  if (!extraPlan || !S.road || extraPlan.points !== S.road ||
      extraPlan.count !== S.road.length || extraPlan.grade !== S.brush.maxGrade ||
      extraPlan.last !== S.road.at(-1)) return null;
  return extraPlan.line;
}
function routeClear(line) {
  for (let i=1; i<line.length; i++) {
    const a=line[i-1], b=line[i];
    const steps=Math.max(1,Math.ceil(Math.hypot(a.r-b.r,a.c-b.c)*4));
    for (let k=0; k<=steps; k++) {
      const x=(a.c+(b.c-a.c)*k/steps)*S.cell, z=(a.r+(b.r-a.r)*k/steps)*S.cell;
      if (!(x>=0 && z>=0 && x< S.n*S.cell && z<S.n*S.cell) ||
          sceneUnderWater(x,z,sceneHeightAt(x,z))) return false;
    }
  }
  return true;
}
$('extraRoute').onclick = () => {
  if (!S.road || S.road.length<2) return msg('Поставьте на карте хотя бы две точки.', 'warn');
  extraPlan=null;
  const line=[];
  for (let i=1; i<S.road.length; i++) {
    const part=extraRoute(S.h,S.n,S.road[i-1],S.road[i],S.brush.maxGrade,
      (c,r,y)=>sceneUnderWater(c*S.cell,r*S.cell,y));
    if (!part || !routeClear(part)) {
      draw();
      return msg('Нет сухого пути между точками '+i+' и '+(i+1)+'. Сместите точку от берега.', 'warn');
    }
    // Укрупняем опоры перед сглаживанием. У воды оставляем исходный путь.
    const sparse=part.filter((p,j)=>j%5===0 || j===part.length-1);
    const smooth=roadSmooth(sparse,1);
    const gentle=smooth.every((p,k)=>{
      if (!k) return true;
      const a=smooth[k-1];
      const rise=Math.abs(sceneHeightAt(p.c*8,p.r*8)-sceneHeightAt(a.c*8,a.r*8));
      return rise <= Math.max(1, Math.hypot(p.r-a.r,p.c-a.c)*8*Math.tan(S.brush.maxGrade*Math.PI/180)*1.5);
    });
    const chosen=$('roadSmoothChk').checked && gentle && routeClear(smooth) ? smooth : part;
    for (let j=i===1?0:1; j<chosen.length; j++) line.push(chosen[j]);
  }
  extraPlan={points:S.road,count:S.road.length,last:S.road.at(-1),grade:S.brush.maxGrade,line};
  $('extraRoute').blur();
  draw();
  msg('Предпросмотр трассы по рельефу. Enter применит её, Esc сбросит.', 'ok');
};
$('roadSmoothChk').addEventListener('change',()=>{extraPlan=null; draw();});

$('extraTrees').onclick = () => {
  if (!SCN.scene || !S.h) return msg('Нужна карта с dynamicscene.xml.', 'warn');
  const limit=Math.min(12000,Math.max(0,Math.floor(+$('extraLimit').value)));
  const count=SCN.trees.filter(t=>!t.gone).length;
  if (!(limit>count)) return msg('Лимит деревьев уже достигнут.', 'warn');
  if (!confirm('Добавить рощи по всей карте? Здания и квестовые площадки не учитываются. Ctrl+Z отменит посадку.')) return;
  const groups=treeGroupsFor(TIL.region);
  const world=S.n*S.cell, step=+$('treeStep').value;
  const seed=extraSeed();
  let state=seed, added=0;
  const rnd=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296);
  const elev=y=>(y-S.lo)/(S.hi-S.lo);
  strokeBegin();
  touchTrees();
  // Случайный порядок не оставляет полкарты пустой при исчерпании лимита.
  for (let j=0; j<world*world/7000 && count+added<limit; j++) {
    const x=rnd()*world,z=rnd()*world;
    const e=elev(sceneHeightAt(x,z));
    const bank=[[48,0],[-48,0],[0,48],[0,-48]].some(([dx,dz])=>
      sceneUnderWater(x+dx,z+dz,sceneHeightAt(x+dx,z+dz)));
    const wet=extraHabitat(x,z,e,seed,fbm)+(bank ? .13 : 0);
    if (wet<.50 || e>.8 || sceneSlopeAt(x,z)>29) continue;
    const group=groups[Math.floor(rnd()*groups.length)];
    plantTrees({x,z,world,step,rnd,group,radius:step*(1.4+rnd()*1.6),nextId:SCN.nextId,
      heightAt:sceneHeightAt,slopeAt:sceneSlopeAt,underWater:sceneUnderWater,
      roadNear:(a,b)=>sceneRoadNear(a,b,19),
      crowded:(a,b,d)=>count+added>=limit || sceneCrowded(a,b,d) ||
        (WLD.grid && worldCrowded(a,b,9)) || elev(sceneHeightAt(a,b))>.82,
      planted:t=>{
        SCN.trees.push(t); sceneGridAdd(SCN.trees.length-1);
        SCN.nextId=t.id+1; SCN.planted++; added++;
      }});
  }
  if (!added) { S.stroke=null; return msg('Нет подходящих мест для рощ.', 'warn'); }
  SCN.dirty=true;
  strokeEnd(); sceneInvalidate(); updatePending(); draw();
  msg('Деревьев добавлено '+added+', всего '+(count+added)+'. Ctrl+Z отменит посадку.', 'ok');
};
