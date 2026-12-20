'use strict';

function regionTitle(key) {
  return {region1:'Смешанный лес',region2:'Сухое редколесье',region3:'Тропики',region4:'Пустыня'}[key] || key;
}

// Две сквозные долины и поперечная седловина. Расстояния в метрах.
// Исходный генератор даёт фактуру отрогов, полоса дна остаётся проезжей.
function extraValleys(h, n, opts, noise) {
  const {seed, base, relief, flatness, scale} = opts;
  const phase = (seed % 997) * 0.013;
  const width = Math.min(scale, n * 1.8);
  const floor = width * (0.06 + flatness * 0.002);
  const ease = x => (x = Math.max(0, Math.min(1, x)), x*x*(3-2*x));
  for (let r = 0; r < n; r++) {
    const z = r * 8, v = r / n;
    const bend = Math.sin(phase + v*7) * .11 + Math.sin(v*15 - phase) * .037;
    for (let c = 0; c < n; c++) {
      const x = c * 8, u = c / n;
      const a = Math.abs(u - .27 - bend);
      const b = Math.abs(u - .74 + bend*.75);
      const pass = Math.abs(v - .5 - .12*Math.sin(u*8 + phase));
      const dist = Math.min(a,b,pass) * n*8;
      const i = r*n+c;
      const fine = noise(x/310,z/310,seed+317,3);
      const edge = ease((dist-floor)/(width*(.62 + fine*.6)));
      const low = base + Math.min(32, relief*.14)*(.5+.33*Math.sin(v*7+phase)+.17*Math.sin(u*8))
        + (fine-.5)*9;
      const high = base + relief*(.46 + .22*fine) + (h[i]-base)*.33;
      h[i] = Math.max(0, low + (high-low)*edge);
    }
  }
}

// Крупные пятна одинаковы для тайлов, лайтмапов и рощ.
function extraHabitat(x,z,elev,seed,noise) {
  return .72*noise(x/410,z/410,seed+57,3) + .28*noise(x/124,z/124,seed+103,2)
    + (.38-elev)*.32;
}

// A* по сетке высот. Цена подъёма растёт квадратично, короткие выемки
// допустимы. Вода запрещена, включая диагональный срез угла.
function extraRoute(h,n,start,end,grade,wet) {
  const index = p => Math.round(p.r)*n + Math.round(p.c);
  const src = index(start), dst = index(end);
  const tr = Math.floor(dst/n), tc = dst%n;
  const cost = new Float64Array(n*n).fill(Infinity);
  const prev = new Int32Array(n*n).fill(-1);
  const state = new Uint8Array(n*n);
  function blocked(i) {
    if (!state[i]) state[i] = wet(i%n, Math.floor(i/n),h[i]) ? 2 : 1;
    return state[i] === 2;
  }
  if (blocked(src) || blocked(dst)) return null;
  if (src === dst) return [start,end];
  const heap = [];
  function push(i,f) {
    let k = heap.length;
    while (k && heap[(k-1)>>1].f > f) {
      heap[k] = heap[(k-1)>>1];
      k = (k-1)>>1;
    }
    heap[k] = {i,f};
  }
  function pop() {
    const top = heap[0], tail = heap.pop();
    if (heap.length) {
      let k = 0;
      while (2*k+1 < heap.length) {
        let j = 2*k+1;
        if (j+1 < heap.length && heap[j+1].f < heap[j].f) j++;
        if (tail.f <= heap[j].f) break;
        heap[k] = heap[j]; k = j;
      }
      heap[k] = tail;
    }
    return top.i;
  }
  const rise = 8*Math.tan(Math.max(1,grade)*Math.PI/180);
  cost[src] = 0;
  push(src,0);
  while (heap.length) {
    const i = pop();
    if (i === dst) {
      const line = [end];
      for (let j = prev[i]; j !== src; j = prev[j])
        line.push({r:Math.floor(j/n), c:j%n});
      line.push(start);
      return line.reverse();
    }
    if (state[i] === 3) continue;
    state[i] = 3;
    const r = Math.floor(i/n), c = i%n;
    for (let dr=-1; dr<=1; dr++) for (let dc=-1; dc<=1; dc++) {
      if (r+dr<0 || r+dr>=n || c+dc<0 || c+dc>=n || !(dr||dc)) continue;
      const j = i+dr*n+dc;
      if (state[j] === 3 || blocked(j)) continue;
      if (dr && dc && (blocked(i+dc) || blocked(i+dr*n))) continue;
      const d = dr && dc ? Math.SQRT2 : 1;
      const slope = Math.abs(h[i]-h[j])/(rise*d);
      const turn = prev[i]>=0 && i-prev[i] !== j-i ? .75 : 0;
      const next = cost[i]+d*(1+.6*slope*slope)+turn;
      if (next >= cost[j]) continue;
      prev[j]=i; cost[j]=next;
      push(j,next+Math.hypot(tr-r-dr,tc-c-dc));
    }
  }
  return null;
}

if (typeof module !== 'undefined') module.exports = {extraRoute,extraValleys,extraHabitat};
