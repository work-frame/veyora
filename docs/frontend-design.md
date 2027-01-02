# Veyora — Frontend Design & Architecture Specification

**Status:** Implemented frontend preview — mock adapter complete  
**Owner:** Codex (handoff from Antigravity)  
**Backend Collaborator:** Claude Code (Supabase, PostgreSQL, Auth, RLS, Server Logic)  
**Last Updated:** 2026-12-21  
**Target Market:** Nigeria (`₦` Nigerian Naira)  
**Stack:** HTML5 · CSS3 (Flexbox & Grid) · Vanilla JavaScript (ES Modules) — Zero Frameworks

---

## 1. Repository Inspection & Current Baseline

The original planning inspection described a clean greenfield repository. The current handoff state contains the complete framework-free frontend described by this specification:

- Git branch `master` exists with **no commits yet**.
- HTML, CSS, JavaScript, `docs/`, and local mock-data files now exist; no backend/database (`supabase/`) files are included by design.
- `.claude/settings.local.json` is present and disables the `shadcn` MCP server, consistent with the strict no-framework / no-shadcn requirement.

### Implications for This Plan
- Because no backend schema or architecture document exists in the repo yet, all data structures and service interfaces in **Section 11 (Integration Contracts)** are **proposed frontend contracts** for review and alignment with Claude Code before Supabase wiring begins.
- All early frontend phases will use a clearly isolated mock adapter (`js/mock/`) behind agreed service interfaces so production UI never embeds hardcoded business data or fake metrics.
- No dependencies were installed. All documented storefront and admin pages are implemented with HTML, CSS, and Vanilla JS ES modules.

### Strict Technology Guardrails
| Permitted | Prohibited |
| --- | --- |
| HTML5 (semantic markup, native `<dialog>`, form validation attributes) | React, Vue, Angular, Next.js, Svelte |
| CSS3 (Custom Properties, Flexbox, Grid, `clamp()`, Media Queries) | TypeScript |
| Vanilla JavaScript (ES Modules, `fetch`, `Intl`, safe DOM APIs) | Tailwind CSS, Bootstrap, shadcn, jQuery, other UI frameworks |
| Clean inline SVG icons & self-hosted/system fonts | Unnecessary npm packages or runtime dependencies |

---

## 2. Design Philosophy

Veyora's tagline — **"Everything You Need. All in One Place."** — demands an interface that feels calm, dependable, and broad enough to house electronics, fashion, home goods, beauty, fitness, and accessories without feeling noisy or cluttered.

### Core Principles
1. **Commercial Credibility Over Novelty:** Clear hierarchy, structured whitespace, crisp product photography, transparent Naira pricing, and practical delivery/trust information — inspired by modern direct-to-consumer retail rather than generic tutorial templates or discount-heavy marketplaces.
2. **Premium Yet Accessible:** Warm off-white surfaces, deep botanical-slate primary branding, and restrained warm terracotta accents convey quality without feeling exclusive or intimidating to everyday Nigerian shoppers.
3. **Calm Multi-Category Merchandising:** Because products vary wildly in color and shape (from matte laptops to vibrant Ankara prints), the UI chrome stays intentionally neutral so product imagery leads.
4. **Mobile-First for Real Nigerian Conditions:** High proportion of mobile shopping on variable 3G/4G connections dictates lightweight assets, explicit image dimensions (zero layout shift), minimal JavaScript payload, thumb-friendly targets (`≥ 44×44px`), and fast perceived rendering.
5. **Single Brand, Purpose-Built Modes:** The storefront prioritizes editorial discovery and effortless checkout. The admin dashboard shares the exact Veyora tokens, typography, and component primitives while shifting to a denser, high-clarity operational workspace.
6. **Honest Data Presentation:** Never fabricate reviews, urgency timers, fake stock scarcity, or hardcoded business revenue. Metrics, alerts, and stock states reflect actual returned data — with clearly labelled development placeholders only in mock mode.

### Explicitly Avoided
- Excessive gradients, glassmorphism, or decorative floating blobs.
- Unnecessary scroll/hover animations that slow down interaction.
- Cluttered promotional banners competing with navigation or product grids.
- Unsafe `innerHTML` rendering with unescaped data.
- Security-sensitive business logic (authoritative pricing, inventory deduction, order total verification, admin authorization) living solely in the browser.

---

## 3. Visual Identity

### 3.1 Brand Personality
Reliable · Organized · Contemporary · Warm · Uncluttered

### 3.2 Wordmark & Logo Mark
- **Wordmark:** `Veyora` set in `Plus Jakarta Sans` SemiBold (600), tight tracking (`-0.03em`), rendered in Brand Primary `#12372A` on light surfaces and `#FFFFFF` on dark surfaces.
- **Compact Mark (favicon / collapsed sidebar):** Minimal geometric inline SVG (`28×28` viewBox) forming an abstract monogram `V` framed as a subtle parcel/chevron shape inside a rounded square (`#12372A` fill, `#FFFFFF` stroke). No complex gradients or raster logos.
- **Tagline Usage:** *"Everything You Need. All in One Place."* used selectively on the footer brand column, About page hero, and document `<title>`/`meta description` — kept out of the cramped top navbar.

### 3.3 Iconography System
- Single consistent style: **1.75px stroke, rounded line caps/joins, `20×20` / `24×24` viewBox**, monochrome (`currentColor`).
- Implemented via a local lightweight SVG icon helper (`assets/icons/sprite.svg` or a safe DOM SVG factory module in `js/components/icons.js`) — **zero external CDN icon libraries**.
- Decorative icons use `aria-hidden="true"`; icon-only interactive buttons always carry `aria-label`.

### 3.4 Product Photography Art Direction
- Consistent light-neutral studio backdrop (`#F2F1EC` or soft white) so mixed categories harmonize in a single grid.
- Uniform aspect ratios:
  - **Product Cards & Gallery Main:** `4:5` (portrait-friendly across fashion, beauty, gadgets, and accessories) using `object-fit: cover` inside neutral containers — or `object-fit: contain` for isolated white-box electronics shots when flagged by category/image metadata (see Open Decisions).
  - **Category Tiles:** `1:1` square or `4:3` editorial crop.
  - **Hero & Promo Banners:** `16:9` / `21:9` desktop, `4:5` or `4:3` mobile crop.
- Explicit `width` and `height` (or CSS `aspect-ratio`) on all media to prevent Cumulative Layout Shift (CLS).
- `loading="lazy"` on below-the-fold product images; `fetchpriority="high"` and eager loading on hero / main PDP image.

### 3.5 Tone of Voice & Microcopy
- Plain, respectful, direct English tailored to Nigeria (no slang clutter, no robotic jargon).
- Examples:
  - Empty cart: *"Your cart is empty. Browse our categories to find something you'll love."*
  - Delivery estimate: *"Estimated delivery fee calculated for your state at checkout."*
  - Validation error: *"Enter a valid Nigerian phone number (e.g. 0803 123 4567 or +234 803 123 4567)."*
  - Server error: *"We couldn't load products right now. Please try again."*
  - Mock mode badge (dev only, admin): *"Development preview data"*

---

## 4. Colour Palette & Design Tokens

All foreground/background pairs are selected to meet **WCAG 2.1 AA** (`≥ 4.5:1` for normal text, `≥ 3:1` for large text and UI components).

