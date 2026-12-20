'use strict';
// Вся генерация работает на сетке игры (8 м). Уменьшается только разрешение освещения.
function terrain(p){
  const n=p.size*128, world=n*8, side=n/4, seed=p.seed;
  const h=new Float32Array(n*n), w=new Uint16Array(side*side);
  const layers=p.layers.filter(l=>l.visible);
  const brush=(c,r,rad,fn)=>{
    for(let z=Math.max(0,Math.floor(r-rad)); z<=Math.min(n-1,r+rad);z++)
      for(let x=Math.max(0,Math.floor(c-rad));x<=Math.min(n-1,c+rad);x++){
        const d=Math.sqrt((z-r)**2+(x-c)**2)/rad;
        if(d<=1)fn(z*n+x,d,x,z);
      }
  };
  const ease=v=>sstep(clamp01(v));
  for(let r=0;r<n;r++)for(let c=0;c<n;c++)
    h[r*n+c]=252+p.relief*(fbm(c/67,r/67,seed,5)-.5)*1.7;
  for(const l of layers.filter(l=>phaseOf(l.type)===0)){
    const [x,y]=l.points[0];
    brush(x*(n-1),(1-y)*(n-1),n*l.radius/100,(i,d,c,r)=>{
      if(l.type==='mountain'){
        const fold=ridged(c/54,r/54,seed+17,5);
        h[i]+=l.height*ease(1-d)*(.41+fold*.92);
      }else if(l.type==='hill')h[i]+=l.height*ease(1-d)*(.82+fbm(c/55,r/55,seed,3)*.36);
      else {
        const pad=l.type==='pad';
        h[i]+=(l.level+(pad?0:(fbm(c/60,r/60,seed,3)-.5)*15)-h[i])*ease((1-d)/(pad?.29:.55));
      }
    });
  }
  const waterIndex=(x,z)=>(z>>2)*side+(x>>2);
  const wet=(x,z)=>w[waterIndex(x,z)]*.12>h[z*n+x];
  for(const l of layers.filter(l=>phaseOf(l.type)===1)){
    const [cx,cy]=l.points[0], q=Math.round(l.level/.12);
    function bed(i,d,x,z){
      const reach=l.type==='river'?Math.max(1.5,190/l.width):.65;
      if(d>1+reach)return;
      // Стыки реки и озера одного уровня не должны образовывать дамбу.
      if(w[waterIndex(x,z)]===q && h[i]<l.level && d>1)return;
      const t=clamp01((d-1)/reach);
      const shore=l.level-l.depth*ease((1-d)/.87)+Math.sin(Math.PI*t)*3;
      const target=shore+(h[i]-shore)*ease(t);
      h[i]=w[waterIndex(x,z)]===q && h[i]<l.level ? Math.min(h[i],target) : target;
      if(d<=1.06)w[waterIndex(x,z)]=q;
    }
    if(l.type==='river'){
      const pts=pathFor(l,n),radius=l.width/16;
      const extent=1+Math.max(1.5,190/l.width);
      const distance=new Float32Array(n*n).fill(10);
      for(let j=1;j<pts.length;j++){
        const a=pts[j-1],b=pts[j],steps=Math.max(1,Math.ceil(Math.hypot(a.c-b.c,a.r-b.r)));
        for(let k=0;k<=steps;k++)
          brush(a.c+(b.c-a.c)*k/steps,a.r+(b.r-a.r)*k/steps,radius*extent,(i,d)=>distance[i]=Math.min(distance[i],d*extent));
      }
      for(let i=0;i<distance.length;i++)if(distance[i]<extent)bed(i,distance[i],i%n,Math.floor(i/n));
    }else if(l.type==='lake'){
      brush(cx*(n-1),(1-cy)*(n-1),n*l.radius*.02,(i,d,x,z)=>
        bed(i,d*2+(fbm(x/30,z/30,seed,3)-.5)*.42,x,z));
    }else{
      for(let z=0;z<n;z++)for(let x=0;x<n;x++){
        const delta={south:(1-cy)*n-z,north:z-(1-cy)*n,east:x-cx*n,west:cx*n-x}[l.edge];
        if(delta> -n*.12)bed(z*n+x,Math.max(0,1-delta/(n*.09)+(fbm(x/60,z/60,seed,4)-.5)*.85),x,z);
      }
    }
  }

  // Многоугольники заполняются по строкам. Последняя видимая зона имеет приоритет.
  const mask=new Uint8Array(n*n);
  const areas=layers.filter(l=>zones.includes(l.type));
  areas.forEach((l,k)=>{
    const pts=l.points.map(([x,y])=>[x*n,(1-y)*n]);
    for(let z=0;z<n;z++){
      const hits=[];
      for(let j=0;j<pts.length;j++){
        const [x,y]=pts[j],[u,v]=pts[(j+1)%pts.length];
        if((y>z)!==(v>z))hits.push(x+(u-x)*(z-y)/(v-y));
      }
      hits.sort((a,b)=>a-b);
      for(let i=0;i<hits.length;i+=2)mask.fill(k+1,z*n+Math.ceil(hits[i]),z*n+Math.ceil(hits[i+1]));
    }
  });
  // Прореживаем природные зоны у кромки и оставляем просветы.
  const edge=new Uint8Array(n*n);
  for(let i=0;i<mask.length;i++)if(mask[i]){
    edge[i]=i<n||i%n===0||mask[i]!==mask[i-1]||mask[i]!==mask[i-n]?1:Math.min(15,1+Math.min(edge[i-1],edge[i-n]));
  }
  for(let i=mask.length-1;i>=0;i--)if(mask[i]){
    edge[i]=i>=mask.length-n||i%n===n-1||mask[i]!==mask[i+1]||mask[i]!==mask[i+n]?1:Math.min(edge[i],edge[i+1]+1,edge[i+n]+1);
  }
  for(let i=0;i<mask.length;i++)if(mask[i]&&edge[i]<12&&areas[mask[i]-1].type!=='city'){
    if(edge[i]<fbm((i%n)/12,Math.floor(i/n)/12,seed+93,3)*10)mask[i]=0;
  }
  // Мягкий переход к городской площадке внутри границы, без затопления берегов.
  const town=new Float32Array(n*n);
  for(let i=0;i<mask.length;i++)if(areas[mask[i]-1]?.type==='city'&&!wet(i%n,Math.floor(i/n)))town[i]=9;
  for(let i=n+1;i<town.length;i++)if(town[i])town[i]=Math.min(town[i],town[i-n]+1,town[i-1]+1);
  for(let i=town.length-n-2;i>=0;i--)if(town[i]){
    town[i]=Math.min(town[i],town[i+n]+1,town[i+1]+1);
    h[i]+=(areas[mask[i]-1].level-h[i])*ease(town[i]/9);
  }

  const nodes=[],segs=[],roads=[];
  let crossings=0, length=0;
  for(const l of layers.filter(l=>l.type==='road')){
    const line=pathFor(l,n), highway=l.set.includes('highway');
    const points=roadResample(line.map(a=>({x:a.c*8,z:a.r*8})),roadStep(l.set));
    if(points.length<2)continue;
    const chain=roadMakeChain(points,{set:l.set,existing:nodes.map(a=>a.name)});
    if(nodes.length+chain.length>60000)throw Error('Слишком длинная дорожная сеть');
    chain.forEach((a,i)=>{
      const id=100000000+(nodes.length+i)*4;
      a.name='RoadNode'+id;a.back=i?'RoadNode'+(id-4):null;a.fwd=i+1<chain.length?'RoadNode'+(id+4):null;
    });
    nodes.push(...chain);
    roads.push({points,highway});
    for(let j=1;j<points.length;j++){
      const a=points[j-1],b=points[j];
      length+=Math.hypot(a.x-b.x,a.z-b.z);
      segs.push({x1:a.x,z1:a.z,x2:b.x,z2:b.z,kind:highway?'highway':'dirt'});
    }
    roadApply(h,n,line,{roadWidth:highway?14:10,maxGrade:l.grade,strength:100,verge:34,embank:1});

  }
  crossings=roads.filter(({points})=>points.some(a=>wet(Math.round(a.x/8),Math.round(a.z/8)))).length;
  const segments=segs.map(a=>[a.x1,a.z1,a.x2,a.z2]);
  const idx=grassRoadIndex(segments);
  const near=(x,z)=>grassRoadDistance(idx,x,z);
  const zone=(x,z)=>areas[mask[z*n+x]-1];
  const trees=[],rocks=[],sprites=[];
  const species=treeGroupsFor(p.region);

  const group=natureGroupsFor(p.region).find(g=>g.kind==='stone'&&g.id.includes('stones')) ||
    natureGroupsFor(p.region).find(g=>g.kind==='stone') || natureGroupById('r1_stones_bold');

  // Один кандидат на ячейку со сдвигом, после отбора — равномерное ограничение бюджета.
  const candidates=[];
  for(let z=2;z<n-1;z+=2)for(let x=2;x<n-1;x+=2){
    const l=zone(x,z);
    if(!l||l.type==='city'||wet(x,z))continue;
    const stone=l.type==='rock';
    // Изменение одной границы не переносит деревья в соседних зонах.
    const local=grassRng(tgHash(x,z,seed));
    const spacing=p.region==='region2'||p.region==='region4'?12:6;
    if(stone && (x%spacing||z%spacing))continue;
    const noise=fbm(x/19,z/19,seed+40,3);
    if(local()>l.density/100*clamp01((noise-.32)*2.8))continue;
    const jitter=stone?spacing*2.5:8;
    const X=x*8+(local()-.5)*jitter,Z=z*8+(local()-.5)*jitter;
    const c=Math.floor(X/8),r=Math.floor(Z/8);
    if(c>=n||r>=n||zone(c,r)!==l||wet(c,r)||w[waterIndex(c,r)]*.12>heightAt(h,n,Z/8,X/8))continue;
    if(near(X,Z)<(stone?(spacing===12?64:36):20)||gradAt(h,n,z,x).slope>(stone?42:32))continue;
    const rank=local();
    candidates.push({X,Z,stone,rank,noise});
  }
  candidates.sort((a,b)=>a.rank-b.rank);
  for(const {X,Z,stone,noise,rank} of candidates){
    const rng=grassRng(rank);
    if(stone){
      if(rocks.length>=2200)continue;
      const item=makeNature(group,Math.floor(rng()*group.items.length),rocks.length+613,X,Z,rng()*6.283,1);
      rocks.push(item);
    }else{
      if(trees.length>=6500)continue;
      const g=species[Math.min(species.length-1,Math.floor((noise*.6+rng()*.4)*species.length))];
      trees.push(makeTree(g,Math.floor(rng()*g.items.length),trees.length+1,X,heightAt(h,n,Z/8,X/8),Z,rng()*6.283));
    }
    sprites.push({x:X,z:Z,stone,size:stone?19:28});
  }
  return {n,world,side,h,w,wet,zone,near,mask,areas,nodes,segs,roads,segments,trees,rocks,sprites,crossings,length};
}

