/**
 * Admin Category Management Controller (Modal Create/Edit + Guarded Delete)
 */

import { initAdminShell } from '../../components/admin-shell.js';
import { confirmDialog } from '../../components/modal.js';
import { createCheckbox, createField, createLoader, openFormModal, textArea, textInput } from '../../components/admin-form.js';
import { createEmptyState } from '../../components/states.js';
import { showToast } from '../../components/toast.js';
import { icon } from '../../components/icons.js';
import { adminService } from '../../services/admin.service.js';
import { el, replaceContent } from '../../core/dom.js';
import { slugify } from '../../core/url.js';

function openCategoryModal(existing, onSaved) {
  const isEdit = Boolean(existing);
  const name = createField('Category Name *', textInput({ value: existing?.name || '', maxlength: 80, placeholder: 'e.g. Stationery' }));
  const slug = createField('Address (slug)', textInput({ value: existing?.slug || '', className: 'input font-mono text-sm', placeholder: 'made from the name' }), {
    hint: isEdit ? 'Changing this breaks existing links to the category.' : '',
  });
  const description = createField('Description', textArea(existing?.description || '', { maxlength: 500 }));
  const imageUrl = createField('Image Address (optional)', textInput({ type: 'url', value: existing?.imageUrl || '', placeholder: 'https://…' }));
  const sortOrder = createField('Display Order', textInput({ type: 'number', min: '1', value: existing ? String(existing.sortOrder) : '', placeholder: 'last' }));
  const active = createCheckbox('Active (shown in the menu)', existing ? existing.isActive : true);
  if (!isEdit) name.control.addEventListener('input', () => { slug.control.value = slugify(name.control.value); });

  openFormModal({
    title: isEdit ? 'Edit Category' : 'Add Category',
    fields: { name, slug, description, imageUrl, sortOrder },
    body: [name.wrap, slug.wrap, description.wrap, imageUrl.wrap, sortOrder.wrap, active.wrap],
    submitLabel: isEdit ? 'Save Changes' : 'Create Category',
    submit: () => {
      const category = {
        name: name.control.value,
        description: description.control.value,
        imageUrl: imageUrl.control.value.trim() || null,
        isActive: active.control.checked,
        ...(slug.control.value.trim() ? { slug: slug.control.value } : {}),
        ...(sortOrder.control.value ? { sortOrder: Number(sortOrder.control.value) } : {}),
      };
      return isEdit ? adminService.updateCategory(existing.id, { ...category, version: existing.version }) : adminService.createCategory(category);
    },
    onDone: () => {
      showToast(isEdit ? 'Category updated.' : 'Category created.', 'success');
      onSaved();
    },
  });
}

const tableMount = document.getElementById('admin-categories-table');
const renderTable = createLoader(tableMount, adminService.listCategories, showCategories);

function showCategories(categories) {
  document.getElementById('admin-cat-count').textContent = `${categories.length} ${categories.length === 1 ? 'category' : 'categories'}`;
  if (categories.length === 0) {
    replaceContent(tableMount, el('div', { className: 'admin-panel__body' }, createEmptyState({ iconName: 'tag', title: 'No categories yet', message: 'Every product needs one. Add the first with the button above.' })));
    return;
  }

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
          el('td', { className: 'col-num' }, String(cat.productCount)),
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
