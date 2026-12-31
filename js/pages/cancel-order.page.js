/**
 * Where a guest confirms a cancellation, from the emailed link (#token=...).
 * Opening the page changes nothing: email scanners open links too.
 */

import { initHeader } from '../components/header.js';
import { initFooter } from '../components/footer.js';
import { createErrorState } from '../components/states.js';
import { takeToken } from '../components/token-form.js';
import { orderService } from '../services/order.service.js';
import { el, replaceContent, formatDate, formatNaira, formatOptions } from '../core/dom.js';

const root = document.getElementById('cancel-root');
const token = takeToken();
let mayHaveBeenCancelled = false;

function showDeadLink(message) {
  replaceContent(
    root,
    el('div', { className: 'alert alert--danger', role: 'alert' }, message),
    el(
      'p',
      { className: 'text-sm text-secondary' },
      mayHaveBeenCancelled
        ? 'Your order may already have been cancelled: we could not receive the answer to your last click. Check your email, or open your order.'
        : 'A cancellation link works once, for 30 minutes. If you still want to cancel, open your order from its email and ask for a new link.'
    ),
    el('a', { href: './order.html', className: 'btn btn--secondary btn--block' }, 'Find My Order')
  );
}

function showCancelled(orderNumber) {
  replaceContent(
    root,
    el('div', { className: 'alert alert--success', role: 'status' }, `Order ${orderNumber} is cancelled.`),
    el('p', { className: 'text-sm text-secondary' }, 'We are sending an email to confirm this.'),
    el('a', { href: './shop.html', className: 'btn btn--primary btn--block' }, 'Continue Shopping')
  );
}

function showOrder(order) {
  const problem = el('div', { className: 'alert alert--danger', role: 'alert', hidden: true });
  const button = el('button', { type: 'button', className: 'btn btn--danger btn--block btn--lg' }, 'Yes, Cancel This Order');
  button.addEventListener('click', async () => {
    button.disabled = true;
    button.classList.add('is-loading');
    const res = await orderService.confirmCancellation(token);
    if (res.ok) return showCancelled(res.data.orderNumber);
    if (res.error.code === 'VALIDATION_ERROR') return showDeadLink(res.error.message);
    if (res.error.code === 'NETWORK_ERROR') mayHaveBeenCancelled = true;
    button.disabled = false;
    button.classList.remove('is-loading');
    problem.hidden = false;
    replaceContent(problem, res.error.message);
  });

  replaceContent(
    root,
    el('p', {}, 'Your order is ', el('strong', {}, 'not cancelled yet'), '. Cancelling cannot be undone.'),
    el(
      'div',
      { className: 'card stack' },
      el('strong', { className: 'font-mono' }, order.orderNumber),
      el('p', { className: 'text-xs text-muted' }, `Placed ${formatDate(order.createdAt)}`),
      el(
        'ul',
        { className: 'text-sm' },
        order.items.map((item) => el('li', {}, `${item.quantity} × ${[item.name, formatOptions(item.options)].filter(Boolean).join(', ')}`))
      ),
      el('p', { className: 'text-sm' }, 'Total: ', el('strong', {}, formatNaira(order.totalKobo)))
    ),
    problem,
    button,
    el('a', { href: './index.html', className: 'btn btn--secondary btn--block' }, 'Keep My Order')
  );
}

async function check() {
  if (!token) return showDeadLink('This link is incomplete. Open the full link from your email.');
  replaceContent(root, el('p', { className: 'text-secondary' }, 'Checking your link…'));
  const res = await orderService.checkCancellation(token);
  if (res.ok) showOrder(res.data);
  else if (res.error.code === 'VALIDATION_ERROR') showDeadLink(res.error.message);
  else replaceContent(root, createErrorState({ message: res.error.message, onRetry: check }));
}

// Another link opened in the same tab changes only the part after #, which loads nothing by itself.
window.addEventListener('hashchange', () => { if (window.location.hash.includes('token=')) window.location.reload(); });
check();
initHeader();
initFooter();
