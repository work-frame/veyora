/**
 * Lightweight Inline SVG Icon Factory (Lucide-inspired 1.75px stroke)
 * Built strictly via createElementNS — zero external CDN dependencies and zero innerHTML.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

const ICON_PATHS = Object.freeze({
  menu: [['path', { d: 'M4 6h16M4 12h16M4 18h16' }]],
  close: [['path', { d: 'M18 6L6 18M6 6l12 12' }]],
  search: [
    ['circle', { cx: '11', cy: '11', r: '7' }],
    ['path', { d: 'm20 20-3.5-3.5' }],
  ],
  cart: [
    ['circle', { cx: '9', cy: '20', r: '1.5' }],
    ['circle', { cx: '17', cy: '20', r: '1.5' }],
    ['path', { d: 'M3 4h2l2.4 10.2a2 2 0 0 0 2 1.5h7.9a2 2 0 0 0 1.9-1.4L21 7H6.2' }],
  ],
  user: [
    ['circle', { cx: '12', cy: '8', r: '4' }],
    ['path', { d: 'M5 20a7 7 0 0 1 14 0' }],
  ],
  chevronDown: [['path', { d: 'm6 9 6 6 6-6' }]],
  chevronRight: [['path', { d: 'm9 18 6-6-6-6' }]],
  chevronLeft: [['path', { d: 'm15 18-6-6 6-6' }]],
  arrowRight: [
    ['path', { d: 'M5 12h14' }],
    ['path', { d: 'm13 6 6 6-6 6' }],
  ],
  truck: [
    ['path', { d: 'M2 7h11v9H2z' }],
    ['path', { d: 'M13 10h4l3 3v3h-7z' }],
    ['circle', { cx: '6.5', cy: '17.5', r: '1.75' }],
    ['circle', { cx: '16.5', cy: '17.5', r: '1.75' }],
  ],
  shield: [
    ['path', { d: 'M12 3 4 6v6c0 4.5 3.4 8 8 9 4.6-1 8-4.5 8-9V6l-8-3z' }],
    ['path', { d: 'm9 12 2 2 4-4' }],
  ],
  checkCircle: [
    ['circle', { cx: '12', cy: '12', r: '9' }],
    ['path', { d: 'm8.5 12 2.3 2.3 4.7-4.8' }],
  ],
  alertTriangle: [
    ['path', { d: 'M12 4 3 20h18L12 4z' }],
    ['path', { d: 'M12 10v4M12 17h.01' }],
  ],
  info: [
    ['circle', { cx: '12', cy: '12', r: '9' }],
    ['path', { d: 'M12 11v5M12 8h.01' }],
  ],
  headphones: [
    ['path', { d: 'M4 14v-2a8 8 0 0 1 16 0v2' }],
    ['rect', { x: '3', y: '14', width: '4', height: '6', rx: '1.5' }],
    ['rect', { x: '17', y: '14', width: '4', height: '6', rx: '1.5' }],
  ],
  refresh: [
    ['path', { d: 'M20 11a8 8 0 1 0 2 5.3' }],
    ['path', { d: 'M20 4v7h-7' }],
  ],
  package: [
    ['path', { d: 'M12 3 3 7.5v9L12 21l9-4.5v-9L12 3z' }],
    ['path', { d: 'M3 7.5 12 12l9-4.5M12 12v9' }],
  ],
  grid: [
    ['rect', { x: '3', y: '3', width: '7', height: '7', rx: '1.5' }],
    ['rect', { x: '14', y: '3', width: '7', height: '7', rx: '1.5' }],
    ['rect', { x: '3', y: '14', width: '7', height: '7', rx: '1.5' }],
    ['rect', { x: '14', y: '14', width: '7', height: '7', rx: '1.5' }],
  ],
  tag: [
    ['path', { d: 'M4 12V4h8l8 8-8 8-8-8z' }],
    ['circle', { cx: '8.5', cy: '8.5', r: '1.25' }],
  ],
  layers: [
    ['path', { d: 'm12 3 9 5-9 5-9-5 9-5z' }],
    ['path', { d: 'm3 12 9 5 9-5M3 16l9 5 9-5' }],
  ],
  clipboard: [
    ['rect', { x: '5', y: '4', width: '14', height: '17', rx: '2' }],
    ['path', { d: 'M9 4h6M9 11h6M9 15h4' }],
  ],
  users: [
    ['circle', { cx: '9', cy: '8', r: '3.5' }],
    ['path', { d: 'M3 19a6 6 0 0 1 12 0' }],
    ['circle', { cx: '17', cy: '9', r: '2.5' }],
    ['path', { d: 'M16.5 19a4.5 4.5 0 0 1 4.5-4' }],
  ],
  externalLink: [
    ['path', { d: 'M14 4h6v6M20 4 10 14' }],
    ['path', { d: 'M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6' }],
  ],
  trash: [
    ['path', { d: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13' }],
  ],
  plus: [['path', { d: 'M12 5v14M5 12h14' }]],
  minus: [['path', { d: 'M5 12h14' }]],
  wallet: [
    ['rect', { x: '3', y: '5', width: '18', height: '14', rx: '2' }],
    ['path', { d: 'M16 12h.01M3 9h18' }],
  ],
  logout: [
    ['path', { d: 'M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5' }],
    ['path', { d: 'M15 8l4 4-4 4M19 12H9' }],
  ],
});

/**
 * Create a clean monochrome SVG icon element.
 * @param {string} name
 * @param {object} [options]
 * @param {number} [options.size=20]
 * @param {string} [options.className]
 * @returns {SVGElement}
 */
export function icon(name, { size = 20, className = '' } = {}) {
  const shapes = ICON_PATHS[name] || ICON_PATHS.info;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  if (className) svg.setAttribute('class', className);

  for (const [tag, attrs] of shapes) {
    const child = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      child.setAttribute(k, v);
    }
    svg.appendChild(child);
  }
  return svg;
}
