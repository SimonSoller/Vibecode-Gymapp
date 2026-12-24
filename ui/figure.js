// Body figure, front and back, as SVG. Levels 0 to 4 per muscle become CSS classes.
import { bodyParts, OUTLINE, SIDES, VIEWBOX } from './body.js';
import { h, svg } from './dom.js';

const CAPTIONS = { front: 'Vorne', back: 'Hinten' };
const REACH = [4, 8, 12]; // px around a tap that missed, nearest first

// Thin muscles are hard to hit: probe rings around the tap for the nearest one.
function muscleAt({ clientX, clientY, currentTarget }) {
  for (const radius of [0, ...REACH]) {
    for (let step = 0; step < (radius ? 16 : 1); step += 1) {
      const angle = (step * Math.PI) / 8;
      const hit = document.elementFromPoint(clientX + radius * Math.cos(angle), clientY + radius * Math.sin(angle));
      if (currentTarget.contains(hit) && hit.getAttribute('data-muscle')) return hit.getAttribute('data-muscle');
    }
  }
  return null;
}

/** `id` keeps the clip paths of different figures apart; with `onPick` muscles can be tapped. */
export function bodyFigure({ id, levels, selected = null, label, onPick = null, small = false }) {
  const side = (name) => svg('svg', { viewBox: VIEWBOX[name] },
    svg('path', { class: 'outline', d: OUTLINE[name] }),
    bodyParts(name).map(({ muscle, d, clip }, i) => {
      const clipId = clip && `${id}-${name}-${i}`;
      const path = svg('path', {
        class: muscle ? `l${levels[muscle] ?? 0}${muscle === selected ? ' selected' : ''}` : 'neutral',
        d, 'data-muscle': muscle, 'clip-path': clip && `url(#${clipId})`,
      });
      return clip ? [svg('clipPath', { id: clipId }, svg('path', { d: clip })), path] : path;
    }));
  return h('div', {
    class: `figure${small ? ' small' : ''}${onPick ? ' tappable' : ''}`, role: 'img', 'aria-label': label, 'data-key': 'figure',
    onclick: onPick && ((event) => {
      const muscle = muscleAt(event);
      if (muscle) onPick(muscle);
    }),
  }, SIDES.map((name) => h('div', null, side(name), CAPTIONS[name])));
}

/** Small figure of primary (level 4) and secondary (level 2) muscles, or null without any. */
export function roleFigure(id, levels) {
  const names = (wanted) => Object.keys(levels).filter((m) => levels[m] === wanted).join(', ') || 'keine';
  if (!Object.keys(levels).length) return null;
  return h('div', { 'data-key': 'roles' },
    bodyFigure({ id, levels, small: true, label: `Körperfigur. Hauptmuskeln: ${names(4)}. Mittrainiert: ${names(2)}.` }),
    h('div', { class: 'scale' }, h('span', null, h('i', { class: 'l4' }), 'Hauptmuskel'), h('span', null, h('i', { class: 'l2' }), 'mittrainiert')));
}
