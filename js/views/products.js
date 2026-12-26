/* js/views/products.js — SPA Products view (Phase 3).
   Extracted from products.html. Preserves search/filter/sort and openAddProduct.
*/
'use strict';

(function (global) {
  let prodQuery = '';
  let prodFilter = 'all';
  let prodSort = 'name';
  let searchHandler = null;
  let sortHandler = null;
  let chipHandlers = [];
  let listClickHandler = null;
  function productStatus(p) {
    if(p.stockQty==null)return {key:'unknown',label:'نامشخص',cls:'accent-amber'};
    const q = Number(p.stockQty) || 0;
    const min = Number(p.minStock) || 0;
    if (q < 0) return { key: 'neg', label: 'موجودی منفی', cls: 'accent-red' };
    if (q === 0) return { key: 'zero', label: 'ناموجود', cls: 'accent-rust' };
    if (min > 0 && q <= min) return { key: 'low', label: 'کم‌موجود', cls: 'accent-amber' };
    return { key: 'ok', label: 'موجود', cls: 'accent-olive' };
  }

  function productValue(p) {
    if (typeof productInventoryValue === 'function') return productInventoryValue(p.id);
    return (Number(p.stockQty) || 0) * (Number(p.buy) || 0);
  }

  // Display-only: cap quantity to 2 decimal places (e.g. 3.176470588 -> 3.18).
  // Does not touch p.stockQty itself or any calculation — formatting only.
  function fmtQty(n) {
    if(n==null)return 'نامشخص';
    var num = Number(n) || 0;
    var rounded = Math.round(num * 100) / 100;
    return String(rounded);
  }

  function renderProductListOnly() {
    const list = document.getElementById('product-list');
    if (!list) return;

    let rows = (data.products || []).slice();
    const q = normalizePersianSearchText(prodQuery);
    if (q) {
      rows = rows.filter(function (p) {
        return (
          normalizePersianSearchText(p.name).includes(q) ||
          normalizePersianSearchText(p.category).includes(q)
        );
      });
    }

    rows = rows.map(function (p) {
      return { p: p, st: productStatus(p), val: productValue(p) };
    });

    if (prodFilter === 'in')
      rows = rows.filter(function (x) {
        return (Number(x.p.stockQty) || 0) > 0;
      });
    else if (prodFilter === 'low')
      rows = rows.filter(function (x) {
        return x.st.key === 'low';
      });
    else if (prodFilter === 'zero')
      rows = rows.filter(function (x) {
        return x.st.key === 'zero';
      });
    else if (prodFilter === 'neg')
      rows = rows.filter(function (x) {
        return x.st.key === 'neg';
      });

    if (prodSort === 'stockDesc')
      rows.sort(function (a, b) {
        return (b.p.stockQty || 0) - (a.p.stockQty || 0);
      });
    else if (prodSort === 'stockAsc')
      rows.sort(function (a, b) {
        return (a.p.stockQty || 0) - (b.p.stockQty || 0);
      });
    else if (prodSort === 'valueDesc')
      rows.sort(function (a, b) {
        return b.val - a.val;
      });
    else
      rows.sort(function (a, b) {
        return (a.p.name || '').localeCompare(b.p.name || '', 'fa');
      });
    // Inactive products remain visible but sort to the bottom (existing convention).
    rows.sort(function (a, b) {
      const aOff = a.p.active === false ? 1 : 0;
      const bOff = b.p.active === false ? 1 : 0;
      return aOff - bOff;
    });

    const sumEl = document.getElementById('product-summary');
    if (sumEl) {
      const allNeg = (data.products || []).filter(function (p) { return productStatus(p).key === 'neg'; }).length;
      const flagHtml = allNeg
        ? '<button type="button" class="lp-flag" data-pf="neg">' + enToFaDigits(String(allNeg)) + ' موجودی منفی</button>'
        : '';
      const totalVal = rows.reduce(function (t, x) { return t + (x.val || 0); }, 0);
      sumEl.innerHTML =
        '<span class="lp-count">' + enToFaDigits(String(rows.length)) + ' کالا<span class="lp-sep" aria-hidden="true">·</span>' +
        toman(totalVal) + ' ت ارزش</span>' + flagHtml;
    }

    if (!rows.length) {
      list.innerHTML =
        '<div class="empty">' +
        ((data.products || []).length
          ? 'موردی پیدا نشد'
          : 'هنوز کالایی ثبت نشده. با + کالا اضافه کنید.') +
        '</div>';
    } else {
      list.innerHTML = rows
        .map(function (x) {
          const p = x.p;
          const st = x.st;
          const val = x.val;
          const unit = p.packageWeight ? 'بسته ' + p.packageWeight : 'عدد';
          const isOff = p.active === false;
          // Visual-only: dim row + compact OFF badge. No behavior change.
          const inactiveBadge = isOff
            ? ' <span class="badge tone-muted" style="display:inline-block;vertical-align:middle;font-size:.72em;padding:1px 7px;margin-right:4px;opacity:1;">غیرفعال</span>'
            : '';
          const offStyle = isOff
            ? 'cursor:pointer;opacity:.42;filter:grayscale(.35);'
            : 'cursor:pointer;';
          const statusExtra =
            st.key === 'low' && p.minStock ? ' (حداقل ' + p.minStock + ')' : '';
          return (
            '<div class="ledger-row tx-row" data-edit-product="' +
            esc(p.id) +
            '" style="' +
            offStyle +
            '">' +
            '<span class="name">' +
            '<span class="tx-row-title">' +
            esc(p.name) +
            inactiveBadge +
            '</span>' +
            '<span class="sub">' +
            esc(p.category || '—') +
            ' · ' +
            esc(String(unit)) +
            '</span>' +
            '<span class="sub ' +
            st.cls +
            '">' +
            st.label +
            statusExtra +
            '</span></span>' +
            '<span class="filler"></span>' +
            '<span class="amount tx-row-amount product-row-summary">' +
            '<span class="product-row-value"><span class="product-row-label">ارزش کل</span><span class="tx-row-total">' +
            toman(val) + ' ت</span></span>' +
            '<span class="product-row-qty"><span class="product-row-label">موجودی</span><span class="product-row-qty-value">' +
            fmtQty(p.stockQty) + ' ' + esc(String(unit)) + '</span></span>' +
            '</span></div>'
          );
        })
        .join('');
    }
  }

  function drawProductsPage(root) {
    const invHref = '#/inventory';
    const chip = function (id, label) {
      return (
        '<button type="button" class="chip ' +
        (prodFilter === id ? 'active' : '') +
        '" data-pf="' +
        id +
        '">' +
        label +
        '</button>'
      );
    };
    root.innerHTML =
      '<div class="btn-row" style="margin-bottom:10px;">' +
      '<a class="btn secondary small has-chevron" href="' +
      invHref +
      '">مشاهده انبار</a></div>' +
      '<div class="lp-search-row"><div class="field lp-search"><input id="product-search" placeholder="جستجوی نام یا دسته‌بندی..." value="' +
      esc(prodQuery) +
      '" autocomplete="off"></div></div>' +
      '<div class="chip-row segmented-control" id="product-chips">' +
      chip('all', 'همه') +
      chip('in', 'موجود') +
      chip('low', 'کم‌موجود') +
      chip('zero', 'ناموجود') +
      '</div>' +
      '<div class="lp-summary-row">' +
      '<div id="product-summary" class="lp-summary"></div>' +
      '<div class="lp-sort">' +
      '<label for="product-sort">مرتب‌سازی</label>' +
      '<select id="product-sort">' +
      '<option value="name"' +
      (prodSort === 'name' ? ' selected' : '') +
      '>نام</option>' +
      '<option value="stockDesc"' +
      (prodSort === 'stockDesc' ? ' selected' : '') +
      '>بیشترین موجودی</option>' +
      '<option value="stockAsc"' +
      (prodSort === 'stockAsc' ? ' selected' : '') +
      '>کمترین موجودی</option>' +
      '<option value="valueDesc"' +
      (prodSort === 'valueDesc' ? ' selected' : '') +
      '>ارزش موجودی</option>' +
      '</select></div></div>' +
      '<div id="product-list" class="tx-list"></div>';

    const searchEl = document.getElementById('product-search');
    searchHandler = function (e) {
      prodQuery = e.target.value;
      renderProductListOnly();
    };
    searchEl.addEventListener('input', searchHandler);

    chipHandlers = [];
    // شمارندهٔ هشدار در خلاصه (جای سگمنت منفی): همان فیلتر را فعال می‌کند
    const prodSumEl = document.getElementById('product-summary');
    if (prodSumEl) {
      prodSumEl.addEventListener('click', function (e) {
        const f = e.target.closest('[data-pf]');
        if (!f) return;
        prodFilter = f.getAttribute('data-pf');
        document.querySelectorAll('#product-chips [data-pf]').forEach(function (b) {
          b.classList.toggle('active', b.getAttribute('data-pf') === prodFilter);
        });
        renderProductListOnly();
      });
    }

    document.querySelectorAll('#product-chips [data-pf]').forEach(function (btn) {
      const fn = function () {
        prodFilter = btn.getAttribute('data-pf');
        document.querySelectorAll('#product-chips [data-pf]').forEach(function (b) {
          b.classList.toggle('active', b.getAttribute('data-pf') === prodFilter);
        });
        renderProductListOnly();
      };
      btn.addEventListener('click', fn);
      chipHandlers.push({ el: btn, fn: fn });
    });

    const sortEl = document.getElementById('product-sort');
    sortHandler = function (e) {
      prodSort = e.target.value;
      renderProductListOnly();
    };
    sortEl.addEventListener('change', sortHandler);

    const list = document.getElementById('product-list');
    listClickHandler = function (e) {
      const row = e.target.closest('[data-edit-product]');
      if (!row) return;
      if (typeof openAddProduct === 'function') openAddProduct(row.getAttribute('data-edit-product'));
    };
    list.addEventListener('click', listClickHandler);

    renderProductListOnly();
  }

  function mount(root, params) {
    let refreshToken = null;
    if (!root) return function () {};
    const fab = document.getElementById('fab');
    if (fab) {
      fab.style.display = 'block';
      fab.onclick = function () {
        if (typeof openAddProduct === 'function') openAddProduct();
      };
    }
    const nav = document.getElementById('nav');
    if (nav) nav.style.display = '';

    prodQuery = '';
    prodFilter = 'all';
    prodSort = 'name';
    drawProductsPage(root);

    refreshToken = ViewHost.setRefresh(renderProductListOnly);

    // openAddProduct calls render() after save — bind to list-only refresh



    return function unmount() {
      ViewHost.clearRefresh(refreshToken);
      refreshToken = null;
      if (searchHandler) {
        const se = document.getElementById('product-search');
        if (se) se.removeEventListener('input', searchHandler);
      }
      searchHandler = null;
      chipHandlers.forEach(function (h) {
        try {
          h.el.removeEventListener('click', h.fn);
        } catch (e) {}
      });
      chipHandlers = [];
      if (sortHandler) {
        const so = document.getElementById('product-sort');
        if (so) so.removeEventListener('change', sortHandler);
      }
      sortHandler = null;
      if (listClickHandler) {
        const list = document.getElementById('product-list');
        if (list) list.removeEventListener('click', listClickHandler);
      }
      listClickHandler = null;
      if (fab) {
        fab.style.display = 'none';
        fab.onclick = null;
      }
      root.innerHTML = '';
    };
  }

  global.ProductsView = { mount: mount, unmount: function () {} };
})(typeof window !== 'undefined' ? window : this);
