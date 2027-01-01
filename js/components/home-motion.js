/** Homepage motion: reveals on first sight, and the two carousels. Styles are in css/home.css. */
import { el, replaceContent } from '../core/dom.js';

const prefersLessMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** Reveals each marked element once, when it is first seen. */
export function initReveals(root = document) {
  const nodes = root.querySelectorAll('[data-rise]:not(.is-in), [data-lines]:not(.is-in)');
  if (!('IntersectionObserver' in window)) {
    nodes.forEach((node) => node.classList.add('is-in'));
    return;
  }
  const observer = new IntersectionObserver((entries) => entries.forEach((entry) => {
    if (!entry.isIntersecting) return;
    entry.target.classList.add('is-in');
    observer.unobserve(entry.target);
  }), { threshold: 0.05 });
  nodes.forEach((node) => observer.observe(node));
}

function createDots(labels, onPick) {
  const buttons = labels.map((label, i) => el('button', { type: 'button', 'aria-label': `Show ${label}`, onClick: () => onPick(i) }));
  return {
    buttons,
    mark: (active) => buttons.forEach((button, i) => (i === active ? button.setAttribute('aria-current', 'true') : button.removeAttribute('aria-current'))),
  };
}

/**
 * Shows one slide at a time. With `interval` it also advances by itself, until the visitor
 * pauses it or chooses a slide.
 */
export function createCarousel(slides, { labels, onChange = () => {}, interval = 0, root = null }) {
  let index = 0;
  let timer = null;
  let isHeld = false;
  const dots = createDots(labels, (i) => { pause(); show(i); });

  function show(next) {
    index = (next + slides.length) % slides.length;
    slides.forEach((slide, i) => {
      slide.classList.toggle('is-active', i === index);
      slide.inert = i !== index;
    });
    dots.mark(index);
    onChange(index);
  }
  const pauseButton = el('button', { type: 'button', className: 'lp-picks__pause', onClick: () => (timer ? pause() : play()) }, 'Pause');
  function pause() {
    clearInterval(timer);
    timer = null;
    pauseButton.textContent = 'Play';
  }
  function play() {
    clearInterval(timer);
    timer = setInterval(() => { if (!document.hidden && !isHeld) show(index + 1); }, interval);
    pauseButton.textContent = 'Pause';
  }
  if (root) {
    // Nobody should lose what they are pointing at or have focused.
    root.addEventListener('pointerenter', () => { isHeld = true; });
    root.addEventListener('pointerleave', () => { isHeld = false; });
    root.addEventListener('focusin', () => { isHeld = true; });
    root.addEventListener('focusout', () => { isHeld = false; });
  }
  show(0);
  if (interval && slides.length > 1) { if (prefersLessMotion()) pause(); else play(); }
  return { dots: dots.buttons, pauseButton, previous: () => show(index - 1), next: () => show(index + 1) };
}

const GHOST_WORDS = [
  ['Naira', 'Prices', 'VAT', 'Included'],
  ['Delivery', 'Fee', 'Shown', 'First'],
  ['Pay', 'Only', 'On', 'Arrival'],
];

export function initPromises(section) {
  const ghost = section.querySelector('.lp-ghost');
  const words = [...ghost.querySelectorAll('.lp-word > span')];
  let isFirst = true;
  const carousel = createCarousel([...section.querySelectorAll('[data-slide]')], {
    labels: ['prices', 'delivery fees', 'payment'],
    onChange: (i) => {
      if (isFirst) { isFirst = false; return; }
      words.forEach((word, n) => { word.textContent = GHOST_WORDS[i][n]; });
      ghost.classList.remove('is-in');
      void ghost.offsetWidth; // So that the words rise again.
      ghost.classList.add('is-in');
    },
  });
  replaceContent(section.querySelector('[data-dots]'), ...carousel.dots);
  section.querySelector('[data-prev]').addEventListener('click', carousel.previous);
  section.querySelector('[data-next]').addEventListener('click', carousel.next);
}