### 4.1 Brand & Accent Colours
| Token | Hex | Role | Contrast Check |
| --- | --- | --- | --- |
| `--color-brand` | `#12372A` | Deep Pine — primary buttons, brand wordmark, active nav, admin sidebar accent | **13.08:1** on `#FFFFFF` (AAA) |
| `--color-brand-hover` | `#0C261D` | Primary hover / pressed state | **15.8:1** on `#FFFFFF` (AAA) |
| `--color-brand-soft` | `#EDF3F0` | Subtle tint — active filter pills, category accents, soft highlight panels | `#12372A` text: **11.7:1** |
| `--color-brand-border` | `#C7D8D0` | Soft border paired with `--color-brand-soft` | UI boundary |
| `--color-accent` | `#B0481B` | Terracotta Clay — secondary promo CTAs, sale badges, key highlights | **5.54:1** on `#FFFFFF` (AA) |
| `--color-accent-hover` | `#8F3813` | Accent hover state | **7.5:1** on `#FFFFFF` (AAA) |
| `--color-accent-soft` | `#FDF3EE` | Warm promo banner background, announcement highlight | `#8F3813` text: **6.8:1** |

### 4.2 Neutral Surfaces & Ink
| Token | Hex | Role | Contrast Check |
| --- | --- | --- | --- |
| `--color-canvas` | `#FAF9F6` | Storefront page background (warm alabaster) | — |
| `--color-admin-canvas` | `#F5F5F2` | Admin workspace background | — |
| `--color-surface` | `#FFFFFF` | Cards, header, modals, inputs, tables | — |
| `--color-surface-muted` | `#F2F1EC` | Product image frame, table header, skeleton base | — |
| `--color-border` | `#E4E2DA` | Subtle dividers, card borders, table row lines | Decorative/structural |
| `--color-border-strong` | `#C9C6BC` | Input default border, hover outlines | Clear boundary |
| `--color-text` | `#1A1D1B` | Primary body copy, titles, prices | **16.9:1** on `#FFFFFF` (AAA) |
| `--color-text-secondary` | `#555B57` | Descriptions, metadata, nav links | **6.95:1** on `#FFFFFF` (AA+) |
| `--color-text-muted` | `#6C726E` | Eyebrows, timestamps, placeholders, captions | **4.93:1** on `#FFFFFF` (AA) |
| `--color-text-inverse` | `#FFFFFF` | Text on dark brand/accent surfaces | — |

### 4.3 Semantic Status Colours
Used consistently across storefront alerts, stock indicators, order timelines, and admin badges:

| Status | Text Token | Hex | Background Token | Hex | Border Hex | Typical Use |
| --- | --- | --- | --- | --- | --- | --- |
| Success | `--color-success` | `#166534` | `--color-success-bg` | `#ECFDF3` | `#BBF7D0` | In Stock, Paid, Delivered, Saved |
| Warning | `--color-warning` | `#92400E` | `--color-warning-bg` | `#FFFBEB` | `#FDE68A` | Low Stock, Pending, Processing |
| Danger | `--color-danger` | `#991B1B` | `--color-danger-bg` | `#FEF2F2` | `#FECACA` | Out of Stock, Cancelled, Failed, Errors |
| Info | `--color-info` | `#1E40AF` | `--color-info-bg` | `#EFF6FF` | `#BFDBFE` | Shipped, In Transit, Informational |

### 4.4 Focus & Overlay Tokens
- `--focus-ring`: `0 0 0 3px rgba(18, 55, 42, 0.25)` with `outline: 2px solid var(--color-brand); outline-offset: 2px;`
- `--color-overlay`: `rgba(18, 24, 21, 0.48)` (modal/drawer backdrop)

> **Dark Mode Scope:** Not included in v1 to preserve visual consistency across product photography and keep CSS lean. Tokens are structured cleanly so theming can be layered later if requested.

---

## 5. Typography

### 5.1 Font Pairing & Naira (`₦`) Glyph Safety
- **Display / Headings & Wordmark:** `'Plus Jakarta Sans'`, fallback sans-serif (modern, approachable, geometric warmth).
- **Body, UI Controls, Prices & Admin Data:** `'Inter'`, fallback sans-serif (excellent legibility at small sizes, native `tabular-nums`, and reliable rendering of the **Nigerian Naira symbol `₦` (`U+20A6`)**).
- **Monospace (SKUs, Order Codes e.g. `VYR-2026-00482`):** `ui-monospace, 'SFMono-Regular', Menlo, Monaco, Consolas, monospace`.

```css
--font-display: 'Plus Jakarta Sans', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Noto Sans', sans-serif;
--font-sans: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Noto Sans', sans-serif;
--font-mono: ui-monospace, 'SFMono-Regular', Menlo, Monaco, Consolas, monospace;
```

> **Important QA Note:** Verify `₦` (`U+20A6`) glyph rendering across Android Chrome, iOS Safari, Windows Chrome/Edge, and Linux. Always format prices with `Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 })` (or explicit `₦` prefix helper if decimals are needed — see Open Decisions) and apply `font-variant-numeric: tabular-nums` to all prices, quantities, KPI numbers, and table numeric columns so digits align cleanly.

### 5.2 Fluid Type Scale
| Token | Size (`clamp` / fixed) | Weight | Line Height | Tracking | Usage |
| --- | --- | --- | --- | --- | --- |
| `--text-display` | `clamp(2rem, 1.5rem + 2.2vw, 3.25rem)` | 700 | `1.1` | `-0.03em` | Homepage hero headline |
| `--text-h1` | `clamp(1.625rem, 1.35rem + 1.2vw, 2.25rem)` | 700 | `1.18` | `-0.025em` | Page titles (`h1`) |
| `--text-h2` | `clamp(1.375rem, 1.2rem + 0.7vw, 1.75rem)` | 600 | `1.25` | `-0.02em` | Section headings |
| `--text-h3` | `1.1875rem` (19px) | 600 | `1.35` | `-0.015em` | Card group headers, modal titles |
| `--text-h4` | `1rem` (16px) | 600 | `1.4` | `-0.01em` | Subsection labels, order summary title |
| `--text-body-lg` | `1.0625rem` (17px) | 400 | `1.6` | `0` | Hero subtitle, editorial intros |
| `--text-body` | `0.9375rem` (15px) | 400 | `1.55` | `0` | Default body text, descriptions |
| `--text-sm` | `0.875rem` (14px) | 400 / 500 | `1.45` | `0` | Product card titles, nav links, table cells |
| `--text-xs` | `0.75rem` (12px) | 500 / 600 | `1.35` | `0.02em` | Badges, eyebrows, captions, helper text |
| `--text-price-lg` | `clamp(1.375rem, 1.2rem + 0.6vw, 1.75rem)` | 700 | `1.2` | `-0.01em` | PDP price (`tabular-nums`) |
| `--text-price` | `0.9375rem`–`1rem` | 600 | `1.3` | `0` | Product card price (`tabular-nums`) |

---

## 6. Layout Tokens, Spacing, Radius & Elevation

