/**
 * Admin Add / Edit Product Form Controller
 * Supports dynamic specs editor and client-side image preview (mock only — no bucket upload yet).
 */

import { initAdminShell } from '../../components/admin-shell.js';
import { confirmDialog } from '../../components/modal.js';
import { showToast } from '../../components/toast.js';
import { icon } from '../../components/icons.js';
import { adminService } from '../../services/admin.service.js';
import { el, replaceContent, resolveAssetUrl, responsiveImageSrcSet, imageErrorHandler } from '../../core/dom.js';
import { getQueryParam } from '../../core/url.js';
import { slugify } from '../../mock/mock-store.js';

async function boot() {
  const editId = getQueryParam('id', '');
  const isEdit = Boolean(editId);

  initAdminShell({
    activeSection: 'products',
    pageTitle: isEdit ? 'Edit Product' : 'Add Product',
    headerActions: el('a', { href: 'products.html', className: 'btn btn--ghost btn--sm' }, 'Back to Products'),
  });

  const root = document.getElementById('admin-product-form-root');
  const [catRes, prodRes] = await Promise.all([
    adminService.listCategories(),
    isEdit ? adminService.getProductById(editId) : Promise.resolve({ ok: true, data: null }),
  ]);

  const categories = catRes.ok ? catRes.data : [];
  const existing = prodRes.ok ? prodRes.data : null;

  if (isEdit && !existing) {
    replaceContent(root, el('div', { className: 'alert alert--danger' }, 'Product not found.'));
    return;
  }

  let specs = existing?.specs ? existing.specs.map((s) => ({ ...s })) : [{ label: '', value: '' }];
  let images = existing?.images ? existing.images.map((i) => ({ ...i })) : [];

  const nameInput = el('input', { id: 'pf-name', type: 'text', className: 'input', value: existing?.name || '', placeholder: 'e.g. Ceramic Base Warm Table Lamp', required: true });
  const slugInput = el('input', { id: 'pf-slug', type: 'text', className: 'input font-mono text-sm', value: existing?.slug || '', placeholder: 'auto-generated-from-name' });
  const shortInput = el('input', { id: 'pf-short', type: 'text', className: 'input', value: existing?.shortDescription || '', placeholder: 'Concise 1-sentence summary' });
  const descInput = el('textarea', { id: 'pf-desc', className: 'textarea', placeholder: 'Detailed product description…' }, existing?.description || '');

  const skuInput = el('input', { id: 'pf-sku', type: 'text', className: 'input font-mono', value: existing?.sku || '', placeholder: 'VYR-CAT-001' });
  const categorySelect = el(
    'select',
    { id: 'pf-cat', className: 'select', required: true },
    categories.map((c) => el('option', { value: c.id, selected: c.id === (existing?.categoryId || categories[0]?.id) }, c.name))
  );
  const priceInput = el('input', { id: 'pf-price', type: 'number', min: '0', step: '50', className: 'input', value: existing ? String(existing.priceKobo / 100) : '', placeholder: 'e.g. 15000', required: true });
  const compareInput = el('input', { id: 'pf-compare', type: 'number', min: '0', step: '50', className: 'input', value: existing?.compareAtPriceKobo ? String(existing.compareAtPriceKobo / 100) : '', placeholder: 'Optional original ₦' });
  const stockInput = el('input', { id: 'pf-stock', type: 'number', min: '0', step: '1', className: 'input', value: existing ? String(existing.stockQty) : '10' });
  const thresholdInput = el('input', { id: 'pf-thresh', type: 'number', min: '0', step: '1', className: 'input', value: existing ? String(existing.lowStockThreshold) : '5' });
  const statusSelect = el(
    'select',
    { id: 'pf-status', className: 'select' },
    el('option', { value: 'active', selected: (existing?.status || 'active') === 'active' }, 'Active (Visible)'),
    el('option', { value: 'draft', selected: existing?.status === 'draft' }, 'Draft (Hidden)'),
    el('option', { value: 'archived', selected: existing?.status === 'archived' }, 'Archived')
  );
  const featuredCheck = el('input', { type: 'checkbox', checked: Boolean(existing?.isFeatured) });
  const newCheck = el('input', { type: 'checkbox', checked: Boolean(existing?.isNew) });

  nameInput.addEventListener('input', () => {
    if (!isEdit) slugInput.value = slugify(nameInput.value);
  });

  // Specs editor
  const specsMount = el('div', { className: 'stack', style: { '--stack-gap': '0.5rem' } });
  const renderSpecs = () => {
    replaceContent(
      specsMount,
      specs.map((spec, idx) => {
        const lInp = el('input', { type: 'text', className: 'input', placeholder: 'Label (e.g. Material)', 'aria-label': `Specification ${idx + 1} label`, value: spec.label, onInput: () => { specs[idx].label = lInp.value; } });
        const vInp = el('input', { type: 'text', className: 'input', placeholder: 'Value (e.g. Cotton)', 'aria-label': `Specification ${idx + 1} value`, value: spec.value, onInput: () => { specs[idx].value = vInp.value; } });
        return el(
          'div',
          { className: 'spec-editor-row' },
          lInp,
          vInp,
          el('button', { type: 'button', className: 'icon-btn', 'aria-label': 'Remove specification', onClick: () => { specs.splice(idx, 1); renderSpecs(); } }, icon('trash', { size: 16 }))
        );
      })
    );
  };
  renderSpecs();

  // Client-side image preview uploader
  const previewGrid = el('div', { className: 'image-preview-grid' });
  const renderImages = () => {
    replaceContent(
      previewGrid,
      images.map((img, idx) =>
        el(
          'div',
          { className: 'image-preview-item' },
          el('img', {
            src: resolveAssetUrl(img.url, '../'),
            alt: img.alt || 'Product image preview',
            srcset: responsiveImageSrcSet(img.url, [320, 640], '../'),
            sizes: '(max-width: 720px) 45vw, 240px',
            onError: imageErrorHandler(`${img.alt || 'Product'} image unavailable`),
          }),
          el(
            'button',
            {
              type: 'button',
              className: 'image-preview-item__remove',
              'aria-label': 'Remove image',
              onClick: () => { images.splice(idx, 1); renderImages(); },
            },
            icon('close', { size: 12 })
          )
        )
      )
    );
  };
  renderImages();

  const fileInput = el('input', {
    type: 'file',
    accept: 'image/jpeg,image/png,image/webp',
    multiple: true,
    className: 'sr-only',
    id: 'pf-file-input',
    onChange: () => {
      for (const file of fileInput.files || []) {
        if (file.size > 2 * 1024 * 1024) {
          showToast(`"${file.name}" exceeds 2 MB preview limit.`, 'warning');
          continue;
        }
        const reader = new FileReader();
        reader.onload = () => {
          images.push({ id: `tmp-${Date.now()}`, url: String(reader.result), alt: file.name, isPrimary: images.length === 0, sortOrder: images.length + 1 });
          renderImages();
        };
        reader.readAsDataURL(file);
      }
      fileInput.value = '';
    },
  });

  const form = el(
    'form',
    {
      className: 'stack',
      novalidate: true,
      onSubmit: async (event) => {
        event.preventDefault();
        if (nameInput.value.trim().length < 2) {
          showToast('Enter a product name.', 'error');
          nameInput.focus();
          return;
        }
        const priceNum = Number(priceInput.value);
        if (!Number.isFinite(priceNum) || priceNum <= 0) {
          showToast('Enter a valid price in Naira (₦).', 'error');
          priceInput.focus();
          return;
        }
        const compareNum = compareInput.value.trim() ? Number(compareInput.value) : null;

        const payload = {
          name: nameInput.value,
          slug: slugInput.value || slugify(nameInput.value),
          shortDescription: shortInput.value,
          description: descInput.value,
          sku: skuInput.value,
          categoryId: categorySelect.value,
          priceKobo: Math.round(priceNum * 100),
          compareAtPriceKobo: compareNum && compareNum > 0 ? Math.round(compareNum * 100) : null,
          stockQty: Math.max(0, Math.floor(Number(stockInput.value) || 0)),
          lowStockThreshold: Math.max(0, Math.floor(Number(thresholdInput.value) || 5)),
          status: statusSelect.value,
          isFeatured: featuredCheck.checked,
          isNew: newCheck.checked,
          specs: specs.filter((s) => s.label.trim() && s.value.trim()),
          images,
        };

        const res = isEdit
          ? await adminService.updateProduct(editId, payload)
          : await adminService.createProduct(payload);

        if (!res.ok) {
          showToast(res.error?.message || 'Unable to save product.', 'error');
          return;
        }

        showToast(isEdit ? 'Product updated.' : 'Product created.', 'success');
        window.location.href = 'products.html';
      },
    },
    el(
      'div',
      { className: 'admin-form-grid' },
      el(
        'div',
        { className: 'stack' },
        el(
          'section',
          { className: 'card stack' },
          el('h2', { className: 'h4' }, 'Basic Information'),
          el('div', { className: 'field' }, el('label', { for: 'pf-name', className: 'field__label' }, 'Product Name *'), nameInput),
          el('div', { className: 'field' }, el('label', { for: 'pf-slug', className: 'field__label' }, 'URL Slug'), slugInput),
          el('div', { className: 'field' }, el('label', { for: 'pf-short', className: 'field__label' }, 'Short Description'), shortInput),
          el('div', { className: 'field' }, el('label', { for: 'pf-desc', className: 'field__label' }, 'Full Description'), descInput)
        ),
        el(
          'section',
          { className: 'card stack' },
          el('h2', { className: 'h4' }, 'Product Media (Preview)'),
          el(
            'div',
            { className: 'image-upload-zone' },
            icon('package', { size: 22 }),
            el('p', { className: 'text-sm' }, 'JPEG, PNG, or WebP up to 2 MB (preview stored locally)'),
            fileInput,
            el('label', { for: 'pf-file-input', className: 'btn btn--secondary btn--sm' }, 'Choose Images')
          ),
          previewGrid
        ),
        el(
          'section',
          { className: 'card stack' },
          el(
            'div',
            { className: 'cluster', style: { justifyContent: 'space-between' } },
            el('h2', { className: 'h4' }, 'Specifications'),
            el('button', { type: 'button', className: 'btn btn--soft btn--sm', onClick: () => { specs.push({ label: '', value: '' }); renderSpecs(); } }, icon('plus', { size: 14 }), 'Add Row')
          ),
          specsMount
        )
      ),
      el(
        'div',
        { className: 'stack' },
        el(
          'section',
          { className: 'card stack' },
          el('h2', { className: 'h4' }, 'Visibility & Category'),
          el('div', { className: 'field' }, el('label', { for: 'pf-status', className: 'field__label' }, 'Status'), statusSelect),
          el('div', { className: 'field' }, el('label', { for: 'pf-cat', className: 'field__label' }, 'Category *'), categorySelect),
          el('label', { className: 'checkbox' }, featuredCheck, el('span', {}, 'Featured on homepage')),
          el('label', { className: 'checkbox' }, newCheck, el('span', {}, 'Mark as New Arrival'))
        ),
        el(
          'section',
          { className: 'card stack' },
          el('h2', { className: 'h4' }, 'Pricing (₦)'),
          el('div', { className: 'field' }, el('label', { for: 'pf-price', className: 'field__label' }, 'Price (₦) *'), priceInput),
          el('div', { className: 'field' }, el('label', { for: 'pf-compare', className: 'field__label' }, 'Compare-at Price (₦)'), compareInput)
        ),
        el(
          'section',
          { className: 'card stack' },
          el('h2', { className: 'h4' }, 'Inventory'),
          el('div', { className: 'field' }, el('label', { for: 'pf-sku', className: 'field__label' }, 'SKU'), skuInput),
          el('div', { className: 'admin-form-2' }, el('div', { className: 'field' }, el('label', { for: 'pf-stock', className: 'field__label' }, 'Stock Qty'), stockInput), el('div', { className: 'field' }, el('label', { for: 'pf-thresh', className: 'field__label' }, 'Low Alert'), thresholdInput))
        ),
        el(
          'div',
          { className: 'stack', style: { '--stack-gap': '0.5rem' } },
          el('button', { type: 'submit', className: 'btn btn--primary btn--block btn--lg' }, isEdit ? 'Save Changes' : 'Create Product'),
          el('a', { href: 'products.html', className: 'btn btn--secondary btn--block' }, 'Cancel'),
          isEdit
            ? el(
                'button',
                {
                  type: 'button',
                  className: 'btn btn--danger btn--block',
                  style: { marginTop: '0.5rem' },
                  onClick: async () => {
                    const yes = await confirmDialog({
                      title: 'Delete product?',
                      message: `Permanently delete "${existing.name}"?`,
                      confirmLabel: 'Delete Product',
                    });
                    if (yes) {
                      await adminService.deleteProduct(editId);
                      showToast('Product deleted.', 'info');
                      window.location.href = 'products.html';
                    }
                  },
                },
                'Delete Product'
              )
            : null
        )
      )
    )
  );

  replaceContent(root, form);
}

boot();
