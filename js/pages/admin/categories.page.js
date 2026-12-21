/**
 * Admin Category Management Controller (Modal Create/Edit + Guarded Delete)
 */

import { initAdminShell } from '../../components/admin-shell.js';
import { openModal, confirmDialog } from '../../components/modal.js';
import { showToast } from '../../components/toast.js';
import { icon } from '../../components/icons.js';
import { adminService } from '../../services/admin.service.js';
import { el, replaceContent } from '../../core/dom.js';
import { slugify } from '../../mock/mock-store.js';

function openCategoryModal(existing, onSaved) {
  const isEdit = Boolean(existing);
  const nameInput = el('input', { type: 'text', className: 'input', value: existing?.name || '', placeholder: 'e.g. Stationery' });
  const slugInput = el('input', { type: 'text', className: 'input font-mono text-sm', value: existing?.slug || '', placeholder: 'stationery' });
  const descInput = el('textarea', { className: 'textarea', style: { minHeight: '84px' }, placeholder: 'Short description…' }, existing?.description || '');
  const orderInput = el('input', { type: 'number', min: '1', className: 'input', value: String(existing?.sortOrder || 7) });
  const activeCheck = el('input', { type: 'checkbox', checked: existing ? existing.isActive !== false : true });

  nameInput.addEventListener('input', () => {
    if (!isEdit) slugInput.value = slugify(nameInput.value);
  });

  const form = el(
    'form',
    {
      className: 'stack',
      style: { '--stack-gap': '0.85rem' },
      novalidate: true,
      onSubmit: async (event) => {
        event.preventDefault();
        const payload = {
          name: nameInput.value,
          slug: slugInput.value || slugify(nameInput.value),
          description: descInput.value,
          sortOrder: Number(orderInput.value) || 1,
          isActive: activeCheck.checked,
        };
        const res = isEdit
          ? await adminService.updateCategory(existing.id, payload)
          : await adminService.createCategory(payload);
        if (!res.ok) {
          showToast(res.error?.message || 'Unable to save category.', 'error');
          return;
        }
        modal.close();
        showToast(isEdit ? 'Category updated.' : 'Category created.', 'success');
        onSaved();
      },
    },
    el('div', { className: 'field' }, el('label', { className: 'field__label' }, 'Category Name *'), nameInput),
    el('div', { className: 'field' }, el('label', { className: 'field__label' }, 'Slug'), slugInput),
    el('div', { className: 'field' }, el('label', { className: 'field__label' }, 'Description'), descInput),
    el('div', { className: 'field' }, el('label', { className: 'field__label' }, 'Display Order'), orderInput),
    el('label', { className: 'checkbox' }, activeCheck, el('span', {}, 'Active (visible on storefront)'))
  );

  const modal = openModal({
    title: isEdit ? 'Edit Category' : 'Add Category',
    body: form,
    footer: [
      el('button', { type: 'button', className: 'btn btn--secondary', onClick: () => modal.close() }, 'Cancel'),
      el('button', { type: 'button', className: 'btn btn--primary', onClick: () => form.requestSubmit() }, isEdit ? 'Save Changes' : 'Create Category'),
    ],
  });
}

async function renderTable() {
  const tableMount = document.getElementById('admin-categories-table');
  const countEl = document.getElementById('admin-cat-count');
  const res = await adminService.listCategories();
  const categories = res.ok ? res.data : [];

  if (countEl) countEl.textContent = `${categories.length} categories`;

  const table = el(
    'table',
    { className: 'data-table' },
    el('thead', {}, el('tr', {}, el('th', {}, 'Category'), el('th', {}, 'Slug'), el('th', { className: 'col-num' }, 'Products'), el('th', { className: 'col-num' }, 'Order'), el('th', {}, 'Status'), el('th', {}, 'Actions'))),
    el(
      'tbody',
      {},
      categories.map((cat) =>
        el(
          'tr',
          {},
          el('td', { style: { fontWeight: '600' } }, cat.name),
          el('td', { className: 'font-mono text-xs text-muted' }, cat.slug),
          el('td', { className: 'col-num' }, String(cat.productCount || 0)),
          el('td', { className: 'col-num' }, String(cat.sortOrder)),
          el('td', {}, el('span', { className: cat.isActive ? 'badge badge--success' : 'badge badge--neutral' }, cat.isActive ? 'Active' : 'Hidden')),
          el(
            'td',
            {},
            el(
              'div',
              { className: 'table-actions' },
              el('button', { type: 'button', className: 'btn btn--secondary btn--sm', onClick: () => openCategoryModal(cat, renderTable) }, 'Edit'),
              el(
                'button',
                {
                  type: 'button',
                  className: 'btn btn--ghost btn--sm',
                  'aria-label': `Delete ${cat.name}`,
                  style: { color: 'var(--color-danger)' },
                  onClick: async () => {
                    const yes = await confirmDialog({
                      title: 'Delete category?',
                      message: `Remove "${cat.name}"? Deletion is blocked if products still belong to it.`,
                      confirmLabel: 'Delete',
                    });
                    if (!yes) return;
                    const del = await adminService.deleteCategory(cat.id);
                    if (!del.ok) {
                      showToast(del.error?.message || 'Cannot delete category.', 'error');
                      return;
                    }
                    showToast('Category deleted.', 'info');
                    renderTable();
                  },
                },
                icon('trash', { size: 15 })
              )
            )
          )
        )
      )
    )
  );

  replaceContent(tableMount, el('div', { className: 'table-scroll' }, table));
}

initAdminShell({
  activeSection: 'categories',
  pageTitle: 'Categories',
  headerActions: el(
    'button',
    { type: 'button', className: 'btn btn--primary btn--sm', onClick: () => openCategoryModal(null, renderTable) },
    icon('plus', { size: 15 }),
    'Add Category'
  ),
});

renderTable();
