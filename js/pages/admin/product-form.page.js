/**
 * Admin Add / Edit Product Form Controller
 */

import { initAdminShell } from '../../components/admin-shell.js';
import { createCheckbox, createField, describeDeletion, selectInput, showFieldErrors, textArea, textInput } from '../../components/admin-form.js';
import { confirmDialog } from '../../components/modal.js';
import { createEmptyState, createErrorState } from '../../components/states.js';
import { showToast } from '../../components/toast.js';
import { icon } from '../../components/icons.js';
import { createVariantEditor } from '../../components/variant-editor.js';
import { adminService } from '../../services/admin.service.js';
import { el, replaceContent, resolveAssetUrl, imageErrorHandler } from '../../core/dom.js';
import { getQueryParam, slugify } from '../../core/url.js';

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_IMAGES = 20;

const root = document.getElementById('admin-product-form-root');
const editId = getQueryParam('id', '');
const isEdit = Boolean(editId);

function createImageEditor(first) {
  let images = first.map((image) => ({ ...image }));
  let uploading = 0;
  const list = el('div', { className: 'image-editor-list' });
  const status = el('p', { className: 'text-sm text-secondary', role: 'status' });

  const render = () => {
    status.textContent = uploading > 0 ? 'Uploading…' : '';
    replaceContent(
      list,
      images.map((image, index) =>
        el(
          'div',
          { className: 'image-editor-row' },
          el('div', { className: 'image-preview-item' }, el('img', { src: resolveAssetUrl(image.url, '../'), alt: '', onError: imageErrorHandler('Image unavailable') })),
          el(
            'div',
            { className: 'stack', style: { flex: '1', minWidth: '0' } },
            el('input', { type: 'text', className: 'input', maxlength: 300, value: image.alt, placeholder: 'Describe the picture', 'aria-label': `Description of image ${index + 1}`, onInput: (event) => { image.alt = event.target.value; } }),
            el(
              'div',
              { className: 'cluster' },
              index === 0
                ? el('span', { className: 'badge badge--brand' }, 'Main image')
                : el('button', { type: 'button', className: 'text-link text-xs', onClick: () => { images = [image, ...images.filter((i) => i !== image)]; render(); } }, 'Make main image'),
              el('button', { type: 'button', className: 'text-link text-xs', 'aria-label': `Remove image ${index + 1}`, onClick: () => { images = images.filter((i) => i !== image); render(); } }, 'Remove')
            )
          )
        )
      )
    );
  };

  const fileInput = el('input', {
    type: 'file', accept: 'image/jpeg,image/png,image/webp', multiple: true, className: 'sr-only', id: 'pf-file-input',
    onChange: async () => {
      const files = [...fileInput.files];
      fileInput.value = '';
      for (const file of files) {
        if (file.size > MAX_IMAGE_BYTES) {
          showToast(`"${file.name}" is larger than 2 MB.`, 'warning');
          continue;
        }
        if (images.length + uploading >= MAX_IMAGES) {
          showToast(`A product can have ${MAX_IMAGES} images.`, 'warning');
          break;
        }
        uploading += 1;
        render();
        const res = await adminService.uploadImage(file);
        uploading -= 1;
        if (res.ok) images.push({ storageKey: res.data.storageKey, url: res.data.url, alt: '' });
        else showToast(`"${file.name}": ${res.error.message}`, 'error');
        render();
      }
    },
  });
  render();

  return {
    isUploading: () => uploading > 0,
    /** After saving, uploaded files are images of the product with an ID of their own. */
    set: (saved) => { images = saved.map((image) => ({ ...image })); render(); },
    /** Each image by exactly one of its identities, in order. */
    read: () => images.map(({ id, storageKey, url, alt }) => ({ ...(id ? { id } : storageKey ? { storageKey } : { url }), alt })),
    node: el(
      'section',
      { className: 'card stack' },
      el('h2', { className: 'h4' }, 'Pictures'),
      el(
        'div',
        { className: 'image-upload-zone' },
        icon('package', { size: 22 }),
        el('p', { className: 'text-sm' }, 'JPEG, PNG or WebP, up to 2 MB each'),
        fileInput,
        el('label', { for: 'pf-file-input', className: 'btn btn--secondary btn--sm' }, 'Choose Images'),
        el('p', { className: 'text-xs text-muted' }, 'Hidden details, such as the place a phone photo was taken, are removed.')
      ),
      status,
      list
    ),
  };
}

