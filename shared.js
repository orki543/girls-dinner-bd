/* Girls Dinner BD - shared code for every page (cart, API calls, header, menu, bottom bar) */
(function () {
  'use strict';
  var GD = (window.GD = {});
  var CART_KEY = 'gd_cart_v1';
  var MAX_QTY = 20;

  /* ---------- small helpers ---------- */
  GD.esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  // Only allow local paths or https links for images
  GD.safeSrc = function (s) {
    s = String(s || '').trim();
    return /^\/[^/\\]/.test(s) || /^https:\/\//i.test(s) ? s : '';
  };
  GD.fmt = function (n) {
    return Number(n || 0).toLocaleString('en-US') + ' ' + (GD._currency || 'TK');
  };
  GD.qs = function (name) {
    return new URLSearchParams(location.search).get(name);
  };

  GD.api = function (path, opts) {
    opts = opts || {};
    var init = { method: opts.method || 'GET', credentials: 'same-origin', headers: {} };
    if (opts.body !== undefined) {
      init.headers['content-type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    return fetch('/api/' + path, init).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { /* not json */ }
        if (!res.ok) {
          var err = new Error((data && data.error) || 'Something went wrong. Please try again.');
          err.status = res.status;
          throw err;
        }
        if (data === null) throw new Error('Could not reach the shop. Please try again.');
        return data;
      });
    }, function () {
      throw new Error('No internet connection. Please try again.');
    });
  };

  /* ---------- settings (cached 5 minutes) ---------- */
  GD.settings = function () {
    if (GD._settingsP) return GD._settingsP;
    var cached = null;
    try {
      var raw = sessionStorage.getItem('gd_settings');
      if (raw) { var o = JSON.parse(raw); if (Date.now() - o.t < 300000) cached = o.v; }
    } catch (e) { /* ignore */ }
    if (cached) { GD._currency = cached.currency || 'TK'; GD._settingsP = Promise.resolve(cached); return GD._settingsP; }
    GD._settingsP = GD.api('settings').then(function (d) {
      GD._currency = d.settings.currency || 'TK';
      try { sessionStorage.setItem('gd_settings', JSON.stringify({ t: Date.now(), v: d.settings })); } catch (e) { /* ignore */ }
      return d.settings;
    }).catch(function () { return {}; });
    return GD._settingsP;
  };

  GD.me = function () {
    if (!GD._meP) {
      GD._meP = GD.api('auth/me').then(function (d) { return d.user; }).catch(function () { return null; });
    }
    return GD._meP;
  };

  /* ---------- cart (kept in this browser: [{id, qty}]) ---------- */
  function readCart() {
    try {
      var list = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
      if (!Array.isArray(list)) return [];
      return list.filter(function (i) {
        return i && Number.isInteger(i.id) && i.id > 0 && Number.isInteger(i.qty) && i.qty > 0;
      }).map(function (i) { return { id: i.id, qty: Math.min(i.qty, MAX_QTY) }; });
    } catch (e) { return []; }
  }
  function writeCart(list) {
    try { localStorage.setItem(CART_KEY, JSON.stringify(list)); } catch (e) { /* private mode */ }
    GD.updateBadge();
  }
  GD.cart = {
    get: readCart,
    count: function () { return readCart().reduce(function (n, i) { return n + i.qty; }, 0); },
    add: function (id, qty, stock) {
      id = Number(id); qty = Number(qty) || 1;
      var list = readCart();
      var item = list.filter(function (i) { return i.id === id; })[0];
      var have = item ? item.qty : 0;
      var limit = Math.min(MAX_QTY, stock != null ? Number(stock) : MAX_QTY);
      if (limit <= 0) return { ok: false, message: 'Sold out' };
      if (have >= limit) return { ok: false, message: stock != null && stock < MAX_QTY ? 'Only ' + stock + ' available' : 'Maximum ' + MAX_QTY + ' per order' };
      var next = Math.min(have + qty, limit);
      if (item) item.qty = next; else list.push({ id: id, qty: next });
      writeCart(list);
      return { ok: true, qty: next };
    },
    setQty: function (id, qty) {
      var list = readCart().map(function (i) { return i.id === id ? { id: id, qty: Math.max(1, Math.min(MAX_QTY, qty)) } : i; });
      writeCart(list);
    },
    remove: function (id) { writeCart(readCart().filter(function (i) { return i.id !== id; })); },
    clear: function () { writeCart([]); }
  };

  GD.updateBadge = function () {
    var b = document.getElementById('badge');
    if (!b) return;
    var n = GD.cart.count();
    b.textContent = n > 99 ? '99+' : n;
    b.classList.toggle('show', n > 0);
  };

  /* ---------- toast ---------- */
  var toastTimer;
  GD.toast = function (msg) {
    var t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 1800);
  };

  /* ---------- product card HTML (same look as the home page shelves) ---------- */
  GD.cardHTML = function (p) {
    var src = GD.safeSrc(p.photo);
    var img = src ? '<img src="' + GD.esc(src) + '" alt="' + GD.esc(p.name) + '" loading="lazy">' : '';
    var old = p.old_price > p.price ? ' <s class="old">' + GD.esc(GD.fmt(p.old_price)) + '</s>' : '';
    var sold = p.stock <= 0;
    return '<div class="card">' +
      '<a href="product.html?id=' + p.id + '" class="card-link"><div class="frame">' + img + '</div><h4>' + GD.esc(p.name) + '</h4></a>' +
      '<div class="price">' + GD.esc(GD.fmt(p.price)) + old + '</div>' +
      '<button class="pill add" type="button" data-id="' + p.id + '" data-stock="' + p.stock + '"' + (sold ? ' disabled' : '') + '>' +
      (sold ? 'Sold out' : 'Add to Cart') + '</button></div>';
  };

  // One click handler for every ".add" button on the page
  GD.bindAddButtons = function () {
    document.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button.add') : null;
      if (!b || b.disabled || !b.dataset.id) return;
      var r = GD.cart.add(Number(b.dataset.id), 1, Number(b.dataset.stock));
      if (!r.ok) { GD.toast(r.message); return; }
      b.classList.add('added'); b.textContent = 'Added ✓';
      var badge = document.getElementById('badge');
      if (badge) { badge.classList.remove('bump'); void badge.offsetWidth; badge.classList.add('bump'); }
      GD.toast('Added to cart ♡');
      setTimeout(function () { b.classList.remove('added'); b.textContent = 'Add to Cart'; }, 1400);
    });
  };

  /* ---------- header, menu and bottom bar for the new pages ---------- */
  var ICONS = {
    search: '<svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="16" cy="16" r="12" fill="#DA78A8" stroke="#000" stroke-width="2.4"/><path d="M9 13a8 8 0 0 1 6-5" stroke="#fff" stroke-width="2.4" fill="none" stroke-linecap="round"/><path d="M25 25l10 10" stroke="#000" stroke-width="5" stroke-linecap="round"/><path d="M25 25l10 10" stroke="#DA78A8" stroke-width="2.4" stroke-linecap="round"/></svg>',
    home: '<svg viewBox="0 0 48 48" fill="#fff"><path d="M24 4L3 22h6v20h11V30h8v12h11V22h6z"/></svg>',
    cats: '<svg viewBox="0 0 48 48" fill="none" stroke="#fff" stroke-width="3.5"><rect x="5" y="5" width="16" height="16"/><rect x="27" y="5" width="16" height="16"/><rect x="5" y="27" width="16" height="16"/><rect x="27" y="27" width="16" height="16"/></svg>',
    cart: '<svg viewBox="0 0 48 48" fill="none" stroke="#fff" stroke-width="3" stroke-linejoin="round"><path d="M2 5h6l6 27h24"/><path d="M10 12h34l-4 16H14"/><path d="M19 12v16M26 12v16M33 12v16M12 20h30"/><circle cx="17" cy="40" r="3.5" fill="#fff"/><circle cx="36" cy="40" r="3.5" fill="#fff"/></svg>',
    user: '<svg viewBox="0 0 48 48" fill="none" stroke="#fff" stroke-width="2.6"><circle cx="24" cy="13" r="8"/><path d="M11 32a13 13 0 0 1 26 0"/><rect x="4" y="32" width="40" height="11"/><path d="M17 38h14" stroke-dasharray="2 2.5"/></svg>'
  };

  // active: 0 home, 1 categories, 2 cart, 3 login/account, -1 none
  GD.chrome = function (active, searchValue) {
    var app = document.querySelector('.app');
    app.insertAdjacentHTML('afterbegin',
      '<header id="top"><div class="brand-wrap"><a class="brand" href="index.html">Girls Dinner BD</a>' +
      '<form class="search" role="search" id="searchForm"><input type="search" id="searchInput" name="q" placeholder="Search" aria-label="Search products" maxlength="60" value="' + GD.esc(searchValue || '') + '">' +
      ICONS.search + '</form></div>' +
      '<button class="burger" id="burger" aria-label="Open menu"><span></span><span></span><span></span></button></header>');
    document.body.insertAdjacentHTML('beforeend',
      '<div class="scrim" id="scrim"></div>' +
      '<aside class="drawer" id="drawer" aria-hidden="true"><button class="drawer-close" id="closeDrawer" aria-label="Close menu">&times;</button>' +
      '<a href="index.html">Home</a><a href="shop.html?filter=new">New Arrivals</a><a href="categories.html">Categories</a><a href="cart.html">My Cart</a><a href="login.html" id="drawerAccount">Login</a></aside>' +
      '<nav class="tabs" aria-label="Main"><div class="tabs-inner">' +
      '<a class="tab' + (active === 0 ? ' active' : '') + '" href="index.html" data-i="0">' + ICONS.home + '<b>HOME</b></a>' +
      '<a class="tab' + (active === 1 ? ' active' : '') + '" href="categories.html" data-i="1">' + ICONS.cats + '<b>CATEGORIES</b></a>' +
      '<a class="tab' + (active === 2 ? ' active' : '') + '" href="cart.html" data-i="2" id="cartTab">' + ICONS.cart + '<b>CART</b><span class="badge" id="badge">0</span></a>' +
      '<a class="tab' + (active === 3 ? ' active' : '') + '" href="login.html" data-i="3" id="loginTab">' + ICONS.user + '<b>LOGIN</b></a>' +
      (active >= 0 ? '<span class="indicator" id="indicator" style="left:' + (active * 25 + 5) + '%"></span>' : '') +
      '</div></nav><div class="toast" id="toast"></div>');
    GD.wireChrome();
    GD.initTabs();
    GD.bindSearch(document.getElementById('searchForm'));
  };

  // menu open/close + header shadow (used by every page, including index and categories)
  GD.wireChrome = function () {
    var burger = document.getElementById('burger'), drawer = document.getElementById('drawer'), scrim = document.getElementById('scrim');
    var header = document.getElementById('top');
    if (header) addEventListener('scroll', function () { header.classList.toggle('scrolled', scrollY > 8); }, { passive: true });
    if (!burger || !drawer || !scrim || burger.dataset.wired) return;
    burger.dataset.wired = '1';
    function setMenu(open) {
      burger.classList.toggle('open', open); drawer.classList.toggle('open', open);
      scrim.classList.toggle('show', open); drawer.setAttribute('aria-hidden', String(!open));
    }
    burger.onclick = function () { setMenu(!drawer.classList.contains('open')); };
    scrim.onclick = function () { setMenu(false); };
    var close = document.getElementById('closeDrawer');
    if (close) close.onclick = function () { setMenu(false); };
    drawer.querySelectorAll('a').forEach(function (a) { a.addEventListener('click', function () { setMenu(false); }); });
  };

  GD.bindSearch = function (form) {
    if (!form) return;
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var q = (form.querySelector('input') || {}).value || '';
      q = q.trim();
      location.href = q ? 'shop.html?q=' + encodeURIComponent(q) : 'shop.html';
    });
  };

  // Fix cart/login links + the cart badge, and switch LOGIN -> ACCOUNT when signed in
  GD.initTabs = function () {
    GD.updateBadge();
    var cartTab = document.getElementById('cartTab'); if (cartTab) cartTab.setAttribute('href', 'cart.html');
    var loginTab = document.getElementById('loginTab'); if (loginTab) loginTab.setAttribute('href', 'login.html');
    GD.me().then(function (user) {
      if (!user) return;
      if (loginTab) { loginTab.setAttribute('href', 'account.html'); var b = loginTab.querySelector('b'); if (b) b.textContent = 'ACCOUNT'; }
      var d = document.getElementById('drawerAccount'); if (d) { d.setAttribute('href', 'account.html'); d.textContent = 'My Account'; }
    });
    GD.settings(); // warms currency
  };

  window.addEventListener('pageshow', function () { GD.updateBadge(); });
})();
