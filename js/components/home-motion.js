/** Homepage motion: reveals on first sight, and the two carousels. Styles are in css/home.css. */
import { el, replaceContent } from '../core/dom.js';
import { forReview } from './review-notice.js';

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
 * pauses it or chooses a slide. `name` says what the pause button belongs to.
 * It waits while a mouse is over one of `hoverAreas`, or the keyboard is inside `root`.
 */
export function createCarousel(slides, { labels, name = 'slides', onChange = () => {}, onPlayingChange = () => {}, interval = 0, root = null, hoverAreas = root ? [root] : [] }) {
  let index = 0;
  let timer = null;
  const held = { byMouse: false, byKeyboard: false };
  const choose = (i) => { pause(); show(i); };
  const dots = createDots(labels, choose);

  function show(next) {
    index = (next + slides.length) % slides.length;
    slides.forEach((slide, i) => {
      slide.classList.toggle('is-active', i === index);
      slide.inert = i !== index;
    });
    dots.mark(index);
    onChange(index);
  }
  const pauseButton = el('button', {
    type: 'button',
    className: 'lp-pause',
    onClick: () => {
      if (timer) { pause(); return; }
      // Whoever presses Play wants it to move, although the button is now under the mouse or focused.
      held.byMouse = false;
      held.byKeyboard = false;
      play();
    },
  });
  function setPlaying(isPlaying) {
    const label = isPlaying ? 'Pause' : 'Play';
    pauseButton.textContent = label;
    pauseButton.setAttribute('aria-label', `${label} ${name}`);
    onPlayingChange(isPlaying);
  }
  function pause() {
    clearInterval(timer);
    timer = null;
    setPlaying(false);
  }
  function play() {
    clearInterval(timer);
    timer = setInterval(() => { if (!document.hidden && !held.byMouse && !held.byKeyboard) show(index + 1); }, interval);
    setPlaying(true);
  }

  // A finger does not hover, and a tapped button keeps the focus: neither may hold it for good.
  hoverAreas.forEach((area) => {
    area.addEventListener('pointerenter', (event) => { if (event.pointerType === 'mouse') held.byMouse = true; });
    area.addEventListener('pointerleave', () => { held.byMouse = false; });
  });
  root?.addEventListener('focusin', (event) => { held.byKeyboard = event.target.matches(':focus-visible'); });
  root?.addEventListener('focusout', () => { held.byKeyboard = false; });

  show(0);
  if (interval && slides.length > 1 && !prefersLessMotion()) play(); else pause();
  return { dots: dots.buttons, pauseButton, previous: () => choose(index - 1), next: () => choose(index + 1) };
}

const GHOST_WORDS = [
  ['Naira', 'Prices', 'VAT', 'Included'],
  ['Delivery', 'Fee', 'Shown', 'First'],
  forReview(['Demo', 'Shop', 'No', 'Payment'], ['Pay', 'Only', 'On', 'Arrival']),
];

export function initPromises(section) {
  const ghost = section.querySelector('.lp-ghost');
  const words = [...ghost.querySelectorAll('.lp-word > span')];
  const card = section.querySelector('.lp-promise__card');
  let isFirst = true;
  const carousel = createCarousel([...section.querySelectorAll('[data-slide]')], {
    labels: ['prices', 'delivery fees', 'payment'],
    name: 'promises',
    interval: 4500,
    root: section,
    // Not the whole section: a mouse that merely rests on the page would always be over it.
    hoverAreas: [card, section.querySelector('.lp-controls')],
    // A screen reader should not be interrupted by what moves by itself.
    onPlayingChange: (isPlaying) => card.setAttribute('aria-live', isPlaying ? 'off' : 'polite'),
    onChange: (i) => {
      if (isFirst) { isFirst = false; return; }
      words.forEach((word, n) => { word.textContent = GHOST_WORDS[i][n]; });
      ghost.classList.remove('is-in');
      void ghost.offsetWidth; // So that the words rise again.
      ghost.classList.add('is-in');
    },
  });
  replaceContent(section.querySelector('[data-dots]'), ...carousel.dots);
  replaceContent(section.querySelector('[data-pause]'), carousel.pauseButton);
  section.querySelector('[data-prev]').addEventListener('click', carousel.previous);
  section.querySelector('[data-next]').addEventListener('click', carousel.next);
}