function createSpecEditor(first) {
  const specs = first.map((spec) => ({ ...spec }));
  const mount = el('div', { className: 'stack' });
  const render = () =>
    replaceContent(
      mount,
      specs.map((spec, index) =>
        el(
          'div',
          { className: 'spec-editor-row' },
          el('input', { type: 'text', className: 'input', maxlength: 80, placeholder: 'Label (e.g. Material)', 'aria-label': `Specification ${index + 1} label`, value: spec.label, onInput: (event) => { spec.label = event.target.value; } }),
          el('input', { type: 'text', className: 'input', maxlength: 300, placeholder: 'Value (e.g. Cotton)', 'aria-label': `Specification ${index + 1} value`, value: spec.value, onInput: (event) => { spec.value = event.target.value; } }),
          el('button', { type: 'button', className: 'icon-btn', 'aria-label': `Remove specification ${index + 1}`, onClick: () => { specs.splice(index, 1); render(); } }, icon('trash', { size: 16 }))
        )
      )
    );
  render();
  return {
    read: () => specs.filter((spec) => spec.label.trim() && spec.value.trim()),
    node: el(
      'section',
      { className: 'card stack' },
      el(
        'div',
        { className: 'cluster', style: { justifyContent: 'space-between' } },
        el('h2', { className: 'h4' }, 'Specifications'),
        el('button', { type: 'button', className: 'btn btn--soft btn--sm', onClick: () => { specs.push({ label: '', value: '' }); render(); } }, icon('plus', { size: 14 }), 'Add Row')
      ),
      mount
    ),
  };
}