function cover(p,g,size){
  const {h,n,w,side,world}=g;
  const climate={region1:[0,0],region2:[.09,-.15],region3:[.18,.22],region4:[.26,-.4]}[p.region];
  const albedo=buildAlbedo(h,n,w,side,{
    temp:clamp01({haze:.48,steppe:.82,cold:.26,sunny:.65}[p.weather]+climate[0]),
    hum:clamp01(p.humidity/100+climate[1]+(p.grass-45)*.002),seed:p.seed,
    roadTint:buildRoadTint(g.segs,world,size),objShade:buildObjectShade(g.sprites,world,size,1)
  },size);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const c=Math.floor(x*n/size),r=Math.floor((size-1-y)*n/size);
    const l=g.zone(c,r);
    if(!l||g.wet(c,r)||g.near(c*8,r*8)<13)continue;
    const k=(y*size+x)*3;
    const color={forest:[53,90,44],rock:[141,137,126],city:[169,148,124]}[l.type];
    const strength=(l.type==='city'?.78:.49)*(.74+.4*valueNoise(c/4,r/4,p.seed));
    for(let i=0;i<3;i++)albedo[k+i]+=(color[i]-albedo[k+i])*strength;
  }
  return albedo;
}

function weatherColor(p,tag,time){
  const tint={haze:[1,1,1],sunny:[1.05,1.02,.99],cold:[.82,.96,1.16],steppe:[1.12,1,.78]}[p.weather];
  const f=p.fog/100;
  return NM_HAZE[tag][NM_WHEN.indexOf(time)].map((v,i)=>{
    const light=tag==='Diffuse'?1.15-.5*f:tag==='Ambient'?.95+.24*f:1;
    const air=tag==='Fog'||tag==='Sky';
    return Math.min(255,Math.round(v*tint[i]*light*(air?(.86+.36*f):1)));
  });
}
function renderTime(p,g,base,size,time){
  const def=TIME_DEFAULTS[time], light=lightingFor(nmBuildSsl('preview',p.size*8,'preview'),'','');
  const sun=sunDirection(p.sun,light.ascention[def.ascention]);
  const key=time+':'+p.sun;
  if(g.shadowKey!==key){
    g.shadow=buildShadow(g.h,g.n,sun,def.softness,1);
    g.shadowKey=key;
  }
  const shadow=g.shadow;
  const img=shadeTime(base,g.h,g.n,g.w,g.side,sun,shadow,{
    ambient:weatherColor(p,'Ambient',time),diffuse:weatherColor(p,'Diffuse',time),
    exposure:def.exposure*p.exposure/100,ambientMix:def.ambientMix+.002*p.fog
  },size);
  for(let i=0;i<img.length;i+=3){
    const lum=img[i]*.3+img[i+1]*.59+img[i+2]*.11;
    const glow=p.bloom*.002*Math.max(0,lum-85);
    for(let c=0;c<3;c++){
      const mix=(lum*[1.22,1.04,.76][c]-img[i+c])*p.sepia*.005;
      img[i+c]=Math.min(255,Math.max(0,img[i+c]+mix+glow));
    }
  }
  return img;
}