```css
/* Spacing (4px base grid) */
--space-1: 0.25rem;   /* 4px */
--space-2: 0.5rem;    /* 8px */
--space-3: 0.75rem;   /* 12px */
--space-4: 1rem;      /* 16px */
--space-5: 1.25rem;   /* 20px */
--space-6: 1.5rem;    /* 24px */
--space-8: 2rem;      /* 32px */
--space-10: 2.5rem;   /* 40px */
--space-12: 3rem;     /* 48px */
--space-16: 4rem;     /* 64px */
--space-20: 5rem;     /* 80px */
--space-24: 6rem;     /* 96px */

/* Border Radius (restrained, modern commercial) */
--radius-xs: 4px;     /* checkboxes, tight tags */
--radius-sm: 6px;     /* inputs, compact badges */
--radius-md: 10px;    /* buttons, cards, alerts */
--radius-lg: 14px;    /* modals, hero media, promo panels */
--radius-pill: 9999px;/* status pills, cart counter */

/* Elevation (flat-first: borders lead, shadows reserved for floating layers) */
--shadow-none: none;
--shadow-sm: 0 1px 2px rgba(26, 29, 27, 0.05);
--shadow-md: 0 8px 24px rgba(26, 29, 27, 0.08);
--shadow-lg: 0 16px 40px rgba(26, 29, 27, 0.14);

/* Containers & Chrome Heights */
--container-max: 1320px;
--container-narrow: 760px;
--container-admin: 1440px;
--gutter: clamp(1rem, 3.5vw, 2.5rem);
--announcement-h: 36px;
--header-h-mobile: 60px;
--header-h-desktop: 72px;
--admin-sidebar-w: 248px;
--admin-topbar-h: 64px;

/* Z-Index Scale */
--z-base: 0;
--z-sticky: 20;
--z-header: 40;
--z-dropdown: 60;
--z-drawer: 80;
--z-modal: 100;
--z-toast: 120;

/* Motion */
--ease-standard: cubic-bezier(0.2, 0.0, 0.0, 1.0);
--dur-fast: 140ms;
--dur-base: 220ms;
--dur-slow: 320ms;
```

All transitions wrap gracefully under `@media (prefers-reduced-motion: reduce)` so animations collapse to near-instant state changes.

---

## 7. Reusable Component System

Every component is built from semantic HTML, BEM-like scoped CSS classes (`.btn`, `.btn--primary`, `.product-card__title`), and modular Vanilla JS factories that build DOM nodes safely via `document.createElement` / `textContent` (no untrusted `innerHTML`).

| Component | Module / Class | Variants & States | Key UX / Accessibility Details |
| --- | --- | --- | --- |
| **Buttons** | `.btn` | `primary`, `secondary`, `outline`, `ghost`, `danger`, `icon`; sizes `sm`, `md`, `lg`; states `hover`, `focus-visible`, `disabled`, `is-loading` | Minimum `44px` tap target on mobile; loading state swaps label with CSS spinner and sets `aria-busy="true"` |
| **Form Field** | `.field` | Text, email, password (with show/hide toggle), `tel` (`+234` / local hint), select, textarea, checkbox, radio-card | Explicit `<label for>`, `aria-describedby` linking helper & error text, `aria-invalid="true"` on failure |
| **Searchable List** | `createCombobox()` | Closed, open, filtered, no match, disabled. Opens above the field only when there is too little room below. | For one choice from a list that the API supplies; used for the state at checkout. `role="combobox"` with a `listbox`; focus stays in the field and `aria-activedescendant` names the highlighted option; the number of results is read out. Matches the beginning of any word. Arrow keys move, Enter and Tab choose, Escape closes. Unfinished text is never accepted: the last choice comes back. Rows of `44px`. |
| **Search Bar** | `.search-bar` | Inline header/shop bar, mobile expandable overlay, clear (`×`) button | `role="search"`, debounced input (`250ms`), submit works with Enter |
| **Quantity Stepper** | `.qty-stepper` | Min `1`, max = available stock; disabled buttons at bounds | `aria-label="Decrease quantity"` / `"Increase quantity"`, live numeric validation |
| **Product Card** | `createProductCard()` | Default, On Sale, New, Low Stock, Out of Stock, Skeleton | `4:5` image container, category eyebrow, 2-line title clamp, tabular `₦` price + optional struck-through compare price, compact quick-add or "View Product" |
| **Category Card** | `createCategoryCard()` | Square/4:3 visual tile with icon fallback | Links directly to `shop.html?category=<slug>`; clear hover lift |
| **Badge / Pill** | `.badge` | `brand`, `accent`, `success`, `warning`, `danger`, `info`, `neutral` | Short uppercase or title-case label (`In Stock`, `Low Stock`, `Delivered`) |
| **Header & Nav** | `initHeader()` | From 1024px a floating pill: logo, centred links with a thin accent line under the current one, icons for search, account and cart. Below that a flat bar; account and links are in the menu drawer. | The line follows the mouse in 220 ms and returns; with reduced motion it does not move. `nav-state.js` decides which item is current. Live cart count badge (`aria-label="Cart, 3 items"`), account link switches between guest and customer. |
| **Breadcrumbs** | `createBreadcrumbs()` | Trail with `aria-current="page"` on final node | `<nav aria-label="Breadcrumb"><ol>` |
| **Pagination** | `createPagination()` | Prev, numbered pages (truncated window), Next, summary count | Also supports optional "Load more" mode; updates URL query string |
| **Cart Line Item** | `createCartItemRow()` | Standard, Low-stock warning, Unavailable/price-changed warning | Image thumbnail, title link, unit price, stepper, line total, remove button |
| **Order Summary** | `createOrderSummary()` | Cart, Checkout, Order Detail (read-only) | Clear breakdown: Subtotal, Delivery Fee (or *"Calculated at checkout"*; at checkout itself, what to choose next), Total; notice that final totals are confirmed server-side |
| **Order Status Timeline** | `createOrderTimeline()` | `pending` → `confirmed` → `processing` → `shipped` → `delivered` (or `cancelled`) | Uses accessible `<ol>` with current step marked via `aria-current="step"` |
| **KPI Stat Card** | `createKpiCard()` | Normal, Alert/Attention, Empty (`—`), Skeleton | Shows **real data only**; displays subtle `No data yet` or `—` when zero/unavailable |
| **Admin Data Table** | `.data-table` | Sortable headers, row selection (optional), status badge, action menu | Wrapped in `.table-scroll` horizontally scrollable container; optional compact card mode on narrow mobile |
| **Modal / Confirm Dialog** | `openModal()` / `confirmDialog()` | Standard modal, Destructive confirm | Native `<dialog>` (fallback-ready) with backdrop click, `Esc` dismiss, focus trap, focus restoration |
| **Slide-Over Drawer** | `openDrawer()` | Mobile nav drawer, Shop filters drawer, Mini-cart drawer, Admin sidebar drawer | Slides smoothly from edge, locks body scroll, accessible `role="dialog"` + `aria-modal="true"` |
| **Toast Notifications** | `toast.show()` | `success`, `error`, `warning`, `info` | Stacked bottom-right (desktop) / top-center (mobile), `role="status"` + `aria-live="polite"`, auto-dismiss (pause on hover) + close button |
| **Empty / Error / Loading States** | `renderState()` | Skeleton grids, empty state (icon + message + CTA), error state (message + Retry button) | Prevents blank screens during async fetches or zero-result searches |
| **Footer** | `initFooter()` | Multi-column links + contact + newsletter placeholder (flagged) + `© Veyora` | 4 columns desktop → 2 tablet → 1 stacked mobile |
| **Image Uploader (Admin)** | `initImageUploader()` | Drag-and-drop / file picker, thumbnail previews, remove, primary badge | Validates MIME (`image/jpeg`, `image/png`, `image/webp`) and file size client-side (server re-validates) |

---

## 8. Page Architecture

