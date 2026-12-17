/* ─────────────────────────────────────────
   GALLERY — rendering, filter, masonry fallback,
   autoplay handling, pause-motion toggle, detail view.
   Data: gallery.json · Media pipeline: tools/gallery.mjs
───────────────────────────────────────── */
(function () {
  'use strict';

  var GRID_EL = document.getElementById('gallery-grid');
  var FILTER_EL = document.getElementById('gallery-filter');
  var PAUSE_EL = document.getElementById('gallery-pause');
  var DIALOG_EL = document.getElementById('gallery-detail');

  var MOTION_KEY = 'gallery-motion-paused';
  var FILTERS = ['all', 'shipped', 'cooked'];

  var entries = [];
  var filtered = [];
  var paused = false;          // pause-motion toggle state
  var reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ── Umami (guarded — see components/analytics.js for the site's
        pattern; nothing breaks if Umami is blocked) ── */
  function track(name, data) {
    try {
      if (window.umami && typeof window.umami.track === 'function') {
        window.umami.track(name, data);
      }
    } catch (e) { /* blocked — ignore */ }
  }

  function store(key, value) {
    try {
      if (value === undefined) return localStorage.getItem(key);
      localStorage.setItem(key, value);
    } catch (e) { return null; }
  }

  /* ── helpers ── */
  function monthName(date) {
    var names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
                 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var parts = date.split('-');
    return names[Number(parts[1]) - 1] + ' ' + parts[0];
  }

  /* Ordering: pinned first in array order, then by date newest first. */
  function order(list) {
    var pinned = list.filter(function (e) { return e.pinned; });
    var rest = list.filter(function (e) { return !e.pinned; });
    rest.sort(function (a, b) { return b.date.localeCompare(a.date); });
    return pinned.concat(rest);
  }

  function tileHeight(entry) {
    /* intrinsic height of the tile media at 720px wide */
    return Math.round(720 * entry.h / entry.w);
  }

  function mediaHTML(entry, size) {
    var suffix = size === 'lg' ? '-lg' : '';
    var w = size === 'lg' ? (entry.kind === 'video' ? 1280 : 1600) : 720;
    var h = Math.round(w * entry.h / entry.w);
    if (entry.kind === 'video') {
      return '<video autoplay muted loop playsinline preload="metadata" width="' + w +
        '" height="' + h + '" aria-label="' + escapeAttr(entry.alt) + '">' +
        '<source src="/gallery/' + entry.src + suffix + '.webm#t=0.01" type="video/webm">' +
        '<source src="/gallery/' + entry.src + suffix + '.mp4#t=0.01" type="video/mp4">' +
        '</video>';
    }
    return '<picture>' +
      '<source srcset="/gallery/' + entry.src + suffix + '.avif" type="image/avif">' +
      '<img src="/gallery/' + entry.src + suffix + '.webp" alt="' + escapeAttr(entry.alt) +
      '" width="' + w + '" height="' + h + '" loading="lazy" decoding="async">' +
      '</picture>';
  }

  function escapeAttr(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  }

  function escapeText(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function linkFor(entry) {
    if (entry.caseStudy) {
      return { label: 'Read case study →', href: entry.caseStudy, type: 'case-study' };
    }
    if (entry.liveUrl) {
      return { label: 'View production ↗', href: entry.liveUrl, type: 'production' };
    }
    return null;
  }

  /* ── card rendering ── */
  function cardHTML(entry) {
    var classes = ['g-item'];
    if (entry.featured) classes.push('is-featured');
    if (entry.tint) classes.push('is-tinted');
    var tintStyle = entry.tint
      ? ' style="--card-tint:' + escapeAttr(entry.tint) + '"'
      : '';
    var link = linkFor(entry);
    var bar = link
      ? '<a class="g-bar" href="' + escapeAttr(link.href) + '" data-link-type="' + link.type +
        '" data-id="' + escapeAttr(entry.id) + '"' +
        (link.type === 'production' ? ' target="_blank" rel="noopener noreferrer"' : '') +
        '>' + link.label + '</a>'
      : '';
    var foot = !entry.caseStudy && !entry.liveUrl && entry.builtWith && entry.builtWith.length
      ? '<p class="g-foot">' + entry.builtWith.map(escapeText).join(' · ') + '</p>'
      : '';
    return '<article class="' + classes.join(' ') + '" data-id="' + escapeAttr(entry.id) + '"' + tintStyle + '>' +
      '<div class="g-card">' +
        '<button class="g-hit" data-open="' + escapeAttr(entry.id) + '" aria-haspopup="dialog">' +
          '<header class="g-card-head">' +
            '<span class="g-card-title">' + escapeText(entry.title) + '</span>' +
            '<span class="g-card-date">' + monthName(entry.date) + '</span>' +
          '</header>' +
          '<div class="g-media" style="aspect-ratio:' + entry.w + ' / ' + entry.h + '">' +
            mediaHTML(entry, 'tile') +
          '</div>' +
        '</button>' +
      '</div>' +
      bar + foot +
    '</article>';
  }

  function render() {
    GRID_EL.innerHTML = filtered.map(cardHTML).join('');
    afterRender();
  }

  function applyFilter(next, options) {
    var f = FILTERS.indexOf(next) > -1 ? next : 'all';
    filtered = f === 'all' ? entries.slice() : entries.filter(function (e) { return e.section === f; });
    FILTER_EL.querySelectorAll('button').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.filter === f));
    });
    var url = f === 'all' ? location.pathname : location.pathname + '?f=' + f;
    try { history.replaceState(null, '', url); } catch (e) {}
    if (!(options && options.silent)) track('gallery-filter', { filter: f });
    render();
  }

  /* ── masonry fallback (non grid-lanes browsers) ── */
  var masonryActive = false;
  var resizeObserver = null;

  function initMasonry() {
    if (CSS.supports && CSS.supports('display', 'grid-lanes')) return;   // native
    masonryActive = true;
    resizeObserver = new ResizeObserver(function (changes) {
      changes.forEach(function (c) { sizeItem(c.target); });
    });
    layoutMasonry();
  }

  function layoutMasonry() {
    if (!masonryActive) return;
    GRID_EL.querySelectorAll('.g-item').forEach(function (item) {
      sizeItem(item);
      resizeObserver.observe(item);
    });
  }

  function sizeItem(item) {
    var ROW = 4, GAP = 12;
    var h = item.getBoundingClientRect().height;
    /* span enough 4px rows + gaps to cover the card's real height */
    var span = Math.max(1, Math.ceil((h + GAP) / (ROW + GAP)));
    item.style.gridRowEnd = 'span ' + span;
  }

  function afterRender() {
    initMasonry();
    applyMotionState();
  }

  /* ── motion: pause toggle + reduced motion ── */
  function setVideos(play) {
    GRID_EL.querySelectorAll('video').forEach(function (v) {
      if (play) { v.play().catch(function () {}); }
      else { v.pause(); }
    });
  }

  function applyMotionState() {
    setVideos(!paused);
    PAUSE_EL.setAttribute('aria-pressed', String(paused));
    PAUSE_EL.querySelector('.g-pause-label').textContent =
      paused ? 'Motion paused' : 'Pause motion';
    PAUSE_EL.querySelector('.material-symbols-rounded').textContent =
      paused ? 'play_circle' : 'pause_circle';
  }

  PAUSE_EL.addEventListener('click', function () {
    paused = !paused;
    store(MOTION_KEY, paused ? '1' : '0');
    applyMotionState();
  });

  /* Reduced motion: start paused; play on hover or focus, pause on leave. */
  if (reducedMotion) {
    paused = true;
    GRID_EL.addEventListener('mouseover', function (e) {
      var v = e.target.closest('.g-item') && e.target.closest('.g-item').querySelector('video');
      if (v) v.play().catch(function () {});
    });
    GRID_EL.addEventListener('mouseout', function (e) {
      var item = e.target.closest('.g-item');
      var v = item && item.querySelector('video');
      if (v) v.pause();
    });
    GRID_EL.addEventListener('focusin', function (e) {
      var v = e.target.closest('.g-item') && e.target.closest('.g-item').querySelector('video');
      if (v) v.play().catch(function () {});
    });
    GRID_EL.addEventListener('focusout', function (e) {
      var item = e.target.closest('.g-item');
      var v = item && item.querySelector('video');
      if (v) v.pause();
    });
  }

  /* ── detail view (prototype: basic dialog — polish and deep
        links come in step 3 of the spec) ── */
  var openIndex = -1;
  var opener = null;

  function openDetail(entry, fromEl) {
    openIndex = filtered.indexOf(entry);
    opener = fromEl;
    var link = linkFor(entry);
    if (entry.tint) {
      DIALOG_EL.style.setProperty('--card-tint', entry.tint);
      DIALOG_EL.setAttribute('data-tinted', '');
    } else {
      DIALOG_EL.style.removeProperty('--card-tint');
      DIALOG_EL.removeAttribute('data-tinted');
    }
    DIALOG_EL.querySelector('.g-detail-media').innerHTML = mediaHTML(entry, 'lg');
    DIALOG_EL.querySelector('.g-detail-title').textContent = entry.title;
    DIALOG_EL.querySelector('.g-detail-date').textContent = monthName(entry.date);
    DIALOG_EL.querySelector('.g-detail-context').textContent = entry.context || '';
    DIALOG_EL.querySelector('.g-detail-org').textContent =
      (entry.org ? entry.org + ' · ' : '') + entry.section.charAt(0).toUpperCase() + entry.section.slice(1);
    DIALOG_EL.querySelector('.g-detail-bw').textContent =
      entry.builtWith && entry.builtWith.length ? 'Built with ' + entry.builtWith.join(' · ') : '';
    var bar = DIALOG_EL.querySelector('.g-detail-link');
    if (link) {
      bar.hidden = false;
      bar.textContent = link.label;
      bar.href = link.href;
      bar.dataset.linkType = link.type;
      bar.dataset.id = entry.id;
      if (link.type === 'production') { bar.target = '_blank'; bar.rel = 'noopener noreferrer'; }
      else { bar.removeAttribute('target'); bar.removeAttribute('rel'); }
    } else {
      bar.hidden = true;
    }
    DIALOG_EL.showModal();
    if (!paused) {
      var v = DIALOG_EL.querySelector('video');
      if (v) v.play().catch(function () {});
    }
  }

  function closeDetail() {
    if (DIALOG_EL.open) DIALOG_EL.close();
    if (opener) { opener.focus(); opener = null; }
  }

  function step(delta) {
    if (openIndex < 0 || !filtered.length) return;
    openIndex = (openIndex + delta + filtered.length) % filtered.length;
    openDetail(filtered[openIndex], opener);
  }

  GRID_EL.addEventListener('click', function (e) {
    var hit = e.target.closest('.g-hit');
    if (hit) {
      var entry = entries.find(function (x) { return x.id === hit.dataset.open; });
      if (entry) openDetail(entry, hit);
      return;
    }
    var bar = e.target.closest('.g-bar');
    if (bar) {
      track('gallery-link', { id: bar.dataset.id, type: bar.dataset.linkType });
    }
  });

  DIALOG_EL.addEventListener('click', function (e) {
    if (e.target.closest('[data-close]')) closeDetail();
    if (e.target.closest('[data-prev]')) step(-1);
    if (e.target.closest('[data-next]')) step(1);
    var bar = e.target.closest('.g-detail-link');
    if (bar && !bar.hidden) {
      track('gallery-link', { id: bar.dataset.id, type: bar.dataset.linkType });
    }
  });

  DIALOG_EL.addEventListener('close', function () {
    DIALOG_EL.querySelector('video') && DIALOG_EL.querySelector('video').pause();
    if (opener) { opener.focus(); opener = null; }
  });

  document.addEventListener('keydown', function (e) {
    if (!DIALOG_EL.open) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
  });

  /* ── filter buttons ── */
  FILTER_EL.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-filter]');
    if (b) applyFilter(b.dataset.filter);
  });

  /* ── boot ── */
  fetch('gallery.json')
    .then(function (r) { return r.json(); })
    .then(function (data) {
      entries = order(data.filter(function (e) {
        return e.kind === 'video' || e.kind === 'image';   // rive/live stay unrendered in v1
      }));
      var params = new URLSearchParams(location.search);
      var initial = FILTERS.indexOf(params.get('f')) > -1 ? params.get('f') : 'all';
      paused = reducedMotion || store(MOTION_KEY) === '1';
      applyFilter(initial, { silent: true });
    })
    .catch(function (err) {
      GRID_EL.innerHTML = '<p style="color:var(--color-text-muted)">Gallery data failed to load.</p>';
      console.error('gallery: could not load gallery.json', err);
    });
})();
