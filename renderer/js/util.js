// Small DOM and formatting helpers shared by the interface scripts.
window.U = (() => {
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  // h('div.cls', {attr}, ...children)
  function h(tag, attrs, ...children) {
    const [name, ...classes] = tag.split('.');
    const el = document.createElement(name || 'div');
    if (classes.length) el.className = classes.join(' ');
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'text') el.textContent = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }

  function icon(name, cls = '') {
    const span = document.createElement('span');
    span.className = `ico ${cls}`.trim();
    span.setAttribute('aria-hidden', 'true');
    span.innerHTML = window.ICONS[name] || window.ICONS.file; // trusted, static SVG
    return span;
  }

  function fillIcons(root = document) {
    for (const el of $$('[data-icon]', root)) {
      el.innerHTML = window.ICONS[el.dataset.icon] || '';
      el.classList.add('ico');
    }
  }

  function bytes(n) {
    if (n === null || n === undefined) return '';
    if (n < 1024) return `${n} B`;
    const units = ['KB', 'MB', 'GB', 'TB'];
    let v = n / 1024;
    let i = 0;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
  }

  function duration(ms) {
    const s = Math.max(1, Math.round(ms / 1000));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
    return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
  }

  const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

  // "just now", "5 min ago", "yesterday 14:05", "3 Oct 2026"
  function ago(time, now = Date.now()) {
    const d = new Date(time);
    const s = Math.round((now - time) / 1000);
    const clock = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    const today = new Date(now).setHours(0, 0, 0, 0);
    if (time >= today) return `today ${clock}`;
    if (time >= today - 86400000) return `yesterday ${clock}`;
    return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  }

  // Toast messages at the bottom of the window.
  function toast(message, { kind = 'info', timeout = 5000, action } = {}) {
    const box = $('#toasts');
    const el = h(`div.toast.${kind}`, { role: kind === 'error' ? 'alert' : 'status' },
      icon(kind === 'error' ? 'alert' : kind === 'success' ? 'check-circle' : 'info'),
      h('span.toast-msg', { text: message }),
      action ? h('button.link-btn', { type: 'button', onclick: () => { action.run(); el.remove(); } }, action.label) : null,
      h('button.icon-btn.small', { type: 'button', 'aria-label': 'Dismiss', onclick: () => el.remove() }, icon('x')));
    box.append(el);
    while (box.children.length > 4) box.firstChild.remove();
    if (timeout) setTimeout(() => el.remove(), timeout);
  }

  // Lightweight tooltips for anything with data-tip (also used as the
  // accessible description).
  function initTooltips() {
    const tip = $('#tooltip');
    let timer = null;
    let current = null;
    const show = (el) => {
      const text = el.dataset.tip;
      if (!text) return;
      tip.textContent = text;
      tip.hidden = false;
      const r = el.getBoundingClientRect();
      const t = tip.getBoundingClientRect();
      let top = r.bottom + 8;
      if (top + t.height > window.innerHeight - 8) top = r.top - t.height - 8;
      const left = Math.max(8, Math.min(window.innerWidth - t.width - 8, r.left + r.width / 2 - t.width / 2));
      tip.style.top = `${top}px`;
      tip.style.left = `${left}px`;
    };
    const hide = () => { clearTimeout(timer); tip.hidden = true; current = null; };
    document.addEventListener('pointerover', (e) => {
      const el = e.target.closest('[data-tip]');
      if (el === current) return;
      hide();
      if (!el) return;
      current = el;
      timer = setTimeout(() => show(el), 500);
    });
    document.addEventListener('focusin', (e) => {
      const el = e.target.closest('[data-tip]');
      hide();
      if (el && el.matches(':focus-visible')) { current = el; timer = setTimeout(() => show(el), 300); }
    });
    document.addEventListener('focusout', hide);
    document.addEventListener('pointerdown', hide);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
    // Make tips available to screen readers too.
    const describe = () => {
      for (const el of $$('[data-tip]')) if (!el.getAttribute('aria-description')) el.setAttribute('aria-description', el.dataset.tip);
    };
    describe();
    let queued = false;
    new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; describe(); });
    }).observe(document.body, { subtree: true, childList: true });
  }

  function announce(text) {
    const el = $('#sr-status');
    el.textContent = '';
    setTimeout(() => { el.textContent = text; }, 50);
  }

  return { $, $$, h, icon, fillIcons, bytes, duration, plural, ago, toast, initTooltips, announce };
})();