### 8.1 Routing Strategy: Multi-Page Application (MPA) with Shared ES Modules
For a Vanilla HTML/CSS/JS commercial e-commerce storefront, a clean **Multi-Page Application (MPA)** is strongly preferred over a custom hash SPA:
- Real, shareable URLs (`/product.html?slug=...`, `/shop.html?category=electronics`).
- Strong SEO semantics, independent `<title>` and `<meta>` per page.
- Zero fragile client-side router complexity and cleaner code splitting (admin JS never downloads on the customer storefront).
- Works identically on any static file host (and easily adapts to clean URL rewrites later).

---

### 8.2 Customer Storefront (All 12 Required Pages)

#### Shared Storefront Chrome
1. **Announcement Bar** (36px, `#12372A` bg, white text, dismissible): concise service promise (e.g., *"Nationwide delivery across Nigeria · Easy returns"*).
2. **Primary Header** (sticky, `#FFFFFF`, bottom hairline border):
   - Left: Mobile menu toggle (`<1024px`) + **Veyora** wordmark.
   - Center (desktop): Primary links — `Shop`, `Categories ▾` (Electronics, Fashion, Home & Living, Beauty & Personal Care, Sports & Fitness, Accessories), `About`, `Contact`.
   - Right: Inline search (desktop) / Search trigger (mobile), Account link/dropdown, Cart icon with live count pill.
3. **Footer**: Brand summary + tagline, Shop Categories, Customer Care (Contact, Delivery Info, Returns, Order Tracking), Account (Sign In, Register, My Account, Orders), legal/copyright line.

#### Page 1: Homepage (`index.html`)
```text
+-------------------------------------------------------------------+
| Announcement Bar (dismissible)                                    |
+-------------------------------------------------------------------+
| [Logo]    Shop  Categories v  About  Contact   [Search] [Acct][Cart]|
+-------------------------------------------------------------------+
| HERO (Split Editorial: Value Prop + CTA  |  Featured Imagery)     |
|  "Everything You Need. All in One Place."   [Shop Now] [Explore]  |
+-------------------------------------------------------------------+
| Trust Strip (4 compact items: Nationwide Delivery | Secure Pay |  |
|              Quality Checked | Dedicated Support)                 |
+-------------------------------------------------------------------+
| Shop by Category  (6-card grid: 2 cols mobile / 3 tablet / 6 desk)|
+-------------------------------------------------------------------+
| Featured Products (4-col desktop / 2-col mobile product grid)     |
+-------------------------------------------------------------------+
| Promotional Split Band (2-up balanced editorial promos, non-loud) |
+-------------------------------------------------------------------+
| Recently Added Products (4-col desktop / 2-col mobile grid)       |
+-------------------------------------------------------------------+
| Brand Value Banner / Story Preview -> Link to About page          |
+-------------------------------------------------------------------+
| Footer                                                            |
+-------------------------------------------------------------------+
```
- **Data dependencies:** `listCategories()`, `listProducts({ featured: true, limit: 8 })`, `listProducts({ sort: 'newest', limit: 8 })`.

#### Page 2: Shop / Catalogue (`shop.html`)
- Breadcrumb + Page header (`Shop All` or dynamic category name + live result count).
- **Controls Toolbar:** Inline search query chip, active filter chips with "Clear all", Sort dropdown (`Featured`, `Newest`, `Price: Low to High`, `Price: High to Low`, `Name: A–Z`), mobile `Filters` button (opens slide-over drawer).
- **Desktop Layout:** `260px` sticky left filter sidebar + fluid product grid (`3` cols laptop, `4` cols wide desktop, `2` cols mobile).
- **Filters:** Category (checkbox/radio links), Price range in `₦` (Min / Max inputs + Apply button), Availability (`In stock only`).
- **URL-Synced State:** Search, category, min/max price, sort, and page persist in query parameters for shareable links and browser Back/Forward support.
- **Pagination:** Numbered pagination control + "Showing X–Y of Z products".
- **States:** 8-card skeleton loader, no-results empty state with "Reset filters", error state with Retry.

#### Page 3: Product Details (`product.html?slug=<slug>`)
- Breadcrumbs: `Home / Shop / <Category> / <Product Name>`.
- **Above the Fold (2-column desktop, stacked mobile):**
  - Left: Gallery with primary `4:5` image frame + clickable thumbnail strip (keyboard arrow support).
  - Right: Category eyebrow, `<h1>` product name, SKU (subtle muted), tabular `₦` price (+ compare-at price if discounted), availability badge (`In Stock`, `Only X left`, `Out of Stock`), concise short description, reserved **variant selector slot** (ready if Fashion size/color variants are approved), Quantity Stepper, full-width primary **Add to Cart** button, secondary trust bullets (delivery estimate note, return policy note).
- **Below the Fold:** Structured description / specifications panel (clean semantic `<dl>` table for specs when provided by backend).
- **Related Products:** 4-column grid of products from the same category (excluding current product).
- **Missing/Not Found State:** Friendly 404 product card linking back to Shop.

#### Page 4: Shopping Cart (`cart.html`)
- Breadcrumb + `<h1>Shopping Cart</h1>` with item count.
- **2-Column Desktop Layout** (main `1fr` + sticky `360px` Order Summary):
  - Cart items list with image, name, unit price, quantity stepper, line subtotal, Remove action (with undo toast option if feasible or confirm for clarity).
  - Stock/price mismatch notice banner (prepared for server re-validation when Supabase is connected).
  - Order Summary: Subtotal, Delivery estimate note (fee calculated at checkout or shown when known), Order Total, primary **Proceed to Checkout** button, secondary **Continue Shopping** link.
- **Empty State:** Friendly illustration icon, explanation, primary CTA to Shop.

#### Page 5: Checkout (`checkout.html`)
- Minimal distraction-free checkout header option (Logo + `Back to Cart` + secure indicator) while keeping Veyora identity.
- **2-Column Desktop Layout** (form `1fr` + sticky Order Summary `380px`; mobile places collapsible Order Summary accordion at top, with an arrow, the number of items and the total, + form below):
  1. **Contact Details:** Full Name, Email, Phone Number (`+234` / local Nigerian format validation).
  2. **Delivery Address:** Saved address selector (for logged-in users with addresses) OR new address form — State (searchable list of only the states that `GET /delivery-areas` returns, never a list in the frontend) and Delivery Area with the places it covers, first because they decide the fee; then Street Address, City / Town, Landmark (very practical for Nigerian logistics!), Optional Delivery Note. If no state is returned, the page shows only *"Delivery is not available yet. Your cart is kept."*, the two disabled fields and **Check Again**. An API error is not that: it shows the error panel with **Try Again**.
  3. **Delivery Method:** Radio cards (e.g. Standard Delivery / Express Delivery / Pickup — rendered dynamically from `estimateDelivery()` contract, never hardcoded production fees).
  4. **Payment Method:** Radio cards styled cleanly — **actual methods depend on Open Decision #2** (e.g., Card / Transfer via Paystack, Bank Transfer, Pay on Delivery). Clear notice before payment redirect/confirmation.
  5. **Review & Place Order:** The total is repeated above the primary **Place Order** button, which has a loading guard preventing double submission. In a review version one short line there says that the order is a demo; the fixed notice says the rest.
- Inline validation on blur & submit, auto-scroll + focus to first invalid field.

