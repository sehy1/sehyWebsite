/* js/app.js — Sehy photo portfolio */

(() => {
  'use strict';

  const el = {
    grid: document.getElementById('grid'),
    filters: document.getElementById('filters'),
    empty: document.getElementById('empty'),
    strip: document.getElementById('home-strip'),
    stripImg: document.getElementById('home-img'),
    viewer: document.getElementById('viewer'),
    vImg: document.querySelector('.v-img'),
    vDate: document.querySelector('.v-date'),
    vPrev: document.querySelector('.v-prev'),
    vNext: document.querySelector('.v-next'),
    vClose: document.querySelector('.v-close'),
  };

  const state = {
    data: null,
    filter: 'all',
    list: [],       // flat list of photos currently shown
    index: 0,
    lastFocus: null,
  };

  /* ---------------------------------------------------------------- */

  start();

  async function start() {
    let data = null;
    try {
      const res = await fetch('photos.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error('photos.json: ' + res.status);
      data = await res.json();
    } catch (err) {
      console.warn('Could not load photos.json.', err);
    }

    if (data) applySiteName(data);

    if (!el.grid) return;                       // not the gallery page
    if (!data) {
      showEmpty('The log is empty — run build.py, then reload this page.');
      return;
    }

    state.data = data;
    buildHome();
    buildFilters();
    render();
    wireEvents();
  }

  function applySiteName(data) {
    const name = (data && data.siteName) || 'Sehy';
    const page = document.body.dataset.title;
    document.title = page ? `${page} — ${name}` : name;
    document.querySelectorAll('[data-site-name]').forEach((node) => {
      node.textContent = name;
    });
  }

  function showEmpty(message) {
    if (!el.empty) return;
    el.empty.textContent = message;
    el.empty.hidden = false;
  }

  /* ---------------------------------------------------------------- */

  function buildHome() {
    const home = state.data.home;
    if (!home || !el.strip || !el.stripImg) return;
    el.stripImg.src = home.src;
    el.strip.hidden = false;
  }

  function buildFilters() {
    const items = [{ slug: 'all', name: 'All' }];
    for (const trip of state.data.trips) {
      if (trip.filterable) items.push({ slug: trip.slug, name: trip.name });
    }

    el.filters.innerHTML = '';
    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'filter';
      btn.dataset.slug = item.slug;
      btn.textContent = item.name;
      btn.setAttribute('aria-pressed', String(item.slug === state.filter));
      el.filters.appendChild(btn);
    }
  }

  function render() {
    state.list = [];
    el.grid.innerHTML = '';

    const trips = state.filter === 'all'
      ? state.data.trips
      : state.data.trips.filter((t) => t.slug === state.filter);

    if (!trips.length || !trips.some((t) => t.photos.length)) {
      showEmpty('No photos in this log yet.');
      return;
    }
    el.empty.hidden = true;

    for (const trip of trips) {
      if (state.filter === 'all' && state.data.trips.length > 1) {
        el.grid.appendChild(heading(trip.name));
      }

      for (const photo of trip.photos) {
        const index = state.list.length;

        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'cell';
        
        // This saves the exact aspect ratio so the math works perfectly
        cell.dataset.ratio = (photo.thumb_w && photo.thumb_h) ? (photo.thumb_w / photo.thumb_h) : 1;
        cell.dataset.index = String(index);
        cell.setAttribute('aria-label', `Open photo from ${trip.name}, ${formatDate(photo.date)}`);

        const img = document.createElement('img');
        img.alt = `${trip.name}, ${formatDate(photo.date)}`;
        img.loading = 'lazy';
        img.decoding = 'async';
        img.addEventListener('load', () => img.classList.add('is-loaded'));
        img.src = photo.thumb;
        if (img.complete) img.classList.add('is-loaded');

        cell.appendChild(img);
        el.grid.appendChild(cell);

        state.list.push({ ...photo, trip: trip.name });
      }
    }
    
    // Run the math exactly once after all photos are in the DOM
    applyJustifiedLayout();
  }

  function heading(text) {
    const h = document.createElement('h3');
    h.className = 'trip-heading';
    h.textContent = text;
    return h;
  }

  /* ---------------------------------------------------------------- */

  function wireEvents() {
    el.filters.addEventListener('click', (e) => {
      const btn = e.target.closest('.filter');
      if (!btn) return;
      state.filter = btn.dataset.slug;
      for (const child of el.filters.children) {
        child.setAttribute('aria-pressed', String(child === btn));
      }
      render();
    });

    el.grid.addEventListener('click', (e) => {
      const cell = e.target.closest('.cell');
      if (cell) openViewer(Number(cell.dataset.index));
    });

    el.vClose.addEventListener('click', closeViewer);
    el.vPrev.addEventListener('click', () => step(-1));
    el.vNext.addEventListener('click', () => step(1));

    el.viewer.addEventListener('click', (e) => {
      if (e.target.closest('.v-figure') || e.target.closest('.v-btn')) return;
      closeViewer();
    });

    document.addEventListener('keydown', (e) => {
      if (el.viewer.hidden) return;
      if (e.key === 'Escape') { e.preventDefault(); closeViewer(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
    });

    let startX = null;
    let startY = null;

    el.viewer.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) { startX = null; return; }
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
    }, { passive: true });

    el.viewer.addEventListener('touchend', (e) => {
      if (startX === null) return;
      const dx = e.changedTouches[0].clientX - startX;
      const dy = e.changedTouches[0].clientY - startY;
      startX = null;
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        step(dx < 0 ? 1 : -1);
      }
    }, { passive: true });
  }

  /* ---------------------------------------------------------------- */

  function openViewer(index) {
    if (index < 0 || index >= state.list.length) return;
    state.index = index;
    state.lastFocus = document.activeElement;

    updateViewer();
    el.viewer.hidden = false;
    document.body.classList.add('no-scroll');
    el.vClose.focus();
  }

  function closeViewer() {
    el.viewer.hidden = true;
    document.body.classList.remove('no-scroll');
    el.vImg.removeAttribute('src');
    if (state.lastFocus && state.lastFocus.focus) state.lastFocus.focus();
    state.lastFocus = null;
  }

  function step(delta) {
    const next = state.index + delta;
    if (next < 0 || next >= state.list.length) return;
    state.index = next;
    updateViewer();
  }

  function updateViewer() {
    const photo = state.list[state.index];
    if (!photo) return;

    el.vImg.src = photo.full;
    el.vImg.alt = `${photo.trip}, ${formatDate(photo.date)}`;
    if (photo.w && photo.h) {
      el.vImg.width = photo.w;
      el.vImg.height = photo.h;
    }
    el.vDate.textContent = formatDate(photo.date);

    el.vPrev.disabled = state.index === 0;
    el.vNext.disabled = state.index === state.list.length - 1;

    // Warm the neighbours so the next swipe is instant.
    for (const offset of [-1, 1]) {
      const neighbour = state.list[state.index + offset];
      if (neighbour) {
        const preload = new Image();
        preload.src = neighbour.full;
      }
    }
  }

  /* ---------------------------------------------------------------- */

  function formatDate(iso) {
    if (!iso) return '';
    const [year, month, day] = iso.split('-').map(Number);
    if (!year || !month || !day) return iso;
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
  }

  function applyJustifiedLayout() {
    if (!el.grid) return;
    const containerWidth = el.grid.clientWidth;
    const isMobile = window.innerWidth <= 640;
    
    // Target height for ideal rows
    const targetHeight = isMobile ? 160 : 260; 
    
    // THE FIX: Absolute maximum height. A row will NEVER be taller than this.
    const maxHeight = isMobile ? 170 : 270; 
    const gap = 6;

    let currentRow = [];
    let currentAspectSum = 0;

    const flushRow = () => {
      if (currentRow.length === 0) return;
      
      const totalGap = (currentRow.length - 1) * gap;
      const rowWidthWithoutGaps = containerWidth - totalGap;
      
      // Calculate how tall the row *wants* to be to fill the space perfectly
      let actualHeight = rowWidthWithoutGaps / currentAspectSum;

      // If it wants to be taller than maxHeight (because there aren't enough photos), 
      // force it to stop growing at maxHeight. This stops the giant images.
      if (actualHeight > maxHeight) {
         actualHeight = maxHeight;
      }

      currentRow.forEach(item => {
        item.cell.style.width = `${(item.ratio * actualHeight)}px`;
        item.cell.style.height = `${actualHeight}px`;
        item.cell.classList.add('is-ready');
      });
      
      currentRow = [];
      currentAspectSum = 0;
    };

    const children = Array.from(el.grid.children);

    children.forEach(node => {
      if (node.classList.contains('trip-heading')) {
        flushRow();
        return;
      }

      const cell = node;
      const ratio = parseFloat(cell.dataset.ratio) || 1;
      currentRow.push({ cell, ratio });
      currentAspectSum += ratio;

      const totalGaps = (currentRow.length - 1) * gap;
      const currentHeight = (containerWidth - totalGaps) / currentAspectSum;
      
      // If adding this photo makes the row small enough, it's full. Flush it.
      if (currentHeight <= targetHeight) {
        flushRow();
      }
    });
    
    flushRow(); // flush the final row
  }

  // Listen for window resizes to recalculate the rows
  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(applyJustifiedLayout, 150);
  });
})();