function renderForm(product, categories) {
  const name = createField('Product Name *', textInput({ id: 'pf-name', maxlength: 200, value: product?.name || '' }));
  const slug = createField('Address (slug)', textInput({ id: 'pf-slug', className: 'input font-mono text-sm', value: product?.slug || '', placeholder: 'made from the name' }), {
    hint: isEdit ? 'Changing this breaks existing links to the product.' : '',
  });
  const shortDescription = createField('Short Description', textInput({ id: 'pf-short', maxlength: 300, value: product?.shortDescription || '' }));
  const description = createField('Full Description', textArea(product?.description || '', { id: 'pf-desc', maxlength: 10_000 }));
  const categoryId = createField('Category *', selectInput([['', 'Choose a category'], ...categories.map((c) => [c.id, c.name])], product?.categoryId || ''));
  // A new product starts hidden, so that a half-finished one is never on sale by accident.
  const status = createField('Status', selectInput([['draft', 'Draft (hidden)'], ['active', 'Active (on sale)'], ['archived', 'Archived (hidden)']], product?.status || 'draft'));
  const imageFit = createField('Picture Shape', selectInput([['cover', 'Fill the frame'], ['contain', 'Show the whole picture']], product?.imageFit || 'cover'));
  const featured = createCheckbox('Featured on the home page', product?.isFeatured);
  const isNew = createCheckbox('Mark as new', product?.isNew);
  const images = createImageEditor(product?.images || []);
  const specs = createSpecEditor(product?.specs || []);
  const editor = createVariantEditor(product);
  const firstVariants = JSON.stringify(product ? editor.read() : null);
  if (!isEdit) name.control.addEventListener('input', () => { slug.control.value = slugify(name.control.value); });

  const fields = { name, slug, shortDescription, description, categoryId, status, imageFit };
  const alertBox = el('div', { className: 'alert alert--danger', role: 'alert', hidden: true });
  const showAlert = (message) => {
    alertBox.hidden = !message;
    replaceContent(alertBox, message);
  };
  const submitBtn = el('button', { type: 'submit', className: 'btn btn--primary btn--block btn--lg' }, isEdit ? 'Save Changes' : 'Create Product');
  let isSaving = false;
  let version = product?.version;

  async function save() {
    if (images.isUploading()) return showAlert('Wait until the pictures are uploaded.');
    const variants = editor.read();
    if (!variants) return showAlert('Please check the options, prices and stock.');
    const removed = editor.getRemoved().filter((row) => row.variant.isActive);
    if (removed.length > 0) {
      const units = removed.reduce((total, row) => total + row.variant.stockQty, 0);
      const sure = await confirmDialog({
        title: 'Stop selling these versions?',
        message: `${removed.length} ${removed.length === 1 ? 'version is' : 'versions are'} no longer sold after saving, with ${units} units in stock. The stock is not moved to other versions.`,
        confirmLabel: 'Stop Selling',
      });
      if (!sure) return undefined;
    }
    const details = {
      name: name.control.value,
      ...(slug.control.value.trim() ? { slug: slug.control.value } : {}),
      shortDescription: shortDescription.control.value,
      description: description.control.value,
      categoryId: categoryId.control.value,
      status: status.control.value,
      imageFit: imageFit.control.value,
      isFeatured: featured.control.checked,
      isNew: isNew.control.checked,
      specs: specs.read(),
      images: images.read(),
    };
    const fail = (error, before = '') => {
      const isMarked = editor.showErrors(error.fieldErrors);
      const message = showFieldErrors(fields, error);
      showAlert(before + (isMarked ? `Please check the versions of the product. ${message}` : message));
      root.querySelector('[aria-invalid="true"]')?.focus();
    };

    if (!isEdit) {
      const res = await adminService.createProduct({ ...details, ...variants });
      if (!res.ok) return fail(res.error);
    } else {
      const res = await adminService.updateProduct(editId, { ...details, version });
      if (!res.ok) return fail(res.error);
      version = res.data.version;
      images.set(res.data.images);
      if (JSON.stringify(variants) !== firstVariants) {
        const replaced = await adminService.replaceVariants(editId, { ...variants, version });
        if (!replaced.ok) return fail(replaced.error, 'The details are saved, but not the options and prices. ');
      }
    }
    window.location.href = 'products.html';
    return undefined;
  }

  const remove = async () => {
    const sure = await confirmDialog({ title: 'Delete product?', message: `Remove "${product.name}"? If it ever held stock it is archived instead, so that its history is kept.`, confirmLabel: 'Delete Product' });
    if (!sure) return;
    const res = await adminService.deleteProduct(editId);
    if (!res.ok) return showAlert(res.error.message);
    replaceContent(root, createEmptyState({ iconName: 'checkCircle', title: res.data.outcome === 'archived' ? 'Product archived' : 'Product deleted', message: describeDeletion(product.name, res.data.outcome), actionLabel: 'Back to Products', actionHref: 'products.html' }));
  };

  replaceContent(
    root,
    el(
      'form',
      {
        className: 'stack',
        novalidate: true,
        onInput: () => showAlert(''),
        onSubmit: async (event) => {
          event.preventDefault();
          if (isSaving) return;
          isSaving = true;
          submitBtn.disabled = true;
          showAlert('');
          await save();
          isSaving = false;
          submitBtn.disabled = false;
        },
      },
      el(
        'div',
        { className: 'admin-form-grid' },
        el(
          'div',
          { className: 'stack', style: { minWidth: '0' } },
          el('section', { className: 'card stack' }, el('h2', { className: 'h4' }, 'Basic Information'), name.wrap, slug.wrap, shortDescription.wrap, description.wrap),
          editor.node,
          images.node,
          specs.node
        ),
        el(
          'div',
          { className: 'stack' },
          el('section', { className: 'card stack' }, el('h2', { className: 'h4' }, 'Visibility & Category'), status.wrap, categoryId.wrap, imageFit.wrap, featured.wrap, isNew.wrap),
          alertBox,
          submitBtn,
          el('a', { href: 'products.html', className: 'btn btn--secondary btn--block' }, 'Cancel'),
          isEdit ? el('button', { type: 'button', className: 'btn btn--danger btn--block', onClick: remove }, 'Delete Product') : null
        )
      )
    )
  );
}

async function load() {
  replaceContent(root, el('p', { className: 'text-secondary', role: 'status' }, 'Loading…'));
  const [categories, product] = await Promise.all([adminService.listCategories(), isEdit ? adminService.getProduct(editId) : null]);
  if (product && !product.ok && product.error.code !== 'NETWORK_ERROR' && product.error.code !== 'UNAUTHENTICATED') {
    replaceContent(root, createEmptyState({ iconName: 'package', title: 'Product not found', message: 'It may have been deleted.', actionLabel: 'Back to Products', actionHref: 'products.html' }));
    return;
  }
  const failed = [categories, product].find((res) => res && !res.ok);
  if (failed) return void replaceContent(root, createErrorState({ message: failed.error.message, onRetry: load }));
  if (categories.data.length === 0) {
    replaceContent(root, createEmptyState({ iconName: 'tag', title: 'Add a category first', message: 'Every product belongs to a category.', actionLabel: 'Go to Categories', actionHref: 'categories.html' }));
    return;
  }
  renderForm(product?.data, categories.data);
}

initAdminShell({
  activeSection: 'products',
  pageTitle: isEdit ? 'Edit Product' : 'Add Product',
  headerActions: el('a', { href: 'products.html', className: 'btn btn--ghost btn--sm' }, 'Back to Products'),
});
load();