#### Page 6: Login (`login.html`)
- Centered single clean card (`max-width: 440px`) on calm `--color-canvas` with Veyora wordmark.
- Email, Password (with show/hide toggle), "Forgot password?" link slot (coordinating reset flow with Claude), primary **Sign In** button, link to Registration.
- Clear alert banner for invalid credentials / unverified email / network error.
- Supports `?next=` safe internal redirect (strictly validated same-origin relative path!).

#### Page 7: Registration (`register.html`)
- Centered card (`max-width: 480px`).
- Full Name, Email, Phone Number, Password (strength guidance hint), Confirm Password, Terms acceptance checkbox.
- Primary **Create Account** button, link to Login.
- Handles email-confirmation-required state gracefully if enabled in Supabase Auth.

#### Page 8: Customer Account (`account.html`)
- **Account Shell:** Compact vertical navigation sidebar (desktop) / horizontal scrollable pill tabs (mobile): `Profile`, `Addresses`, `Orders`, `Sign Out`.
- **Profile Section:** Editable Full Name, Phone Number, read-only Email (with note), Save Changes button, inline feedback.
- **Addresses Section:** Grid of saved address cards (Default badge, Edit, Delete with confirm dialog, Set as Default), `+ Add Address` modal form reusing the exact Nigerian address fields from Checkout.
- Also displays quick summary linking to recent orders (pulled from `listMyOrders({ limit: 3 })`).

#### Page 9: Order History (`orders.html`)
- Uses the shared Account Shell.
- Filter tabs/select by order status (`All`, `Pending`, `Processing`, `Shipped`, `Delivered`, `Cancelled`).
- Each order card/row shows: Monospace Order Code, Date placed, Status Pill, Item thumbnail strip + item count, Total in `₦`, **View Details** link to `order.html?id=...`.
- Clean empty state linking to Shop.

#### Page 10: Order Details (`order.html?id=<id>`)
- Breadcrumb: `Account / Orders / VYR-...`.
- Header with Order Code, Date placed, Payment Status badge, Order Status badge.
- Visual **Order Status Timeline** (`Pending` → `Confirmed` → `Processing` → `Shipped` → `Delivered`).
- **2-Column Layout:** Left — line items snapshot (image, title, unit price paid at order time, qty, line total); Right — Delivery Address snapshot, Contact details, Delivery method, Payment method, Order Totals breakdown.
- Back to Orders link & Help/Contact reference with prefilled order reference.

#### Page 11: About (`about.html`)
- Editorial calm storytelling layout: Hero intro (*"Everything You Need. All in One Place."*), Mission & Values (3–4 clean grid cards), What We Offer (category overview linking to Shop), Customer Promise (Nigeria-wide convenience, transparent pricing, quality focus), CTA band to Shop / Contact.

#### Page 12: Contact (`contact.html`)
- **2-Column Layout:**
  - Left: Contact form (Name, Email, Phone optional, Subject dropdown including Order Inquiry / Delivery / Product Question / Feedback, optional Order Reference, Message, Submit button wired to `contactService`).
  - Right: Contact information cards (Support email placeholder clearly marked for final config, Business hours, Location city, Quick links to Orders / About).

---

### 8.3 Admin Dashboard (All 9 Required Interfaces)

Shares **Veyora** brand colours, typography, buttons, badges, inputs, modals, and toast system, with a denser functional workspace designed for speed and clarity.

#### Shared Admin Shell
```text
+---------------+---------------------------------------------------+
| [Veyora]      | [=] Page Title          [View Store] [Admin v]    |
|  Admin        +---------------------------------------------------+
|               |                                                   |
| Overview      |  Main Workspace (--color-admin-canvas, pad 24px)  |
| Products      |                                                   |
| Categories    |  Filter bar / KPIs / Tables / Forms               |
| Inventory     |                                                   |
| Orders        |                                                   |
| Customers     |                                                   |
|               |                                                   |
| ------------- |                                                   |
| Back to Store |                                                   |
| Sign Out      |                                                   |
+---------------+---------------------------------------------------+
```
- **Desktop (`≥1024px`):** Fixed `248px` left sidebar (`#FFFFFF`, right border `--color-border`, active item `#EDF3F0` bg + `#12372A` text + left accent bar).
- **Tablet / Mobile (`<1024px`):** Sidebar collapses into a slide-over drawer triggered by topbar hamburger button.
- **Role Gate UX:** Calls `authService.requireAdmin()` on boot (redirects non-admins safely — **enforced authoritatively by Supabase RLS on the backend**).
- **Dev Indicator:** When running against mock data, displays a subtle top banner: *"Mock data mode — figures shown are development placeholders, not live business results."*

#### Admin Interfaces
1. **Dashboard Overview (`admin/index.html`)**
   - **4 KPI Cards** (data-driven only — shows `—` if unavailable): Total Orders, Total Products, Registered Customers, Total Sales (`₦`, based solely on actual paid/eligible orders returned by backend).
   - **Main Grid (2:1 desktop):**
     - Left: **Recent Orders** compact table (Order ID, Customer, Status pill, Total `₦`, Date, View link).
     - Right: **Inventory Alerts** panel (Low stock & Out of stock products with direct links to Inventory adjustment).
   - Quick Action buttons in header: `+ Add Product`, `Manage Orders`.
2. **Product Listing (`admin/products.html`)**
   - Search by name/SKU, Category filter, Status filter (`All`, `Active`, `Draft`, `Archived`), Stock filter (`All`, `In Stock`, `Low Stock`, `Out of Stock`).
   - Responsive table: Thumbnail + Name + SKU, Category, Price (`₦`), Stock count pill, Status pill, Actions (`Edit`, `Toggle Status`, `Delete` with confirm modal).
   - Pagination bar + `+ Add Product` CTA.
3. **Add Product (`admin/product-form.html`)**
   - 2-column form layout:
     - Left (`1fr`): Title, Auto-suggested URL Slug, Short Description, Full Description, Specifications key/value editor, Product Images uploader/preview/reorder primary.
     - Right (`340px`): Status (`Draft`/`Active`/`Archived`), Category select, Price (`₦`) & optional Compare-at Price (`₦`), SKU, Stock Quantity, Low-stock threshold, Featured toggle.
   - Sticky bottom action bar: `Cancel`, `Save Draft`, `Publish / Save Product`.
4. **Edit Product (`admin/product-form.html?id=<id>`)**
   - Reuses the exact Product Form interface pre-populated from `adminService.getProductById(id)`, showing timestamps (`Created`, `Last updated`), image removal/replacement controls, and `Delete Product` danger zone.
5. **Category Management (`admin/categories.html`)**
   - Clean table listing Category image/icon, Name, Slug, Product Count, Display Order, Active toggle, Actions (`Edit`, `Delete` guarded if products exist).
   - Add / Edit handled via focused accessible modal (`<dialog>`).
6. **Inventory Management (`admin/inventory.html`)**
   - Summary alert strip (Low Stock count, Out of Stock count — computed from real data).
   - Search & Stock-status filter chips.
   - Table showing Product, SKU, Category, Available Stock, Low-Stock Threshold, Status pill, `Adjust Stock` button opening an adjustment modal (Set exact / Add / Subtract + numeric amount + optional reason e.g., `Restock`, `Damaged`, `Manual correction`).
   - Client never silently overwrites stock without confirmation; persists through `adminService.adjustInventory()`.
7. **Orders Listing (`admin/orders.html`)**
   - Search by Order Code / customer name / email, Status filter tabs, Date sort.
   - Table: Order Code (monospace), Customer, Items count, Payment Status, Order Status pill, Total (`₦`), Placed Date, `View` link.
   - Pagination controls.
