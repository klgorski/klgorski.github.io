/* Workout replays on /fitness/: pool swims racing along one 25-yard line, and
 * runs of one type moving along their elevation profiles with pace below.
 *
 * Reads assets/data/replay.json (distance, elevation relative to the start and
 * pool splits; no positions, no heart rate). That file is built on Karl's
 * computer from the local streams, NOT by the daily sync, which has none.
 * Needs D3 v7. Independent of running.js and forecast.js except that the runs
 * follow the page's #filter-unit switch.
 */
(() => {
"use strict";
const $ = id => document.getElementById(id);
const DATA_URL = document.currentScript.dataset.src;
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const mmss = s => { s = Math.round(s); return s >= 3600 ? `${Math.floor(s/3600)}:${String(Math.floor(s%3600/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}` : `${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`; };
const day = s => new Date(s + 'T00:00:00');
const short = d3.timeFormat('%b %-d'), full = d3.timeFormat('%b %-d, %Y');
const ramp = (a, b) => d3.interpolateLab(a, b);
const BLUE = ramp('#84b9f3', '#0e3d7e'), ORANGE = ramp('#ee9a72', '#7a2c0c');
const shade = (scale, i, n) => scale(n < 2 ? 1 : i / (n - 1));

/* A row of buttons where one is pressed. */
function segment(id, options, value, onPick) {
  const box = d3.select('#' + id);
  const paint = () => box.selectAll('button').data(options).join('button')
    .attr('type', 'button').text(o => o[1]).attr('aria-pressed', o => o[0] === value)
    .on('click', (e, o) => { value = o[0]; paint(); onPick(value); });
  paint();
}

/* Play button, clock and slider for one demo. */
function player(p, onTick) {
  const me = { t: 0, end: 1, speed: 1, on: false, last: 0,
    set(t) { me.t = Math.max(0, Math.min(me.end, t)); $(p + '-seek').value = me.t; $(p + '-clock').textContent = mmss(me.t);
      $(p + '-seek').setAttribute('aria-valuetext', mmss(me.t)); onTick(me.t); },
    length(end) { me.end = end; $(p + '-seek').max = end; },
    play(on) { me.on = on; me.last = 0; $(p + '-play').textContent = on ? 'Pause' : me.t >= me.end ? 'Replay' : 'Play'; if (on) requestAnimationFrame(me.step); },
    step(now) { if (!me.on) return; if (me.last) me.set(me.t + Math.min(100, now - me.last) / 1000 * me.speed); me.last = now;
      if (me.t >= me.end) me.play(false); else requestAnimationFrame(me.step); } };
  $(p + '-play').onclick = () => { if (!me.on && me.t >= me.end) me.set(0); me.play(!me.on); };
  $(p + '-seek').oninput = e => { me.play(false); me.set(+e.target.value); me.play(false); };
  return me;
}
function autoplay(node, pl) {
  if (still) return;
  const io = new IntersectionObserver(es => { if (es[0].isIntersecting) { io.disconnect(); pl.set(0); pl.play(true); } }, { threshold: .6 });
  io.observe(node);
}

const tip = $('replay-tip');
function showTip(e, head, rows) {
  tip.replaceChildren();
  const h = document.createElement('div'); h.className = 'h'; h.textContent = head; tip.append(h);
  for (const [color, value, label] of rows) {
    const r = document.createElement('div'), i = document.createElement('i'), b = document.createElement('b'), s = document.createElement('span');
    i.style.background = color; b.textContent = value; s.textContent = label; r.append(i, b, s); tip.append(r);
  }
  tip.style.display = 'block';
  const w = tip.offsetWidth, hh = tip.offsetHeight;
  tip.style.left = Math.max(8, e.clientX + 16 + w > innerWidth ? e.clientX - w - 16 : e.clientX + 16) + 'px';
  tip.style.top = Math.max(8, Math.min(innerHeight - hh - 8, e.clientY + 14)) + 'px';
}
const hideTip = () => { tip.style.display = 'none'; };

/* Fill a table: rows of {on, color, name, cells, pick}. */
function table(id, heads, rows) {
  const t = d3.select('#' + id);
  t.selectAll('thead').data([0]).join('thead').selectAll('tr').data([0]).join('tr').selectAll('th').data(heads).join('th').attr('scope', 'col').text(d => d);
  const tr = t.selectAll('tbody').data([0]).join('tbody').selectAll('tr').data(rows, d => d.key).join(enter => {
    const r = enter.append('tr'), b = r.append('td').append('button').attr('type', 'button'); b.append('i'); b.append('span'); return r; })
    .order().classed('on', d => d.on);
  tr.select('button').attr('aria-pressed', d => d.on).on('click', (e, d) => d.pick());
  tr.select('i').style('background', d => d.color);
  tr.select('span').text(d => d.name);
  tr.selectAll('td.v').data(d => d.cells).join('td').attr('class', d => d && d.best ? 'v best' : 'v').text(d => d && d.text !== undefined ? d.text : d);
}

/* ------------------------------------------------------------------ swims */
function swimDemo(data) {
  const S = { yd: 100, pick: 'typical', count: 0, layout: 'line', focus: null };
  let all = [], shown = [], x, y, dots, names;
  const svg = d3.select('#s-pool'), trend = d3.select('#s-trend');
  const pl = player('s', tick); pl.speed = 10;

  /* Yards swum and current length at clock t; the watch times whole lengths, so speed is even inside one. */
  function where(r, t) {
    let i = 0, s = t;
    while (i < r.splits.length && s >= r.splits[i]) s -= r.splits[i++];
    if (i >= r.splits.length) return { yards: r.yd, at: r.splits.length % 2 ? 25 : 0, i: r.splits.length - 1, done: true };
    const f = s / r.splits[i];
    return { yards: (i + f) * 25, at: 25 * (i % 2 ? 1 - f : f), i, done: false };
  }
  const per100 = s => mmss(s * 4);

  function choose() {
    all = data.swims.flatMap(w => {
      const reps = w.reps.filter(r => r.yd === S.yd).sort((a, b) => a.secs - b.secs);
      if (!reps.length) return [];
      const r = S.pick === 'best' ? reps[0] : reps[Math.floor((reps.length - 1) / 2)];
      return [{ ...r, date: day(w.date), key: w.date, others: reps, n: reps.length }];
    });
    all.forEach((d, i) => { d.color = shade(BLUE, i, all.length); });
    shown = S.count ? all.slice(-S.count) : all;
    if (!shown.some(d => d.key === S.focus)) S.focus = shown.at(-1).key;
    pl.length(d3.max(shown, d => d.secs));
    $('s-old').textContent = short(shown[0].date); $('s-new').textContent = short(shown.at(-1).date);
    $('s-trend-title').textContent = `${S.yd} yd time`;
  }

  function draw() {
    const W = svg.node().clientWidth, lanes = S.layout === 'lanes';
    const m = { l: lanes ? 58 : 16, r: lanes ? 50 : 16 }, rowH = 24, H = lanes ? shown.length * rowH + 44 : 150;
    svg.attr('height', H).attr('viewBox', `0 0 ${W} ${H}`);
    x = d3.scaleLinear([0, 25], [m.l, W - m.r]);
    y = i => lanes ? 14 + i * rowH : 72;
    const base = lanes ? H - 30 : 72;
    svg.selectAll('g.ticks').data([0]).join('g').attr('class', 'ticks').selectAll('text').data([0, 5, 10, 15, 20, 25]).join('text')
      .attr('x', d => x(d)).attr('y', H - 8).attr('text-anchor', d => d === 0 ? 'start' : d === 25 ? 'end' : 'middle').text(d => d === 0 ? 'Start' : d === 25 ? '25 yd' : d);
    svg.selectAll('g.walls').data([0]).join('g').attr('class', 'walls').selectAll('line').data([0, 25]).join('line')
      .attr('x1', d => x(d)).attr('x2', d => x(d)).attr('y1', lanes ? 2 : 48).attr('y2', lanes ? base + 4 : 96).attr('stroke', '#52514e').attr('stroke-width', 2);
    svg.selectAll('g.water').data([0]).join('g').attr('class', 'water').selectAll('line').data(lanes ? shown : [0]).join('line')
      .attr('x1', x(0)).attr('x2', x(25)).attr('y1', (d, i) => y(i)).attr('y2', (d, i) => y(i)).attr('stroke', lanes ? '#e1e0d9' : '#c3c2b7').attr('stroke-width', lanes ? 1 : 2);
    svg.selectAll('g.dates').data([0]).join('g').attr('class', 'dates').selectAll('text').data(lanes ? shown : []).join('text')
      .attr('x', 0).attr('y', (d, i) => y(i) + 4).attr('class', d => d.key === S.focus ? 'strong' : null).text(d => short(d.date));
    svg.selectAll('g.times').data([0]).join('g').attr('class', 'times').selectAll('text').data(lanes ? shown : []).join('text')
      .attr('x', W).attr('text-anchor', 'end').attr('y', (d, i) => y(i) + 4);
    dots = svg.selectAll('g.dots').data([0]).join('g').attr('class', 'dots').selectAll('circle').data(shown, d => d.key).join('circle')
      .attr('r', d => d.key === S.focus ? 10 : 7).attr('stroke-width', d => d.key === S.focus ? 2.5 : 1.5);
    dots.filter(d => d.key === S.focus).raise();
    names = svg.selectAll('text.name').data(lanes ? [] : ['focus', 'lead']).join('text').attr('class', d => d === 'focus' ? 'name strong halo' : 'name halo');
    names.raise();
    drawTrend(); said(); tick(pl.t);
  }

  function tick(t) {
    if (!dots) return;
    shown.forEach((d, i) => { d.now = where(d, t); d.cx = x(d.now.at); d.cy = y(i); });
    dots.attr('cx', d => d.cx).attr('cy', d => d.cy)
      .attr('fill', d => d.now.done ? '#fff' : d.color).attr('stroke', d => d.now.done ? d.color : d.key === S.focus ? '#0b0b0b' : '#fff');
    svg.selectAll('g.times text').text(d => d.now.done ? mmss(d.secs) : `${Math.floor(d.now.yards)} yd`);
    const f = shown.find(d => d.key === S.focus), lead = d3.greatest(shown, d => d.now.done ? 1e6 - d.secs : d.now.yards), W = svg.node().clientWidth;
    const put = (sel, d, dy, text) => sel.attr('y', dy).text(text).attr('x', d.cx).attr('text-anchor', d.cx < 130 ? 'start' : d.cx > W - 130 ? 'end' : 'middle');
    names.each(function (k) {
      const d = k === 'focus' ? f : lead;
      put(d3.select(this), d, k === 'focus' ? 40 : 112, k === 'focus'
        ? `${short(d.date)} · ${d.now.done ? 'finished in ' + mmss(d.secs) : per100(d.splits[d.now.i]) + ' per 100 yd'}`
        : lead === f ? '' : `${d.now.done ? 'First home' : 'Leading'}: ${short(d.date)}`);
    });
  }

  function said() {
    const d = shown.find(q => q.key === S.focus);
    $('s-said').textContent = `${short(d.date)} · ${mmss(d.secs)} · lengths ${d.splits.map(s => Math.round(s)).join(', ')} s`;
  }
  const focus = k => { S.focus = k; if (!shown.some(d => d.key === k)) return; draw(); };

  function drawTrend() {
    const W = trend.node().clientWidth, H = 190, m = { l: 44, r: 12, t: 10, b: 26 };
    trend.attr('height', H).attr('viewBox', `0 0 ${W} ${H}`);
    const tx = d3.scaleTime(d3.extent(all, d => d.date), [m.l + 8, W - m.r - 8]);
    const reps = all.flatMap(d => d.others.map(r => ({ d, secs: r.secs })));
    const ty = d3.scaleLinear(d3.extent(reps, r => r.secs), [m.t + 6, H - m.b - 6]);
    const step = [2, 5, 10, 15, 20, 30].find(s => (ty.domain()[1] - ty.domain()[0]) / s <= 5) || 60;
    const ticks = d3.range(Math.ceil(ty.domain()[0] / step) * step, ty.domain()[1] + 1, step);
    const g = trend.selectAll('g.axis').data(['y', 'x']).join('g').attr('class', 'axis');
    g.filter(d => d === 'y').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(ty).tickValues(ticks).tickFormat(mmss).tickSize(-(W - m.l - m.r)).tickPadding(8));
    g.filter(d => d === 'x').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(tx).ticks(W < 500 ? 4 : 7).tickFormat(short).tickSize(0).tickPadding(8));
    trend.selectAll('circle.rep').data(reps).join('circle').attr('class', 'rep').attr('r', 3).attr('fill', '#c3c2b7').attr('cx', r => tx(r.d.date)).attr('cy', r => ty(r.secs));
    trend.selectAll('path.t').data([all]).join('path').attr('class', 't').attr('fill', 'none').attr('stroke', '#2a78d6').attr('stroke-width', 1.5).attr('stroke-opacity', .45)
      .attr('d', d3.line(d => tx(d.date), d => ty(d.secs)));
    trend.selectAll('circle.pick').data(all, d => d.key).join('circle').attr('class', 'pick').attr('r', d => d.key === S.focus ? 8 : 5)
      .attr('fill', d => d.color).attr('fill-opacity', d => shown.includes(d) ? 1 : .3).attr('stroke', d => d.key === S.focus ? '#0b0b0b' : '#fff').attr('stroke-width', 2)
      .attr('cx', d => tx(d.date)).attr('cy', d => ty(d.secs));
    trend.selectAll('circle.pick,circle.rep').raise(); trend.selectAll('circle.pick').raise();
    const near = e => d3.least(all, d => Math.abs(tx(d.date) - d3.pointer(e, trend.node())[0]));
    trend.style('cursor', 'pointer').on('pointermove', e => { const d = near(e);
      showTip(e, full(d.date), [[d.color, mmss(d.secs), S.pick === 'best' ? 'best that day' : 'typical that day'], ['#c3c2b7', String(d.n), d.n === 1 ? `swim of ${S.yd} yd` : `swims of ${S.yd} yd, ${mmss(d.others[0].secs)} to ${mmss(d.others.at(-1).secs)}`]]); })
      .on('pointerleave', hideTip).on('click', e => focus(near(e).key));
  }

  const nearest = e => { const [px, py] = d3.pointer(e, svg.node()); return shown.map(d => ({ d, far: Math.hypot(d.cx - px, S.layout === 'lanes' ? (d.cy - py) * 3 : 0) })).sort((a, b) => a.far - b.far); };
  svg.style('cursor', 'pointer').on('pointermove', e => {
    const n = nearest(e), close = S.layout === 'lanes' ? n.slice(0, 1) : n.filter((q, i) => !i || q.far < 14).slice(0, 5);
    if (S.layout !== 'lanes' && n[0].far > 40) return hideTip();
    showTip(e, 'Pace on this length, per 100 yd', close.map(({ d }) => [d.color, per100(d.splits[d.now.i]), `${short(d.date)} · ${d.now.done ? 'finished' : 'length ' + (d.now.i + 1)}, ${mmss(d.secs)} total`]));
  }).on('pointerleave', hideTip).on('click', e => focus(nearest(e)[0].d.key));

  const redo = () => { const f = pl.t / pl.end; choose(); draw(); pl.set(f * pl.end); };
  segment('s-dist', [[50, '50 yd'], [100, '100 yd'], [200, '200 yd']], S.yd, v => { S.yd = v; redo(); });
  segment('s-pick', [['typical', 'Typical'], ['best', 'Best']], S.pick, v => { S.pick = v; redo(); });
  segment('s-count', [[5, 'Last 5'], [10, 'Last 10'], [0, 'All']], S.count, v => { S.count = v; redo(); });
  segment('s-layout', [['line', 'One line'], ['lanes', 'Lanes']], S.layout, v => { S.layout = v; draw(); });
  segment('s-speed', [[1, 'Real time'], [5, '5×'], [10, '10×']], pl.speed, v => { pl.speed = v; });
  choose(); draw(); pl.set(pl.end * .45);
  let seen = 0; const ro = new ResizeObserver(es => { const w = Math.round(es[0].contentRect.width); if (w && w !== seen) { seen = w; draw(); } }); ro.observe($('replay-swim'));
  autoplay($('s-pool'), pl);
}

