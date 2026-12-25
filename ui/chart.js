// Charts as SVG: a tappable line chart over time, a tiny one without axes and a radar.
import { svg } from './dom.js';

const W = 340;
const H = 190;
const PAD = { top: 12, right: 14, bottom: 24, left: 46 };
const shortDate = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' });

function niceTicks(lo, hi) {
  const span = hi - lo || Math.max(Math.abs(hi) * 0.1, 1);
  const rough = span / 3;
  const unit = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * unit).find((s) => s >= rough);
  const start = Math.floor(lo / step);
  const ticks = [];
  for (let i = start; ticks.length === 0 || ticks.at(-1) < hi || ticks.length < 2; i += 1) ticks.push(Math.round(i * step * 1000) / 1000);
  return ticks;
}

const path = (dots) => dots.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');

/** points: [{id, time, value}] from old to new; onPick gets the id nearest to the finger. */
export function lineChart({ points, selected, label, format, onPick }) {
  const values = points.map((p) => p.value);
  const ticks = niceTicks(Math.min(...values), Math.max(...values));
  const [t0, t1] = [points[0].time, points.at(-1).time];
  const x = (time) => (t1 === t0 ? (PAD.left + W - PAD.right) / 2 : PAD.left + ((time - t0) / (t1 - t0)) * (W - PAD.left - PAD.right));
  const y = (value) => H - PAD.bottom - ((value - ticks[0]) / (ticks.at(-1) - ticks[0])) * (H - PAD.top - PAD.bottom);
  const dots = points.map((p) => [x(p.time), y(p.value)]);
  const current = Math.max(0, points.findIndex((p) => p.id === selected));
  const pick = (event) => {
    if (event.type === 'pointermove' && !event.buttons) return;
    const box = event.currentTarget.getBoundingClientRect();
    const at = ((event.clientX - box.left) / box.width) * W;
    let nearest = 0;
    dots.forEach(([dx], i) => { if (Math.abs(dx - at) < Math.abs(dots[nearest][0] - at)) nearest = i; });
    if (nearest !== current) onPick(points[nearest].id);
  };
  const [cx, cy] = dots[current];
  return svg('svg', { class: 'chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': label, 'data-key': 'chart', onpointerdown: pick, onpointermove: pick },
    svg('g', { class: 'grid' }, ticks.map((tick) => svg('line', { x1: PAD.left, x2: W - PAD.right, y1: y(tick), y2: y(tick) }))),
    svg('g', { class: 'axis' },
      ticks.map((tick) => svg('text', { x: PAD.left - 8, y: y(tick) + 4, 'text-anchor': 'end' }, format(tick))),
      svg('text', { x: t1 === t0 ? cx : PAD.left, y: H - 4, 'text-anchor': t1 === t0 ? 'middle' : 'start' }, shortDate.format(t0)),
      t1 !== t0 && svg('text', { x: W - PAD.right, y: H - 4, 'text-anchor': 'end' }, shortDate.format(t1))),
    svg('line', { class: 'cursor', x1: cx, x2: cx, y1: PAD.top, y2: H - PAD.bottom }),
    svg('path', { class: 'line', d: path(dots), pathLength: '1' }),
    svg('g', { class: 'dots' }, dots.length <= 26 && dots.map(([dx, dy]) => svg('circle', { cx: dx, cy: dy, r: 4 }))),
    svg('circle', { class: 'selected', cx, cy, r: 6.5 }));
}

export function sparkline(values) {
  const [lo, hi] = [Math.min(...values), Math.max(...values)];
  const dots = values.map((v, i) => [
    4 + (values.length > 1 ? i / (values.length - 1) : 1) * 64,
    hi === lo ? 14 : 24 - ((v - lo) / (hi - lo)) * 20,
  ]);
  const [cx, cy] = dots.at(-1);
  return svg('svg', { class: 'spark', viewBox: '0 0 72 28', 'aria-hidden': 'true' },
    svg('path', { class: 'line', d: path(dots) }),
    svg('circle', { cx, cy, r: 3 }));
}

/** One corner per axis, clockwise from the top; `previous` (optional) is drawn dashed behind. */
export function radarChart({ axes, values, previous, label, format }) {
  const [cx, cy, radius] = [170, 146, 96];
  const top = Math.max(...values, ...(previous ?? []));
  const at = (i, r) => {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / axes.length;
    return [cx + Math.cos(angle) * r, cy + Math.sin(angle) * r];
  };
  const polygon = (list, props) => svg('polygon', {
    ...props, points: list.map((v, i) => at(i, radius * v).map((n) => n.toFixed(1)).join()).join(' '),
  });
  return svg('svg', { class: 'radar', viewBox: '0 0 340 290', role: 'img', 'aria-label': label, 'data-key': 'radar' },
    svg('g', { class: 'grid' },
      [1 / 3, 2 / 3, 1].map((k) => polygon(axes.map(() => k))),
      axes.map((_, i) => { const [x, y] = at(i, radius); return svg('line', { x1: cx, y1: cy, x2: x, y2: y }); })),
    previous && polygon(previous.map((v) => v / top), { class: 'pre' }),
    polygon(values.map((v) => v / top), { class: 'cur' }),
    values.map((v, i) => { const [x, y] = at(i, (radius * v) / top); return svg('circle', { cx: x, cy: y, r: 4 }); }),
    axes.map((name, i) => {
      const [x, y] = at(i, radius + 16);
      const anchor = Math.abs(x - cx) < 5 ? 'middle' : x > cx ? 'start' : 'end';
      const line = anchor !== 'middle' ? y - 4 : y < cy ? y - 10 : y + 4;
      return svg('g', null,
        svg('text', { class: 'name', x, y: line, 'text-anchor': anchor }, name),
        svg('text', { class: 'value', x, y: line + 16, 'text-anchor': anchor }, format(values[i])));
    }));
}