8. **Order Details (`admin/order.html?id=<id>`)**
   - Header with Order Code, Date, Total, current status badges.
   - 2-column grid: Left — Line items snapshot & Order totals; Right — **Update Order Status** control panel (dropdown of allowed next states + confirmation + optional internal note), Customer info, Delivery Address & Phone, Payment reference snapshot.
9. **Customer Listing (`admin/customers.html`)**
   - Search by name/email/phone.
   - Table: Customer Name, Email, Phone, Joined Date, Total Orders, Total Spent (`₦`, derived from backend records), `View` action opening a read-only Customer Detail slide-over drawer (profile summary + saved addresses count + recent orders link).

---

## 9. Responsive Strategy

Mobile-first CSS: base styles target `320px–479px`, progressively enhanced with `min-width` media queries.

### Breakpoints
| Name | Width | Target Devices |
| --- | --- | --- |
| Base | `< 480px` | Small/standard smartphones |
| `sm` | `≥ 480px` | Large smartphones |
| `md` | `≥ 640px` | Phablets / compact tablets |
| `lg` | `≥ 768px` | Tablets (portrait) |
| `xl` | `≥ 1024px` | Tablets (landscape) / laptops |
| `2xl` | `≥ 1280px` | Desktop displays |

### Responsive Behaviour Matrix
| Surface / Pattern | Mobile (`< 640px`) | Tablet (`768px – 1023px`) | Desktop (`≥ 1024px`) |
| --- | --- | --- | --- |
| **Storefront Header** | Hamburger + Logo + Search icon + Cart | Same or compact nav | Full inline nav + Search bar + Account + Cart |
| **Hero Section** | Stacked text then image | Stacked or 2-col compact | 55/45 split horizontal grid |
| **Category Grid** | 2 columns | 3 columns | 6 columns |
| **Product Grid (Home / Shop)** | 2 columns (tight `12px` gap) | 3 columns (`16px` gap) | 4 columns (`20–24px` gap) |
| **Shop Filters** | Slide-over Drawer button | Slide-over Drawer button | Sticky `260px` left sidebar |
| **Product Details** | Stacked gallery + details | Stacked or 1:1 split | 55/45 sticky info column |
| **Cart & Checkout** | Single column; Checkout summary accordion at top | Single column with full summary | 2-column + sticky Order Summary |
| **Account Nav** | Horizontal scroll pill tabs | Horizontal scroll tabs | `220px` vertical left rail |
| **Footer** | 1 column accordion/stacked | 2 columns | 4 columns |
| **Admin Sidebar** | Off-canvas Drawer | Off-canvas Drawer | Fixed `248px` left rail |
| **Admin KPIs** | 1–2 columns | 2 columns | 4 columns |
| **Admin Tables** | `.table-scroll` (`overflow-x: auto`) with pinned min-width & shadow cue | `.table-scroll` | Full table width |

### Overflow Prevention Rules
- `box-sizing: border-box` globally; `img, svg, video { max-width: 100%; height: auto; }`.
- `min-width: 0` on all CSS Grid and Flex children containing text, inputs, or tables.
- Long strings (emails, order references, product URLs) use `overflow-wrap: anywhere` where needed.
- Zero fixed-pixel containers wider than `100vw`.

---

## 10. Accessibility & Usability Standards

Target: **WCAG 2.1 Level AA**.

- **Semantic HTML5:** Proper use of `<header>`, `<nav>`, `<main>`, `<section>`, `<article>`, `<aside>`, `<footer>`, `<figure>`, `<dl>`, `<button type="button|submit">`, and `<a href>`. Never attach click handlers to `<div>` or `<span>`.
- **Skip Link:** Visually hidden *"Skip to main content"* anchor as first focusable element on every page.
- **Heading Hierarchy:** Exactly one `<h1>` per page; no skipped heading levels.
- **Keyboard Navigation:** Full `Tab` / `Shift+Tab` support, `Enter`/`Space` activation, `Esc` closes modals/drawers/dropdowns, arrow keys navigate product gallery thumbnails.
- **Focus Visibility:** Consistent `:focus-visible` pine outline + ring; never suppress outline without an equivalent high-contrast replacement.
- **Focus Management:** Opening a modal/drawer moves focus inside and traps Tab focus; closing restores focus to the triggering element.
- **Screen Readers & ARIA:** `aria-live="polite"` toast container, `aria-expanded` on dropdowns/drawers/accordions, `aria-current="page"` on active nav/breadcrumbs, `aria-busy="true"` during async loading, `aria-invalid` + `aria-describedby` on form errors.
- **Touch Targets:** Minimum `44×44px` hit areas on mobile buttons, icon actions, steppers, and checkboxes.
- **Motion Sensitivity:** All transitions disabled/minimized under `@media (prefers-reduced-motion: reduce)`.
- **Security & Safe DOM:** Render all API/user-supplied strings via `textContent` / `setAttribute` (never raw string interpolation into `innerHTML`). Validate internal redirect URLs (`?next=`).
- **Performance:** Lightweight ES modules, deferred loading, lazy images, explicit aspect ratios, `prefers-reduced-data` friendly sizing.

---

## 11. Frontend File Organization

