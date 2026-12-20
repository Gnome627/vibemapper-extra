'use strict';

const landscapeChoices = {
  valleys: ['Две долины соединены перевалом. По дну удобно прокладывать дороги.',230,300,800,60,60],
  hills: ['Небольшие подъёмы и широкие пологие склоны для езды вне дорог.',230,140,950,29,68],
  peaks: ['Высокие хребты, крутые склоны и мало ровных площадок.',230,470,750,82,30],
  classic: ['Равнины чередуются с холмами разной высоты. Подходит для поселений.',230,300,800,60,60]
};
const lightChoices = {
  haze:'Светлая дымка у горизонта и приглушённые зелёные оттенки.',
  steppe:'Золотистая земля, тёплый воздух и выгоревшая трава.',
  cold:'Голубоватая даль и прохладные тени на скалах и снегу.',
  clear:'Цвета неба и освещение из стандартной ясной погоды игры.'
};
const tabNames={relief:'Рельеф',roads:'Дороги',water:'Вода',tiles:'Грунт',objects:'Природа',texture:'Свет'};
for (const el of document.querySelectorAll('#tabs button')) {
  const title=tabNames[el.dataset.tab];
  el.append(title);
  el.setAttribute('aria-label',title);
}
$('extraLand').onchange=()=>{
  const [text,...values]=landscapeChoices[$('extraLand').value];
  $('landNote').textContent=text;
  ['genBase','genRelief','genScale','genRough','genFlat'].forEach((id,i)=>$(id).value=values[i]);
  syncSliders();
};
$('extraLand').onchange();
$('extraWeather').onchange=()=>{ $('lightNote').textContent=lightChoices[$('extraWeather').value]; };
$('extraWeather').onchange();
$('buildRoad').onclick=applyRoad;
$('clearRoad').onclick=cancelRoad;
$('openGame').onclick=pickFolder;
$('newMapBox').onclick=()=>{
  if (SAVING || TEX.busy) return msg('Дождитесь окончания записи.', 'warn');
  $('newFeedback').textContent='';
  $('newDialog').showModal();
};
$('newCancel').onclick=()=>$('newDialog').close();
$('newDialog').oncancel=e=>{ if ($('newGo').disabled) e.preventDefault(); };
$('newDialog').onkeydown=e=>e.stopPropagation();
$('undo').title='Отменить (Ctrl+Z)';
$('redo').title='Вернуть (Ctrl+Y)';
$('save').title='Текстуры записываются отдельно на вкладке «Свет»';

// Изолинии высот для стартового экрана.
if (document.body.classList.contains('waiting')) {
  const canvas=$('contours'), w=canvas.width=1500, h=canvas.height=900;
  const ctx=canvas.getContext('2d');
  const pixels=ctx.createImageData(w,h);
  for(let y=0;y<h;y++) for(let x=0;x<w;x++){
    const height=fbm(x/530,y/530,7331,3)*36;
    const delta=Math.abs(height-Math.round(height));
    if(delta>.08) continue;
    const i=(y*w+x)*4;
    pixels.data[i]=122; pixels.data[i+1]=185; pixels.data[i+2]=184;
    pixels.data[i+3]=(1-delta/.08)*(Math.round(height)%5===0?165:74);
  }
  ctx.putImageData(pixels,0,0);
}
