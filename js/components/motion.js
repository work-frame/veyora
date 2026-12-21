/** Lightweight shared reveal motion for storefront and admin surfaces. */
const MOTION_SELECTORS = [
  '.hero__content', '.hero__visual', '.trust-item', '.section__header',
  '.category-card', '.product-card', '.promo-card', '.story-band', '.info-hero',
  '.auth-card', '.cart-layout', '.checkout-layout', '.admin-panel', '.kpi-card',
  '.admin-toolbar', '.admin-form-grid > .stack > .card',
];

export function initMotion(root = document) {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const selector = MOTION_SELECTORS.join(',');
  const observer = 'IntersectionObserver' in window
    ? new IntersectionObserver((entries) => entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      }), { rootMargin: '0px 0px -8% 0px', threshold: 0.08 })
    : null;
  const observe = () => root.querySelectorAll(selector).forEach((element, index) => {
    if (element.dataset.motionReady) return;
    element.dataset.motionReady = 'true';
    element.classList.add('reveal');
    element.style.setProperty('--reveal-delay', `${Math.min(index % 5, 4) * 45}ms`);
    if (observer) observer.observe(element); else element.classList.add('is-visible');
  });
  observe();
  if (document.body && 'MutationObserver' in window) {
    const mutations = new MutationObserver(observe);
    mutations.observe(document.body, { childList: true, subtree: true });
  }
}