Cleanly isolated from backend/database folders (e.g., Claude Code's `supabase/` directory). No build step required for initial pure-web development.

```text
veyora/
├── index.html                    # Storefront Homepage
├── shop.html                     # Product Catalogue
├── product.html                  # Product Details (?slug=)
├── cart.html                     # Shopping Cart
├── checkout.html                 # Checkout Flow
├── login.html                    # Sign In
├── register.html                 # Create Account
├── account.html                  # Customer Profile & Addresses
├── orders.html                   # Order History
├── order.html                    # Order Details (?id=)
├── about.html                    # About Veyora
├── contact.html                  # Contact Us
├── admin/
│   ├── index.html                # Admin Dashboard Overview
│   ├── products.html             # Product Listing
│   ├── product-form.html         # Add / Edit Product (?id=)
│   ├── categories.html           # Category Management
│   ├── inventory.html            # Inventory Management
│   ├── orders.html               # Orders Listing
│   ├── order.html                # Admin Order Details (?id=)
│   └── customers.html            # Customer Listing
├── css/
│   ├── tokens.css                # Brand palette, typography, spacing, radii, z-index
│   ├── reset.css                 # Minimal modern CSS reset
│   ├── base.css                  # Typography defaults, focus ring, sr-only, skip-link
│   ├── layout.css                # Container, grids, header, footer, account/admin shells
│   ├── components.css            # Buttons, forms, cards, badges, tables, modals, toasts
│   ├── storefront.css            # Shared storefront sections (hero, trust strip, promos)
│   ├── admin.css                 # Admin workspace refinements & KPI/form layouts
│   └── pages/                    # Lean page-specific styles only when needed
│       ├── home.css
│       ├── shop.css
│       ├── product.css
│       ├── cart-checkout.css
│       └── auth.css
├── js/
│   ├── config.js                 # DATA_SOURCE ('mock' | 'supabase'), app constants
│   ├── core/
│   │   ├── dom.js                # Safe DOM helpers (el(), clear(), text(), formatNaira())
│   │   ├── events.js             # Pub/sub bus (e.g. cart:updated, auth:changed)
│   │   ├── validators.js         # Email, Nigerian phone, password, address validators
│   │   ├── url.js                # Query string state & safe redirect validation
│   │   └── storage.js            # Safe localStorage wrapper (guest cart fallback only)
│   ├── services/                 # Stable contracts consumed by UI (swap adapter here)
│   │   ├── auth.service.js
│   │   ├── catalog.service.js
│   │   ├── cart.service.js
│   │   ├── address.service.js
│   │   ├── checkout.service.js
│   │   ├── order.service.js
│   │   ├── contact.service.js
│   │   └── admin.service.js
│   ├── adapters/                 # Backend-specific adapters (Claude plugs Supabase here)
│   │   └── supabase/             # Reserved directory for Claude Code integration
│   ├── mock/                     # Clearly labelled development fixtures ONLY
│   │   ├── categories.mock.js
│   │   ├── products.mock.js
│   │   ├── orders.mock.js
│   │   ├── users.mock.js
│   │   └── mock-client.js
│   ├── components/
│   │   ├── icons.js              # Lightweight inline SVG icon factory
│   │   ├── header.js             # Storefront header, nav dropdown, mobile drawer, search
│   │   ├── footer.js             # Storefront footer
│   │   ├── admin-shell.js        # Admin sidebar, topbar, drawer, mock banner
│   │   ├── product-card.js       # Product card & skeleton renderer
│   │   ├── category-card.js      # Category tile renderer
│   │   ├── pagination.js         # Pagination renderer
│   │   ├── modal.js              # Accessible modal & confirm dialog
│   │   ├── drawer.js             # Slide-over drawer controller
│   │   ├── toast.js              # Toast notification manager
│   │   ├── states.js             # Loading, empty, error state helpers
│   │   └── order-summary.js      # Shared summary & timeline renderers
│   └── pages/                    # Thin page controllers wiring services <-> components
│       ├── home.page.js
│       ├── shop.page.js
│       ├── product.page.js
│       ├── cart.page.js
│       ├── checkout.page.js
│       ├── login.page.js
│       ├── register.page.js
│       ├── account.page.js
│       ├── orders.page.js
│       ├── order.page.js
│       ├── contact.page.js
│       └── admin/
│           ├── dashboard.page.js
│           ├── products.page.js
│           ├── product-form.page.js
│           ├── categories.page.js
│           ├── inventory.page.js
│           ├── orders.page.js
│           ├── order.page.js
│           └── customers.page.js
├── assets/
│   ├── brand/                    # Favicon SVG, logo mark SVG
│   └── images/                   # Retained legacy artwork; active mock catalog uses remote real photography
└── docs/
    └── frontend-design.md        # This specification
```

> **Note:** Empty CSS/JS files are never pre-created speculatively. Modules are introduced only during their implementation phase.

---

## 12. Frontend / Backend Integration Contracts (Proposed)

These contracts decouple UI rendering from Supabase internals. **Claude Code should review, adjust field names/types as needed, and confirm before Phase 5 integration.**

### 12.1 Standard Response & Error Envelope
Every async service method returns a predictable shape:

```js
/**
 * @template T
 * @typedef {Object} ServiceResult
 * @property {boolean} ok
 * @property {T | null} data
 * @property {ServiceError | null} error
 */

/**
 * @typedef {Object} ServiceError
 * @property {string} code        // e.g. 'UNAUTHENTICATED' | 'FORBIDDEN' | 'NOT_FOUND' | 'VALIDATION_ERROR' | 'OUT_OF_STOCK' | 'CONFLICT' | 'NETWORK_ERROR' | 'UNKNOWN'
 * @property {string} message     // Safe human-readable message for UI display
 * @property {Record<string, string>} [fieldErrors] // Optional field-level validation messages
 */
```

### 12.2 Proposed Core Data Shapes (JSDoc Reference)

> **Currency Note:** Below proposes `*_kobo` integer values (standard for Nigerian payment gateways like Paystack/Flutterwave to avoid floating-point errors; e.g. `₦15,000` = `1500000` kobo). Pending confirmation with Claude Code in Section 13.

```js
// User & Profile
// { id, email, fullName, phone, role: 'customer' | 'admin', createdAt }

// Category
// { id, name, slug, description, imageUrl, sortOrder, isActive, productCount? }

// Product
// {
//   id, sku, name, slug, shortDescription, description,
//   categoryId, categoryName, categorySlug,
//   priceKobo, compareAtPriceKobo | null,
//   stockQty, lowStockThreshold,
//   status: 'draft' | 'active' | 'archived',
//   isFeatured: boolean,
//   images: [{ id, url, alt, isPrimary, sortOrder }],
//   specs: [{ label, value }],
//   createdAt, updatedAt
// }

// Cart & CartItem
// {
//   items: [{
//     id, productId, slug, name, imageUrl,
//     unitPriceKobo, quantity, stockQty,
//     lineTotalKobo, isAvailable, priceChanged
//   }],
//   itemCount,
//   subtotalKobo
// }

// Address
// {
//   id, label, recipientName, phone,
//   street, landmark, city, state, isDefault, createdAt
// }

// DeliveryOption
// { id, label, description, feeKobo, estimatedDays }

// Order (Customer & Admin)
// {
//   id, orderNumber, userId, customerName, customerEmail, customerPhone,
//   status: 'pending' | 'confirmed' | 'processing' | 'shipped' | 'delivered' | 'cancelled',
//   paymentStatus: 'unpaid' | 'pending' | 'paid' | 'failed' | 'refunded',
//   paymentMethod, paymentReference | null,
//   deliveryMethod, shippingAddressSnapshot,
//   subtotalKobo, deliveryFeeKobo, totalKobo,
//   items: [{ productId, sku, nameSnapshot, imageUrlSnapshot, unitPriceKobo, quantity, lineTotalKobo }],
//   customerNote | null,
//   createdAt, updatedAt
// }

// AdminDashboardSummary
// {
//   totalOrders, totalProducts, totalCustomers, totalSalesKobo,
//   lowStockCount, outOfStockCount,
//   recentOrders: Order[],
//   inventoryAlerts: Product[]
// }
```

### 12.3 Service Interfaces Summary
| Service | Proposed Methods |
| --- | --- |
| `authService` | `getSession()`, `getCurrentUser()`, `signIn({ email, password })`, `signUp({ fullName, email, phone, password })`, `signOut()`, `requestPasswordReset(email)`, `updateProfile({ fullName, phone })`, `requireAuth(nextUrl)`, `requireAdmin()` |
| `catalogService` | `listCategories({ includeInactive? })`, `listProducts({ search?, categorySlug?, minPriceKobo?, maxPriceKobo?, inStockOnly?, featured?, sort?, page?, pageSize? })`, `getProductBySlug(slug)`, `getRelatedProducts(productId, categoryId, limit)` |
| `cartService` | `getCart()`, `addItem(productId, quantity)`, `updateQuantity(itemId, quantity)`, `removeItem(itemId)`, `clearCart()`, `syncGuestCartOnLogin()` |
| `addressService` | `listAddresses()`, `createAddress(payload)`, `updateAddress(id, payload)`, `deleteAddress(id)`, `setDefaultAddress(id)` |
| `checkoutService` | `getDeliveryOptions(state)`, `validateCheckout(cart)`, `placeOrder({ contact, addressId | address, deliveryOptionId, paymentMethod, customerNote })` → returns created `Order` (+ optional `paymentRedirectUrl` if online gateway) |
| `orderService` | `listMyOrders({ status?, page?, pageSize? })`, `getMyOrderById(id)` |
| `contactService` | `submitInquiry({ name, email, phone?, subject, orderNumber?, message })` |
| `adminService` | `getDashboardSummary()`, `listProducts(query)`, `getProductById(id)`, `createProduct(payload)`, `updateProduct(id, payload)`, `deleteProduct(id)`, `uploadProductImage(file)`, `listCategories()`, `createCategory(payload)`, `updateCategory(id, payload)`, `deleteCategory(id)`, `listInventory(query)`, `adjustInventory(productId, { mode, amount, reason })`, `listOrders(query)`, `getOrderById(id)`, `updateOrderStatus(id, { status, note? })`, `listCustomers(query)`, `getCustomerById(id)` |

### 12.4 Critical Security Boundary
- The frontend **never** submits authoritative prices, discounts, stock decrements, or order totals to be trusted blindly. `placeOrder` sends product/quantity intent and delivery/payment choices; PostgreSQL / Edge Functions owned by Claude Code recalculate totals, verify stock atomically, and create the order.
- Client-side `requireAdmin()` is **only a UX redirect**; all admin reads and mutations must be protected by Supabase Auth + Row Level Security (RLS).
- No Supabase `service_role` key is ever referenced or bundled in frontend code.

---

## 13. Open Design Decisions & Coordination Questions

Please confirm these items before implementation begins:

### For Product Owner / User
1. **Currency Display Precision:** Display whole Naira (`₦15,000`) everywhere or include kobo decimals (`₦15,000.00`)? *(Recommendation: whole Naira when `.00`, integer kobo in storage.)*
2. **Payment Methods in v1:** Which options should Checkout present? (e.g., Paystack card/transfer/USSD, direct bank transfer with proof upload, Pay on Delivery?)
3. **Product Variants Scope:** Will v1 Fashion / Accessories products require Size/Colour selectors, or single-SKU products first? *(UI layout reserves a clean slot.)*
4. **Guest Checkout vs Account Required:** Can visitors complete checkout as guests, or must they sign in/register first?
5. **Product Image Fit:** Should Electronics/Home product cards use `object-fit: contain` on white/neutral pads while Fashion uses `object-fit: cover`?
6. **Cart Slide-Over Drawer:** Should clicking `Add to Cart` show a toast + update badge, OR open a slide-over mini-cart drawer immediately?
7. **Wishlist / Promo Codes / Product Reviews:** Confirm these are **out of scope for v1** (none listed in master requirements) so UI stays focused and uncluttered.
8. **Fonts Loading Strategy:** Load `Inter` & `Plus Jakarta Sans` via Google Fonts with system fallback, or self-host `.woff2` subsets inside `assets/fonts/` for maximum offline/slow-network reliability?
9. **Placeholder Brand Details for About/Contact:** Final support email, phone/WhatsApp number, Lagos/Abuja office location label, and return-window policy text.

### For Claude Code (Backend & Supabase Alignment)
1. **Currency Storage Unit:** Confirm integer `kobo` (`price_kobo`) vs `numeric(12,2)` Naira so `formatNaira()` and filters match cleanly.
2. **Guest Cart Strategy:** LocalStorage cart synced/merged on login vs anonymous Supabase session cart?
3. **Product Image Storage:** Confirm Supabase Storage bucket name, max file size, allowed MIME types, and whether multiple images per product are stored in a child table or JSON array.
4. **Delivery Fee Calculation:** Flat fee, state/zone lookup table, or dynamic RPC returning delivery options per Nigerian state?
5. **Order Status Enum & Transitions:** Confirm exact enum values and valid admin transition rules so Admin `Update Status` dropdown only exposes legal moves.
6. **Auth Details:** Is email confirmation required after registration? How are admin accounts flagged (e.g., `profiles.role = 'admin'` vs app metadata claim)?
7. **Contact Form Handling:** Persisted to a `contact_messages` table / Edge Function, or external email handler?
8. **Pagination Shape:** Confirm `{ items, total, page, pageSize, totalPages }` response contract across Shop and Admin tables.
9. **URL / Hosting Setup:** Confirm dev server and deployment target (pure static host supporting `/admin/*.html` and query params).

---

## 14. Phased Frontend Implementation Plan

Each phase ends with a review checkpoint before advancing.

| Phase | Scope | Deliverables | Exit Criteria |
| --- | --- | --- | --- |
| **Phase 0: Alignment & Sign-Off** | Review this doc, resolve Section 13 decisions with User & Claude Code | Approved `docs/frontend-design.md` + agreed service contract | Explicit user approval to begin coding |
| **Phase 1: Design System & Core Shell** | CSS tokens, reset, base, layout, core components, icons, safe DOM helpers, config, mock adapter shell | `css/tokens.css`, `reset.css`, `base.css`, `layout.css`, `components.css`, `js/core/*`, `js/components/*`, `js/mock/*` | Shared tokens, buttons, forms, cards, header, footer, modal, drawer, toast verified on sample harness |
| **Phase 2: Storefront Discovery** | Public shopping & brand pages | `index.html`, `shop.html`, `product.html`, `about.html`, `contact.html` + page CSS/JS | Responsive across 320–1440px; search, category/price filter, sort, pagination, gallery, and related products work via `catalogService` |
| **Phase 3: Cart, Checkout & Customer Area** | Transactional & authenticated customer flows | `cart.html`, `checkout.html`, `login.html`, `register.html`, `account.html`, `orders.html`, `order.html` + page CSS/JS | Full end-to-end mock flow: add → update qty → checkout validation → place order → view order history/details; profile & address CRUD UI working |
| **Phase 4: Admin Dashboard** | Operational workspace under `/admin/` | `admin/index.html`, `products.html`, `product-form.html`, `categories.html`, `inventory.html`, `orders.html`, `order.html`, `customers.html` + `admin.css` & controllers | All 9 admin interfaces functional on mock adapter; KPIs labeled as dev preview; responsive drawer & scrollable tables |
| **Phase 5: Supabase Swap & QA Hardening** | Connect Claude Code's `js/adapters/supabase/` adapters, remove mock flag in prod, full verification | Live integration, accessibility audit, mobile/cross-browser QA, performance check | Zero console errors, zero XSS vectors, WCAG AA verified, real data/errors/empty states tested end-to-end |

---

## 15. Frontend Testing & QA Checklist (For Phases 2–5)

- **Viewport Matrix:** `320×568`, `375×812`, `414×896`, `768×1024`, `1024×768`, `1280×800`, `1440×900` — verify zero horizontal page overflow and usable controls.
- **Storefront Journeys:** Search + filter + sort URL persistence; empty search state; out-of-stock button lock; quantity stepper limits; cart persistence on reload; Nigerian phone & address validation errors; checkout submit double-click lock.
- **Admin Journeys:** Collapsed sidebar drawer on mobile; table horizontal scroll usability; create/edit product form validation & image preview; category delete protection; inventory adjustment validation; order status update feedback.
- **Accessibility:** Keyboard-only tabbing through header, drawers, modals, gallery, checkout, and admin tables; visible `:focus-visible`; skip link; contrast verification; screen reader labels on icon buttons.
- **Security & DOM Safety:** Test special characters (`<script>`, quotes, `&`) in search, product names, addresses, and contact form — verify literal safe text rendering with zero HTML injection.
- **Currency & Locale:** Confirm `₦` (`U+20A6`) renders accurately on mobile & desktop fonts and tabular digits align in tables/summaries.
- **States Verification:** Explicitly test Loading skeletons, Empty states, Network/Service errors with Retry, and Auth redirect (`?next=`).