/* ------------------------------------------------------------------- runs */
function runDemo(data) {
  const KINDS = [['long', 'Long'], ['easy', 'Easy'], ['threshold', 'Threshold'], ['intervals', 'Intervals'], ['tempo', 'Tempo'], ['strides', 'Strides'], ['5k', 'Near 5 km']];
  const S = { kind: 'long', count: 5, moving: true, focus: null };
  const svg = d3.select('#r-chart'), pl = player('r', tick); pl.speed = 120;
  let shown = [], x, ye, yp, geo, dots, marks, label, lastTable = 0;
  /* The page's km / miles switch. Elevation stays in metres, as elsewhere on the page. */
  const MILE = 1609.344, unitBox = $('filter-unit');
  let unit = 'km', per = 1000;
  const readUnit = () => { const b = unitBox && unitBox.querySelector('[aria-pressed="true"]'); unit = b && b.dataset.value === 'mi' ? 'mi' : 'km'; per = unit === 'mi' ? MILE : 1000; };
  const lerp = (xs, ys, v) => { const i = Math.max(1, Math.min(xs.length - 1, d3.bisectRight(xs, v))), a = xs[i - 1], b = xs[i];
    return b === a ? ys[i] : ys[i - 1] + (ys[i] - ys[i - 1]) * Math.max(0, Math.min(1, (v - a) / (b - a))); };

  /* Clock, distance, elevation and pace for one run; pace is measured over 30 seconds. */
  function series(r) {
    const c = r.d.map((_, i) => { const t = Math.min(i * data.step, r.secs); return S.moving ? t - d3.sum(r.stops, ([a, b]) => Math.max(0, Math.min(t, b) - a)) : t; });
    const end = c.at(-1);
    const p = c.map(t => { const a = Math.max(0, t - 15), b = Math.min(end, t + 15), dd = lerp(c, r.d, b) - lerp(c, r.d, a); return dd / (b - a) < .4 ? Infinity : (b - a) / dd * 1000; });
    return { c, d: r.d, e: r.e || r.d.map(() => 0), p, end, dist: r.d.at(-1) };
  }
  const at = (r, t) => ({ d: lerp(r.s.c, r.s.d, t), e: lerp(r.s.c, r.s.e, t), p: r.s.p[Math.max(0, d3.bisectRight(r.s.c, t) - 1)], done: t >= r.s.end });
  const atDist = (r, d) => { const i = Math.min(r.s.d.length - 1, d3.bisectLeft(r.s.d, d)); return { t: lerp(r.s.d, r.s.c, d), e: lerp(r.s.d, r.s.e, d), p: r.s.p[i] }; };
  const pace = p => p > 1500 ? 'stopped' : mmss(p * per / 1000) + '/' + unit;
  const PACE = [225, 720], clip = p => Math.max(PACE[0], Math.min(PACE[1], p));

  function choose() {
    const all = data.runs.filter(r => S.kind === '5k' ? r.d.at(-1) >= 4900 && r.d.at(-1) <= 5300 : r.kind === S.kind);
    shown = S.count ? all.slice(-S.count) : all;
    shown.forEach((r, i) => { r.color = shade(ORANGE, i, shown.length); r.s = series(r); r.when = day(r.date); });
    if (!shown.some(r => r.id === S.focus)) S.focus = shown.at(-1).id;
    pl.length(d3.max(shown, r => r.s.end));
    $('r-old').textContent = full(shown[0].when); $('r-new').textContent = full(shown.at(-1).when);
  }

  function draw() {
    const W = svg.node().clientWidth, m = { l: 48, r: 14 }, eT = 26, eB = 290, pT = 336, pB = 476, H = 512;
    geo = { W, eT, eB, pT, pB, m };
    svg.attr('height', H).attr('viewBox', `0 0 ${W} ${H}`);
    x = d3.scaleLinear([0, d3.max(shown, r => r.s.dist)], [m.l, W - m.r]);
    const lo = d3.min(shown, r => d3.min(r.s.e)), hi = d3.max(shown, r => d3.max(r.s.e)), pad = Math.max(2, (hi - lo) * .08);
    ye = d3.scaleLinear([Math.min(lo - pad, -5), Math.max(hi + pad, 5)], [eB, eT]);
    yp = d3.scaleLinear(PACE, [pT, pB]);
    const ax = svg.selectAll('g.axis').data(['e', 'p', 'x']).join('g').attr('class', 'axis');
    ax.filter(d => d === 'e').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(ye).ticks(5).tickFormat(v => v > 0 ? '+' + v : v < 0 ? '−' + -v : '0').tickSize(-(W - m.l - m.r)).tickPadding(8));
    ax.filter(d => d === 'p').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(yp).tickValues(unit === 'mi' ? [420, 600, 780, 960].map(v => v * 1000 / MILE).concat(720) : [240, 360, 480, 600, 720]).tickFormat(v => mmss(v * per / 1000) + (v === 720 ? '+' : '')).tickSize(-(W - m.l - m.r)).tickPadding(6));
    ax.filter(d => d === 'x').attr('transform', `translate(0,${pB})`).call(d3.axisBottom(x.copy().domain(x.domain().map(v => v / per))).ticks(W < 500 ? 5 : 10).tickFormat(v => v + ' ' + unit).tickSize(0).tickPadding(10));
    svg.selectAll('text.ttl').data([[eT - 10, 'Metres above the start'], [pT - 12, `Pace, min/${unit}`]]).join('text').attr('class', 'ttl').attr('x', 0).attr('y', d => d[0]).text(d => d[1]);

    const lines = (cls, get) => {
      const s = svg.selectAll('path.' + cls).data(shown, r => r.id).join('path').attr('class', cls).attr('fill', 'none').attr('stroke', r => r.color).attr('stroke-linejoin', 'round')
        .attr('stroke-width', r => r.id === S.focus ? 3 : 1.5).attr('stroke-opacity', r => r.id === S.focus ? 1 : cls === 'pp' ? .28 : .5).attr('stroke-dasharray', r => cls === 'ep' && r.indoor ? '5 5' : null).attr('d', get);
      s.filter(r => r.id === S.focus).raise(); };
    lines('ep', r => d3.line((_, i) => x(r.s.d[i]), (_, i) => ye(r.s.e[i]))(r.s.d));
    lines('pp', r => d3.line((_, i) => x(r.s.d[i]), (_, i) => yp(clip(r.s.p[i])))(r.s.d));
    svg.selectAll('line.hair').data([0]).join('line').attr('class', 'hair').attr('stroke', '#52514e').attr('y1', eT).attr('y2', pB).style('display', 'none').raise();
    marks = svg.selectAll('circle.pm').data(shown, r => r.id).join('circle').attr('class', 'pm').attr('r', r => r.id === S.focus ? 6 : 4).attr('fill', r => r.color).attr('stroke', '#fff').attr('stroke-width', 1.5);
    dots = svg.selectAll('circle.em').data(shown, r => r.id).join('circle').attr('class', 'em').attr('r', r => r.id === S.focus ? 10 : 7).attr('stroke-width', r => r.id === S.focus ? 2.5 : 1.5);
    marks.raise(); dots.raise(); for (const q of [marks, dots]) q.filter(r => r.id === S.focus).raise();
    label = svg.selectAll('text.name').data([0]).join('text').attr('class', 'name strong halo').raise();
    lastTable = 0; tick(pl.t);
  }

  function tick(t) {
    if (!dots) return;
    shown.forEach(r => { r.now = at(r, t); });
    dots.attr('cx', r => x(r.now.d)).attr('cy', r => ye(r.now.e)).attr('fill', r => r.now.done ? '#fff' : r.color).attr('stroke', r => r.now.done ? r.color : r.id === S.focus ? '#0b0b0b' : '#fff');
    marks.attr('cx', r => x(r.now.d)).attr('cy', r => yp(clip(r.now.p)));
    const f = shown.find(r => r.id === S.focus), cx = x(f.now.d);
    label.attr('x', cx).attr('y', Math.max(geo.eT + 4, ye(f.now.e) - 18)).attr('text-anchor', cx < 130 ? 'start' : cx > geo.W - 130 ? 'end' : 'middle')
      .text(`${short(f.when)} · ${f.now.done ? 'finished' : pace(f.now.p)}`);
    const now = performance.now();
    if (now - lastTable > 200 || !pl.on || t >= pl.end) { lastTable = now; runTable(); }
  }

  function runTable() {
    const common = Math.floor(d3.min(shown, r => r.s.dist) / per * 10) / 10 * per, first = r => atDist(r, common).t, best = d3.min(shown, first);
    table('r-table', ['Run', 'Pace now', 'Distance', `First ${+(common / per).toFixed(1)} ${unit}`], [...shown].reverse().map(r => ({ key: r.id, on: r.id === S.focus, color: r.color,
      name: short(r.when) + (r.when.getFullYear() === 2026 ? '' : ', ' + r.when.getFullYear()) + (S.kind === '5k' ? ` · ${r.label}` : ''), pick: () => { S.focus = r.id; draw(); },
      cells: [r.now.done ? 'finished' : pace(r.now.p), `${(r.now.d / per).toFixed(2)} ${unit}`, { text: mmss(first(r)), best: first(r) === best }] })));
  }

  function near(e) {
    const [px, py] = d3.pointer(e, svg.node()), d = Math.max(0, Math.min(x.domain()[1], x.invert(px)));
    const inPace = py > (geo.eB + geo.pT) / 2;
    const rows = shown.filter(r => r.s.dist >= d).map(r => { const q = atDist(r, d); return { r, q, far: Math.abs((inPace ? yp(clip(q.p)) : ye(q.e)) - py) }; }).sort((a, b) => a.far - b.far);
    return { d, rows };
  }
  svg.style('cursor', 'pointer').on('pointermove', e => {
    const { d, rows } = near(e); if (!rows.length) return hideTip();
    svg.select('line.hair').style('display', null).attr('x1', x(d)).attr('x2', x(d));
    showTip(e, `At ${(d / per).toFixed(2)} ${unit}`, rows.slice(0, 6).map(({ r, q }) => [r.color, pace(q.p), `${short(r.when)} · ${r.indoor ? 'treadmill' : (q.e < 0 ? '−' : '+') + Math.abs(Math.round(q.e)) + ' m'} · at ${mmss(q.t)}`]));
  }).on('pointerleave', () => { hideTip(); svg.select('line.hair').style('display', 'none'); })
    .on('click', e => { const { rows } = near(e); if (rows.length) { S.focus = rows[0].r.id; draw(); } });

  const redo = () => { const f = pl.t / pl.end; choose(); draw(); pl.set(f * pl.end); };
  if (unitBox) unitBox.addEventListener('click', () => setTimeout(() => { readUnit(); draw(); }));
  readUnit();
  segment('r-kind', KINDS, S.kind, v => { S.kind = v; S.focus = null; redo(); });
  segment('r-count', [[5, 'Last 5'], [10, 'Last 10'], [0, 'All']], S.count, v => { S.count = v; redo(); });
  segment('r-clockmode', [[true, 'Skip stops'], [false, 'Include stops']], S.moving, v => { S.moving = v; redo(); });
  segment('r-speed', [[60, '60×'], [120, '120×'], [240, '240×']], pl.speed, v => { pl.speed = v; });
  choose(); draw(); pl.set(pl.end * .45);
  let seen = 0; const ro = new ResizeObserver(es => { const w = Math.round(es[0].contentRect.width); if (w && w !== seen) { seen = w; draw(); } }); ro.observe($('replay-run'));
  autoplay($('r-chart'), pl);
}

/* Its own file and its own failure: a missing replay.json hides these two cards and nothing else. */
const hide = why => { $('replay').hidden = true; console.info('replay: ' + why); };
if (!window.d3) hide('D3 did not load');
else d3.json(DATA_URL).then(data => { $('replay').hidden = false; swimDemo(data); runDemo(data); }).catch(e => hide(e.message));
})();
