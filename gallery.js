/* ─────────────────────────────────────────
   GALLERY — rendering, filter, masonry fallback,
   autoplay handling, pause-motion toggle, detail view.
   Data: gallery.json · Media pipeline: tools/gallery.mjs
───────────────────────────────────────── */
(function () {
  'use strict';

  var GRID_EL = document.getElementById('gallery-grid');
  var DIALOG_EL = document.getElementById('gallery-detail');

  var entries = [];
  var filtered = [];           /* kept for the lightbox prev/next list */
  var paused = false;          /* true when motion must stay off (reduced motion) */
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

  /* ── card rendering ── */
  function cardHTML(entry) {
    var classes = ['g-item'];
    /* Per-entry tints are not rendered — every card uses the theme's
       default surface (--color-surface). The tint stays in gallery.json. */
    /* Landing grid is a pure masonry wall — cards only. Links and
       built-with live in the lightbox instead. */
    return '<article class="' + classes.join(' ') + '" data-id="' + escapeAttr(entry.id) + '">' +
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
    '</article>';
  }

  function render() {
    filtered = entries.slice();
    GRID_EL.innerHTML = filtered.map(cardHTML).join('');
    afterRender();
  }

  /* ── masonry fallback (non grid-lanes browsers) ──
     Shortest-column packer: each card goes into the currently
     shortest column, absolute-positioned at pixel-exact 12px gaps.
     Heights are deterministic — full-bleed media with a known
     aspect-ratio — so no measuring or load-waiting is needed.
     Safari 26.4+ uses native grid-lanes instead (CSS above). */
  var masonryActive = false;
  var resizeObserver = null;
  var lastPackedWidth = -1;

  function initMasonry() {
    if (CSS.supports && CSS.supports('display', 'grid-lanes')) return;   // native
    masonryActive = true;
    if (!resizeObserver) {
      resizeObserver = new ResizeObserver(function () {
        if (GRID_EL.clientWidth !== lastPackedWidth) packColumns();
      });
      resizeObserver.observe(GRID_EL);
    }
    packColumns();
  }

  function packColumns() {
    var GAP = 12;
    var width = GRID_EL.clientWidth;
    if (!width) return;
    lastPackedWidth = width;
    /* column count from the CSS grid's own resolved template */
    var cols = getComputedStyle(GRID_EL).gridTemplateColumns.split(' ').filter(Boolean).length;
    var colWidth = (width - GAP * (cols - 1)) / cols;
    var colHeights = [];
    for (var i = 0; i < cols; i++) colHeights.push(0);

    GRID_EL.querySelectorAll('.g-item').forEach(function (item) {
      var entry = null;
      for (var j = 0; j < entries.length; j++) {
        if (entries[j].id === item.dataset.id) { entry = entries[j]; break; }
      }
      if (!entry) return;
      var h = Math.round(colWidth * entry.h / entry.w);
      /* shortest column, leftmost on ties */
      var c = 0;
      for (var k = 1; k < cols; k++) {
        if (colHeights[k] < colHeights[c] - 0.5) c = k;
      }
      item.style.position = 'absolute';
      item.style.left = Math.round(c * (colWidth + GAP)) + 'px';
      item.style.top = colHeights[c] + 'px';
      item.style.width = colWidth + 'px';
      item.style.gridRowEnd = '';
      /* include the 12px gap after every card, so the next one (in any
         column) starts a uniform gap below; trimmed off the container */
      colHeights[c] += h + GAP;
    });
    GRID_EL.style.height = (Math.max.apply(null, colHeights) - GAP) + 'px';
  }

  function afterRender() {
    initMasonry();
    applyMotionState();
  }

  /* ── motion: reduced motion only ──
     The pause-motion toggle was removed at the owner's request.
     prefers-reduced-motion still pauses every video on load; they
     play on hover or focus and pause on leave. */
  function setVideos(play) {
    GRID_EL.querySelectorAll('video').forEach(function (v) {
      if (play) { v.play().catch(function () {}); }
      else { v.pause(); }
    });
  }

  function applyMotionState() {
    setVideos(!paused);
  }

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
  var openerFromKeyboard = false;

  function openDetail(entry, fromEl) {
    openIndex = filtered.indexOf(entry);
    opener = fromEl;
    DIALOG_EL.querySelector('.g-detail-media').innerHTML = mediaHTML(entry, 'lg');
    DIALOG_EL.querySelector('.g-detail-title').textContent = entry.title;
    DIALOG_EL.querySelector('.g-detail-date').textContent = monthName(entry.date);
    DIALOG_EL.querySelector('.g-detail-context').textContent = entry.context || '';
    DIALOG_EL.querySelector('.g-detail-org').textContent =
      (entry.org ? entry.org + ' · ' : '') + entry.section.charAt(0).toUpperCase() + entry.section.slice(1);
    DIALOG_EL.querySelector('.g-detail-bw').textContent =
      entry.builtWith && entry.builtWith.length ? 'Built with ' + entry.builtWith.join(' · ') : '';
    DIALOG_EL.showModal();
    if (!paused) {
      var v = DIALOG_EL.querySelector('video');
      if (v) v.play().catch(function () {});
    }
  }

  function closeDetail() {
    if (DIALOG_EL.open) DIALOG_EL.close();
    if (opener) { restoreFocus(opener); opener = null; }
  }

  /* Restore focus to the card that opened the lightbox. A mouse-opened
     piece returns silently (no big focus ring — the ring stays for
     keyboard users, who need it); the suppression clears on the next
     keydown anywhere, so tabbing brings the ring back. */
  function restoreFocus(el) {
    if (!openerFromKeyboard) {
      el.classList.add('g-no-ring');
      document.addEventListener('keydown', function clear() {
        document.querySelectorAll('.g-no-ring').forEach(function (n) { n.classList.remove('g-no-ring'); });
        document.removeEventListener('keydown', clear);
      }, { once: true });
    }
    el.focus();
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
      if (entry) {
        openerFromKeyboard = e.detail === 0;   // keyboard-triggered clicks report detail 0
        openDetail(entry, hit);
      }
    }
  });

  DIALOG_EL.addEventListener('click', function (e) {
    if (e.target.closest('[data-close]')) closeDetail();
    if (e.target.closest('[data-prev]')) step(-1);
    if (e.target.closest('[data-next]')) step(1);
  });

  DIALOG_EL.addEventListener('close', function () {
    DIALOG_EL.querySelector('video') && DIALOG_EL.querySelector('video').pause();
    if (opener) { restoreFocus(opener); opener = null; }
  });

  document.addEventListener('keydown', function (e) {
    if (!DIALOG_EL.open) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
  });

  /* ── boot ── */
  fetch('gallery.json')
    .then(function (r) { return r.json(); })
    .then(function (data) {
      entries = order(data.filter(function (e) {
        return e.kind === 'video' || e.kind === 'image';   // rive/live stay unrendered in v1
      }));
      paused = reducedMotion;
      render();
    })
    .catch(function (err) {
      GRID_EL.innerHTML = '<p style="color:var(--color-text-muted)">Gallery data failed to load.</p>';
      console.error('gallery: could not load gallery.json', err);
    });
})();
