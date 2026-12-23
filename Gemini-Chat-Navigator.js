// ==UserScript==
// @name         Gemini Konuşma Rehberi (Sağ Panel)
// @namespace    https://gemini.google.com/
// @version      2.4.0
// @description  Uzayan Gemini konuşmalarındaki eski mesajları otomatik yükler, önbellekte saklar, yıldızlama ve arama ile sayfanın sağında listeler.
// @author       Gemini
// @match        https://gemini.google.com/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  const PANEL_ID = 'gkr-root-panel';
  const TOGGLE_ID = 'gkr-toggle-fab';
  const STYLE_ID = 'gkr-styles';

  const KEY_OPEN = 'gkr_panel_open';
  const KEY_TAB = 'gkr_active_tab';
  const KEY_STAR_ONLY = 'gkr_star_only';
  const KEY_FOCUS_MODE = 'gkr_focus_mode';
  const KEY_MSG_CACHE_PREFIX = 'gkr_msgs_v2_';
  const KEY_CHAT_CACHE = 'gkr_chats_v2';
  const KEY_STARS_MSG = 'gkr_stars_msgs_v2';
  const KEY_STARS_CHAT = 'gkr_stars_chats_v2';

  const MAX_AUTO_SCROLL_ROUNDS = 80;
  const STABLE_ROUNDS_LIMIT = 4;

  const state = {
    open: localStorage.getItem(KEY_OPEN) !== 'false',
    tab: localStorage.getItem(KEY_TAB) === 'chats' ? 'chats' : 'messages',
    starOnly: localStorage.getItem(KEY_STAR_ONLY) === 'true',
    focusMode: localStorage.getItem(KEY_FOCUS_MODE) === 'true',
    selectedMessageId: null,
    search: '',
    chatKey: getChatKey(),
    messages: [], // [{ id, text, preview, el, seenAt }]
    chats: [],    // [{ href, text, active }]
    starredMsgs: loadJson(KEY_STARS_MSG, {}),   // { [chatKey]: { [msgId]: true } }
    starredChats: loadJson(KEY_STARS_CHAT, {}), // { [href]: true }
    activeMessageId: null,
    lastUrl: location.href,
    observer: null,
    refreshTimer: null,
    scrollContainer: null,
    scrollBound: null,
    theme: 'dark',
    loadingHistory: false,
    stopLoadingRequested: false,
    statusText: '',
    autoHideTimer: null,
    isPointerInside: false,
  };

  /* -------------------- Yardımcı Fonksiyonlar -------------------- */

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Depolama doluysa sessizce devam et
    }
  }

  function getChatKey() {
    const m = location.pathname.match(/\/app\/([a-zA-Z0-9_-]+)/);
    return m ? m[1] : location.pathname || 'home';
  }

  function getMsgCacheKey(chatKey = state.chatKey) {
    return KEY_MSG_CACHE_PREFIX + chatKey;
  }

  function trLower(text) {
    return (text || '').toLocaleLowerCase('tr-TR');
  }

  function normalizeText(text) {
    return (text || '').replace(/\s+/g, ' ').trim();
  }

  function truncate(text, maxLen = 150) {
    const n = normalizeText(text);
    if (!n) return '';
    return n.length > maxLen ? n.slice(0, maxLen - 1).trimEnd() + '…' : n;
  }

  function hashText(str) {
    let h = 2166136261;
    const sample = str.slice(0, 800);
    for (let i = 0; i < sample.length; i++) {
      h ^= sample.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return 'm_' + (h >>> 0).toString(36) + '_' + sample.length;
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [key, val] of Object.entries(attrs)) {
      if (key === 'class') node.className = val;
      else if (key === 'text') node.textContent = val;
      else if (key.startsWith('on') && typeof val === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), val);
      } else if (val !== undefined && val !== null) {
        node.setAttribute(key, String(val));
      }
    }
    for (const child of children) {
      if (child) node.appendChild(child);
    }
    return node;
  }

  function createSvgIcon(paths, size = 16, fill = 'none') {
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('fill', fill);
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    for (const d of paths) {
      const p = document.createElementNS(svgNS, 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    }
    return svg;
  }

  const STAR_PATH = 'M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z';

  function detectTheme() {
    const bg = getComputedStyle(document.body).backgroundColor || '';
    const match = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (match) {
      const r = Number(match[1]);
      const g = Number(match[2]);
      const b = Number(match[3]);
      const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      return luminance > 0.5 ? 'light' : 'dark';
    }
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }

  /* -------------------- Stiller -------------------- */

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      #${PANEL_ID}, #${TOGGLE_ID} {
        font-family: "Google Sans", "Roboto", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        box-sizing: border-box;
      }
      #${PANEL_ID} *, #${TOGGLE_ID} * {
        box-sizing: border-box;
      }

      #${PANEL_ID}[data-theme="dark"], #${TOGGLE_ID}[data-theme="dark"] {
        --gkr-bg: rgba(24, 25, 28, 0.95);
        --gkr-surface: rgba(36, 38, 42, 0.92);
        --gkr-surface-hover: rgba(56, 59, 66, 0.96);
        --gkr-border: rgba(255, 255, 255, 0.10);
        --gkr-text: #e8eaed;
        --gkr-muted: #9aa0a6;
        --gkr-accent: #8ab4f8;
        --gkr-accent-bg: rgba(138, 180, 248, 0.16);
        --gkr-star: #fbbc04;
        --gkr-star-bg: rgba(251, 188, 4, 0.16);
        --gkr-danger: #f28b82;
        --gkr-shadow: 0 12px 36px rgba(0, 0, 0, 0.48);
        --gkr-scrollbar: rgba(255, 255, 255, 0.18);
      }

      #${PANEL_ID}[data-theme="light"], #${TOGGLE_ID}[data-theme="light"] {
        --gkr-bg: rgba(255, 255, 255, 0.96);
        --gkr-surface: rgba(244, 246, 249, 0.96);
        --gkr-surface-hover: rgba(232, 236, 243, 0.98);
        --gkr-border: rgba(0, 0, 0, 0.10);
        --gkr-text: #1f1f1f;
        --gkr-muted: #5f6368;
        --gkr-accent: #1a73e8;
        --gkr-accent-bg: rgba(26, 115, 232, 0.12);
        --gkr-star: #e37400;
        --gkr-star-bg: rgba(251, 188, 4, 0.20);
        --gkr-danger: #d93025;
        --gkr-shadow: 0 12px 32px rgba(0, 0, 0, 0.14);
        --gkr-scrollbar: rgba(0, 0, 0, 0.18);
      }

      #${PANEL_ID} {
        position: fixed;
        top: 68px;
        right: 14px;
        bottom: 20px;
        width: 304px;
        z-index: 99990;
        display: flex;
        flex-direction: column;
        background: var(--gkr-bg);
        color: var(--gkr-text);
        border: 1px solid var(--gkr-border);
        border-radius: 16px;
        box-shadow: var(--gkr-shadow);
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        overflow: hidden;
        transition: opacity 0.18s ease, transform 0.2s ease;
      }

      #${PANEL_ID}.gkr-fading {
        opacity: 0.14;
        transition: opacity 5s linear, transform 0.2s ease;
      }

      #${PANEL_ID}.gkr-hidden {
        opacity: 0;
        pointer-events: none;
        transform: translateX(18px);
        transition: opacity 0.18s ease, transform 0.2s ease;
      }

      .gkr-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 11px 10px 9px 14px;
        border-bottom: 1px solid var(--gkr-border);
        gap: 6px;
      }

      .gkr-title-wrap {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
      }

      .gkr-title {
        font-size: 13.5px;
        font-weight: 600;
        letter-spacing: -0.01em;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .gkr-header-actions {
        display: flex;
        align-items: center;
        gap: 2px;
      }

      .gkr-icon-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 28px;
        height: 28px;
        border: none;
        border-radius: 8px;
        background: transparent;
        color: var(--gkr-muted);
        cursor: pointer;
        transition: background 0.15s ease, color 0.15s ease;
      }

      .gkr-icon-btn:hover {
        background: var(--gkr-surface-hover);
        color: var(--gkr-text);
      }

      .gkr-icon-btn.gkr-danger:hover {
        color: var(--gkr-danger);
      }

      .gkr-tabs {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 6px;
        padding: 8px 10px 0 10px;
      }

      .gkr-tab {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        padding: 7px 8px;
        border: 1px solid transparent;
        border-radius: 10px;
        background: transparent;
        color: var(--gkr-muted);
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
        transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
      }

      .gkr-tab:hover {
        background: var(--gkr-surface);
        color: var(--gkr-text);
      }

      .gkr-tab.gkr-active {
        background: var(--gkr-accent-bg);
        color: var(--gkr-accent);
        border-color: rgba(138, 180, 248, 0.25);
        font-weight: 600;
      }

      .gkr-badge {
        font-size: 10.5px;
        font-weight: 600;
        padding: 1px 6px;
        border-radius: 999px;
        background: var(--gkr-surface);
        color: var(--gkr-muted);
      }

      .gkr-tab.gkr-active .gkr-badge {
        background: var(--gkr-accent);
        color: #111318;
      }

      .gkr-controls {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 8px 10px 6px 10px;
      }

      .gkr-search-input {
        flex: 1;
        min-width: 0;
        padding: 7px 10px;
        border-radius: 10px;
        border: 1px solid var(--gkr-border);
        background: var(--gkr-surface);
        color: var(--gkr-text);
        font-size: 12.2px;
        outline: none;
        transition: border-color 0.15s ease;
      }

      .gkr-search-input::placeholder {
        color: var(--gkr-muted);
      }

      .gkr-search-input:focus {
        border-color: var(--gkr-accent);
      }

      .gkr-star-filter-btn {
        flex-shrink: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        height: 32px;
        padding: 0 9px;
        border-radius: 10px;
        border: 1px solid var(--gkr-border);
        background: var(--gkr-surface);
        color: var(--gkr-muted);
        font-size: 11.5px;
        font-weight: 600;
        cursor: pointer;
        transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
      }

      .gkr-star-filter-btn:hover {
        background: var(--gkr-surface-hover);
        color: var(--gkr-text);
      }

      .gkr-star-filter-btn.gkr-active {
        background: var(--gkr-star-bg);
        color: var(--gkr-star);
        border-color: rgba(251, 188, 4, 0.45);
      }

      .gkr-status {
        display: none;
        margin: 0 10px 6px 10px;
        padding: 5px 9px;
        border-radius: 8px;
        background: var(--gkr-accent-bg);
        color: var(--gkr-accent);
        font-size: 11px;
        font-weight: 500;
        text-align: center;
      }

      .gkr-status.gkr-visible {
        display: block;
      }

      .gkr-list {
        flex: 1;
        overflow-y: auto;
        padding: 2px 6px 8px 6px;
        display: flex;
        flex-direction: column;
        gap: 2px;
      }

      .gkr-list::-webkit-scrollbar {
        width: 6px;
      }

      .gkr-list::-webkit-scrollbar-thumb {
        background: var(--gkr-scrollbar);
        border-radius: 999px;
      }

      .gkr-row {
        display: flex;
        align-items: center;
        gap: 2px;
        min-height: 26px;
        border: 1px solid transparent;
        border-radius: 7px;
        padding: 0 2px;
        transition: background 0.14s ease, border-color 0.14s ease;
      }

      .gkr-row:hover {
        background: var(--gkr-surface-hover);
      }

      .gkr-row.gkr-row-active {
        background: var(--gkr-accent-bg);
        border-color: rgba(138, 180, 248, 0.35);
      }

      .gkr-row.gkr-row-cached {
        border-left: 2px dashed var(--gkr-muted);
      }

      .gkr-item {
        flex: 1;
        min-width: 0;
        display: flex;
        align-items: center;
        gap: 6px;
        text-align: left;
        border: none;
        padding: 4px 4px 4px 5px;
        background: transparent;
        color: var(--gkr-text);
        cursor: pointer;
        text-decoration: none;
      }

      .gkr-index {
        flex-shrink: 0;
        min-width: 20px;
        height: 18px;
        line-height: 18px;
        text-align: center;
        border-radius: 5px;
        font-size: 10px;
        font-weight: 600;
        background: var(--gkr-surface);
        color: var(--gkr-muted);
      }

      .gkr-row.gkr-row-active .gkr-index {
        background: var(--gkr-accent);
        color: #111318;
      }

      .gkr-item-body {
        flex: 1;
        min-width: 0;
      }

      .gkr-item-text {
        font-size: 11.6px;
        line-height: 1.25;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .gkr-row.gkr-row-cached .gkr-item-text {
        opacity: 0.72;
      }

      .gkr-star-btn {
        flex-shrink: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 22px;
        height: 22px;
        margin-top: 0;
        border: none;
        border-radius: 6px;
        background: transparent;
        color: var(--gkr-muted);
        opacity: 0.5;
        cursor: pointer;
        transition: opacity 0.14s ease, color 0.14s ease, background 0.14s ease;
      }

      .gkr-row:hover .gkr-star-btn,
      .gkr-star-btn.gkr-starred {
        opacity: 1;
      }

      .gkr-star-btn:hover {
        background: var(--gkr-surface);
      }

      .gkr-star-btn.gkr-starred {
        color: var(--gkr-star);
      }

      .gkr-empty {
        padding: 20px 14px;
        text-align: center;
        font-size: 12px;
        line-height: 1.5;
        color: var(--gkr-muted);
      }

      .gkr-footer {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 8px 10px;
        border-top: 1px solid var(--gkr-border);
      }

      .gkr-footer-row {
        display: flex;
        align-items: center;
        gap: 6px;
      }

      .gkr-foot-btn {
        flex: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        padding: 6px 8px;
        border: 1px solid var(--gkr-border);
        border-radius: 9px;
        background: var(--gkr-surface);
        color: var(--gkr-text);
        font-size: 11.5px;
        font-weight: 500;
        cursor: pointer;
        transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
      }

      .gkr-foot-btn:hover {
        background: var(--gkr-surface-hover);
      }

      .gkr-foot-btn.gkr-primary {
        background: var(--gkr-accent-bg);
        color: var(--gkr-accent);
        border-color: rgba(138, 180, 248, 0.35);
        font-weight: 600;
      }

      .gkr-foot-btn.gkr-loading {
        color: var(--gkr-danger);
        border-color: rgba(242, 139, 130, 0.4);
      }

      #${TOGGLE_ID} {
        position: fixed;
        right: 14px;
        top: 50%;
        transform: translateY(-50%);
        z-index: 99989;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 10px 12px;
        border-radius: 12px;
        border: 1px solid var(--gkr-border);
        background: var(--gkr-bg);
        color: var(--gkr-text);
        box-shadow: var(--gkr-shadow);
        cursor: pointer;
        font-size: 12px;
        font-weight: 600;
        backdrop-filter: blur(12px);
        transition: background 0.15s ease, transform 0.15s ease;
      }

      #${TOGGLE_ID}:hover {
        background: var(--gkr-surface-hover);
        transform: translateY(-50%) scale(1.03);
      }

      #${TOGGLE_ID}.gkr-hidden {
        display: none;
      }

      .gkr-turn-hidden {
        display: none !important;
      }

      .gkr-foot-btn.gkr-focus-on {
        background: var(--gkr-star-bg);
        color: var(--gkr-star);
        border-color: rgba(251, 188, 4, 0.45);
        font-weight: 600;
      }

      .gkr-flash {
        animation: gkrFlashPulse 1.5s ease;
        border-radius: 12px;
      }

      @keyframes gkrFlashPulse {
        0% { box-shadow: 0 0 0 0 rgba(138, 180, 248, 0.78); }
        40% { box-shadow: 0 0 0 6px rgba(138, 180, 248, 0.28); }
        100% { box-shadow: 0 0 0 0 rgba(138, 180, 248, 0); }
      }

      @media (max-width: 900px) {
        #${PANEL_ID} {
          width: 268px;
          top: 60px;
          right: 8px;
          bottom: 12px;
        }
      }
    `;
    document.head.appendChild(style);
  }

  /* -------------------- DOM Okuma ve Önbellek Birleştirme -------------------- */

  function readDomMessages() {
    const selectors = [
      'user-query',
      'user-query-content',
      '[data-test-id="user-query"]',
      '.user-query-container',
      'div.query-content',
    ];

    let candidates = [];
    for (const sel of selectors) {
      const found = Array.from(document.querySelectorAll(sel));
      if (found.length > 0) {
        candidates = found;
        break;
      }
    }

    const unique = candidates.filter(
      (node) => !candidates.some((other) => other !== node && other.contains(node))
    );

    const results = [];
    const seenHashCount = new Map();

    unique.forEach((node) => {
      const textNode =
        node.querySelector('.query-text, .query-text-line, [data-test-id="query-text"], p') || node;
      const fullText = normalizeText(textNode.innerText || textNode.textContent || '');
      if (!fullText) return;

      const baseHash = hashText(fullText);
      const count = (seenHashCount.get(baseHash) || 0) + 1;
      seenHashCount.set(baseHash, count);

      results.push({
        baseHash,
        id: count === 1 ? baseHash : `${baseHash}_${count}`,
        text: fullText.slice(0, 600),
        preview: truncate(fullText, 150),
        el: node,
      });
    });

    return results;
  }

  function loadCachedMessages(chatKey) {
    const cached = loadJson(getMsgCacheKey(chatKey), []);
    if (!Array.isArray(cached)) return [];
    return cached
      .filter((item) => item && item.id && item.text)
      .map((item) => ({
        id: item.id,
        baseHash: item.baseHash || item.id,
        text: item.text,
        preview: item.preview || truncate(item.text, 150),
        el: null,
      }));
  }

  function saveCachedMessages(chatKey, list) {
    const serializable = list.map((item) => ({
      id: item.id,
      baseHash: item.baseHash || item.id,
      text: item.text,
      preview: item.preview || truncate(item.text, 150),
    }));
    saveJson(getMsgCacheKey(chatKey), serializable);
  }

  /**
   * Mevcut önbellek ile DOM'da görünen mesajları sırayı bozmadan birleştirir.
   * Eski mesajlar yukarıda yüklendikçe başa eklenir, yeniler sona eklenir;
   * sayfayı yenileyince DOM'dan düşen eskiler kaybolmaz.
   */
  function mergeMessages(cached, domItems) {
    if (domItems.length === 0) {
      return cached.map((c) => ({ ...c, el: null }));
    }
    if (cached.length === 0) {
      return domItems.map((d) => ({ ...d }));
    }

    // Canlı referansları temizle
    const merged = cached.map((c) => ({ ...c, el: null }));

    // Eşleşen ilk ve son indeksleri bul (önce birebir ID, yoksa metin eşleşmesi)
    const domToCache = new Map();
    const usedCacheIdx = new Set();

    domItems.forEach((d, dIdx) => {
      let cIdx = merged.findIndex((c, idx) => !usedCacheIdx.has(idx) && c.id === d.id);
      if (cIdx === -1) {
        cIdx = merged.findIndex((c, idx) => !usedCacheIdx.has(idx) && c.text === d.text);
      }
      if (cIdx !== -1) {
        domToCache.set(dIdx, cIdx);
        usedCacheIdx.add(cIdx);
        merged[cIdx].el = d.el;
        merged[cIdx].preview = d.preview;
      }
    });

    // Hiç ortak nokta yoksa (ör. tamamen üst kısım / yeni sayfa yüklemesi)
    if (domToCache.size === 0) {
      return [...domItems.map((d) => ({ ...d })), ...merged];
    }

    const matchedDomIndices = Array.from(domToCache.keys()).sort((a, b) => a - b);
    const firstDomIdx = matchedDomIndices[0];
    const lastDomIdx = matchedDomIndices[matchedDomIndices.length - 1];
    const firstCacheIdx = domToCache.get(firstDomIdx);

    // İlk eşleşmeden ÖNCE gelen DOM mesajları -> daha eski mesajlar, başa ekle
    const prepend = [];
    for (let i = 0; i < firstDomIdx; i++) {
      prepend.push({ ...domItems[i] });
    }

    // Son eşleşmeden SONRA gelen DOM mesajları -> yeni mesajlar, sona ekle
    const append = [];
    for (let i = lastDomIdx + 1; i < domItems.length; i++) {
      append.push({ ...domItems[i] });
    }

    // Ortadaki boşlukta kalan yeni DOM mesajları varsa ekle
    const middleInsertions = [];
    for (let i = firstDomIdx + 1; i < lastDomIdx; i++) {
      if (!domToCache.has(i)) {
        const prevMatchedDom = matchedDomIndices.filter((k) => k < i).pop();
        const insertAfterCache = domToCache.get(prevMatchedDom);
        middleInsertions.push({ afterIdx: insertAfterCache, item: { ...domItems[i] } });
      }
    }

    // Ortadakileri sondan başa ekle ki indeksler kaymasın
    middleInsertions
      .sort((a, b) => b.afterIdx - a.afterIdx)
      .forEach(({ afterIdx, item }) => {
        merged.splice(afterIdx + 1, 0, item);
      });

    // Başta eşleşen öğenin önüne daha eski mesajları yerleştir
    if (prepend.length > 0) {
      merged.splice(firstCacheIdx, 0, ...prepend);
    }

    if (append.length > 0) {
      merged.push(...append);
    }

    return merged;
  }

  function readAndMergeSidebarChats() {
    const cachedList = loadJson(KEY_CHAT_CACHE, []);
    const byHref = new Map();

    if (Array.isArray(cachedList)) {
      cachedList.forEach((c) => {
        if (c && c.href && c.text) {
          byHref.set(c.href, { href: c.href, text: c.text, active: false });
        }
      });
    }

    const links = Array.from(
      document.querySelectorAll('a[href*="/app/"], [data-test-id="conversation"] a, nav a')
    );

    const domOrder = [];
    const seenDom = new Set();

    for (const link of links) {
      const rawHref = link.getAttribute('href') || '';
      if (!rawHref.includes('/app/')) continue;

      const absHref = new URL(rawHref, location.origin).href.split('?')[0].split('#')[0];
      if (seenDom.has(absHref)) continue;

      const label = truncate(
        link.getAttribute('aria-label') || link.innerText || link.textContent || '',
        120
      );
      if (!label || label.length < 2) continue;

      seenDom.add(absHref);
      const entry = {
        href: absHref,
        text: label,
        active: location.href.split('?')[0].split('#')[0] === absHref,
      };
      domOrder.push(entry);
      byHref.set(absHref, entry);
    }

    // Güncel DOM sırasını önde tut, DOM'da olmayan önbellektekileri koru
    const merged = [...domOrder];
    for (const [href, item] of byHref.entries()) {
      if (!seenDom.has(href)) {
        merged.push({
          ...item,
          active: location.href.split('?')[0].split('#')[0] === href,
        });
      }
    }

    saveJson(KEY_CHAT_CACHE, merged.map(({ href, text }) => ({ href, text })));
    return merged;
  }

  /* -------------------- Kaydırma ve Otomatik Geçmiş Yükleme -------------------- */

  function findScrollContainer(sampleEl) {
    let cur = sampleEl ? sampleEl.parentElement : null;
    while (cur && cur !== document.body) {
      const style = getComputedStyle(cur);
      if (
        (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
        cur.scrollHeight > cur.clientHeight + 20
      ) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return (
      document.querySelector('infinite-scroller, .chat-history, [data-test-id="chat-history-container"]') ||
      document.scrollingElement ||
      document.documentElement
    );
  }

  function flashElement(target) {
    if (!target) return;
    target.classList.remove('gkr-flash');
    void target.offsetWidth;
    target.classList.add('gkr-flash');
    window.setTimeout(() => target.classList.remove('gkr-flash'), 1600);
  }

  function setStatus(text) {
    state.statusText = text || '';
    const elStatus = document.querySelector(`#${PANEL_ID} .gkr-status`);
    if (!elStatus) return;
    elStatus.textContent = state.statusText;
    elStatus.classList.toggle('gkr-visible', Boolean(state.statusText));
  }

  async function scrollToFindCachedMessage(msgId) {
    const sample = state.messages.find((m) => m.el)?.el;
    const scroller = findScrollContainer(sample);
    if (!scroller) return;

    state.loadingHistory = true;
    state.stopLoadingRequested = false;
    updateFooterButtons();
    setStatus('Önbellekteki mesaj aranıyor…');

    let stable = 0;
    let lastCount = state.messages.filter((m) => m.el).length;

    for (let i = 0; i < 35; i++) {
      if (state.stopLoadingRequested) break;

      scroller.scrollTop = 0;
      scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
      await sleep(750);
      refreshData();

      const target = state.messages.find((m) => m.id === msgId);
      if (target && target.el) {
        state.loadingHistory = false;
        updateFooterButtons();
        setStatus('');
        target.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        flashElement(target.el);
        state.activeMessageId = msgId;
        renderList();
        return;
      }

      const curCount = state.messages.filter((m) => m.el).length;
      if (curCount === lastCount) stable++;
      else {
        stable = 0;
        lastCount = curCount;
      }
      if (stable >= 4) break;
    }

    state.loadingHistory = false;
    updateFooterButtons();
    setStatus('Mesaj henüz DOM’a yüklenemedi. "Eskileri Yükle" ile tekrar deneyin.');
    window.setTimeout(() => {
      if (!state.loadingHistory) setStatus('');
    }, 3500);
  }

  async function toggleAutoLoadHistory() {
    if (state.loadingHistory) {
      state.stopLoadingRequested = true;
      setStatus('Durduruluyor…');
      return;
    }

    const sample = state.messages.find((m) => m.el)?.el;
    const scroller = findScrollContainer(sample);
    if (!scroller) {
      setStatus('Kaydırılabilir sohbet alanı bulunamadı.');
      return;
    }

    state.loadingHistory = true;
    state.stopLoadingRequested = false;
    updateFooterButtons();

    if (state.focusMode) {
      clearFocusHiding();
    }
    let prevHeight = scroller.scrollHeight;
    let prevCount = state.messages.length;
    let stableRounds = 0;

    for (let round = 1; round <= MAX_AUTO_SCROLL_ROUNDS; round++) {
      if (state.stopLoadingRequested) break;

      setStatus(`Eski mesajlar yükleniyor… (${state.messages.length} mesaj)`);
      scroller.scrollTop = 0;
      scroller.dispatchEvent(new Event('scroll', { bubbles: true }));

      await sleep(850);
      refreshData();

      const newHeight = scroller.scrollHeight;
      const newCount = state.messages.length;

      if (newHeight <= prevHeight + 5 && newCount === prevCount) {
        stableRounds++;
        if (stableRounds >= STABLE_ROUNDS_LIMIT) break;
      } else {
        stableRounds = 0;
        prevHeight = newHeight;
        prevCount = newCount;
      }
    }

    const cancelled = state.stopLoadingRequested;
    state.loadingHistory = false;
    state.stopLoadingRequested = false;
    updateFooterButtons();
    refreshData();

    setStatus(
      cancelled
        ? `Durduruldu (${state.messages.length} mesaj kaydedildi).`
        : `Tamamlandı: toplam ${state.messages.length} mesaj önbellekte.`
    );
    window.setTimeout(() => {
      if (!state.loadingHistory) setStatus('');
    }, 3500);
  }

  const TURN_CONTAINER_SELECTOR =
    'conversation-container, .conversation-container, [data-test-id="conversation-turn"], .gemini-conversation-container';

  function getTurnElementsForQuery(queryEl) {
    if (!queryEl || !document.body.contains(queryEl)) return [];

    // 1) Tek bir konuşma turunu saran kapsayıcıyı bul (içinde birden fazla user-query olmadığından emin ol)
    const container = queryEl.closest(TURN_CONTAINER_SELECTOR);
    if (
      container &&
      container !== document.body &&
      container.querySelectorAll('user-query').length <= 1
    ) {
      return [container];
    }

    // 2) Kapsayıcı bulunamazsa user-query ile aynı seviyedeki yanıt kardeşlerini grupla
    const nodes = [queryEl];
    let sib = queryEl.nextElementSibling;
    while (sib) {
      const tag = sib.tagName ? sib.tagName.toLowerCase() : '';
      if (
        tag === 'user-query' ||
        tag === 'user-query-content' ||
        sib.matches?.('[data-test-id="user-query"], .user-query-container')
      ) {
        break;
      }
      if (
        tag === 'model-response' ||
        tag === 'generative-ui-response' ||
        tag === 'dual-model-response' ||
        sib.matches?.('[data-test-id="model-response"], .response-container, message-content')
      ) {
        nodes.push(sib);
      }
      sib = sib.nextElementSibling;
    }

    // 3) Eğer kardeş olarak bulunamadıysa bir üst parent'ı kontrol et (tek turluk sarmalayıcıysa)
    if (nodes.length === 1 && queryEl.parentElement && queryEl.parentElement !== document.body) {
      const parent = queryEl.parentElement;
      if (parent.querySelectorAll('user-query').length === 1 && parent.querySelector('model-response, generative-ui-response, dual-model-response')) {
        return [parent];
      }
    }

    return nodes;
  }

  function hideTurnNode(node) {
    if (!node || !node.classList) return;
    if (!node.hasAttribute('data-gkr-hidden')) {
      node.setAttribute('data-gkr-prev-display', node.style.display || '');
      node.setAttribute('data-gkr-hidden', '1');
    }
    node.classList.add('gkr-turn-hidden');
    node.style.setProperty('display', 'none', 'important');
  }

  function clearFocusHiding() {
    document.querySelectorAll('[data-gkr-hidden="1"], .gkr-turn-hidden').forEach((node) => {
      node.classList.remove('gkr-turn-hidden');
      const prev = node.getAttribute('data-gkr-prev-display');
      if (prev !== null) {
        if (prev) node.style.display = prev;
        else node.style.removeProperty('display');
        node.removeAttribute('data-gkr-prev-display');
      } else {
        node.style.removeProperty('display');
      }
      node.removeAttribute('data-gkr-hidden');
    });
  }

  function getDirectTurnList() {
    const raw = Array.from(document.querySelectorAll(TURN_CONTAINER_SELECTOR));
    // İç içe eşleşenleri (conversation-container > .conversation-container) tekilleştir
    return raw.filter((node) => !raw.some((other) => other !== node && other.contains(node)));
  }

  function applyFocusMode() {
    clearFocusHiding();
    if (!state.focusMode) return { hidden: 0, visible: 0, total: 0 };

    const targetId = state.selectedMessageId || state.activeMessageId;
    const liveMsgs = state.messages.filter((m) => m.el && document.body.contains(m.el));

    // Öncelik 1: Doğrudan Gemini tur kapsayıcıları (en güvenilir yöntem)
    const directTurns = getDirectTurnList();
    if (directTurns.length > 0) {
      const keepTurns = new Set();
      const lastStart = Math.max(0, directTurns.length - 3);
      for (let i = lastStart; i < directTurns.length; i++) {
        keepTurns.add(directTurns[i]);
      }

      if (targetId) {
        const selectedMsg = liveMsgs.find((m) => m.id === targetId);
        if (selectedMsg && selectedMsg.el) {
          const selContainer = selectedMsg.el.closest(TURN_CONTAINER_SELECTOR);
          if (selContainer) {
            const topContainer = directTurns.find((t) => t === selContainer || t.contains(selContainer));
            if (topContainer) keepTurns.add(topContainer);
          }
        }
      }

      let hiddenCount = 0;
      directTurns.forEach((turn) => {
        if (!keepTurns.has(turn)) {
          hideTurnNode(turn);
          hiddenCount++;
        }
      });

      return { hidden: hiddenCount, visible: keepTurns.size, total: directTurns.length };
    }

    // Öncelik 2: user-query bazlı yedek yöntem
    if (liveMsgs.length === 0) return { hidden: 0, visible: 0, total: 0 };

    const keepIds = new Set();
    const lastStart = Math.max(0, liveMsgs.length - 3);
    for (let i = lastStart; i < liveMsgs.length; i++) {
      keepIds.add(liveMsgs[i].id);
    }
    if (targetId) keepIds.add(targetId);

    const visibleNodes = new Set();
    liveMsgs.forEach((m) => {
      if (keepIds.has(m.id)) {
        getTurnElementsForQuery(m.el).forEach((n) => visibleNodes.add(n));
      }
    });

    let hiddenCount = 0;
    liveMsgs.forEach((m) => {
      if (!keepIds.has(m.id)) {
        const turnNodes = getTurnElementsForQuery(m.el);
        let didHide = false;
        turnNodes.forEach((n) => {
          if (!visibleNodes.has(n)) {
            hideTurnNode(n);
            didHide = true;
          }
        });
        if (didHide) hiddenCount++;
      }
    });

    return { hidden: hiddenCount, visible: keepIds.size, total: liveMsgs.length };
  }

  function toggleFocusMode() {
    state.focusMode = !state.focusMode;
    localStorage.setItem(KEY_FOCUS_MODE, String(state.focusMode));
    const stats = applyFocusMode();
    updateFooterButtons();

    if (state.focusMode) {
      if (stats.total === 0) {
        setStatus('Odak açık ama ekranda gizlenecek konuşma bloğu bulunamadı.');
      } else if (stats.hidden === 0) {
        setStatus(`Odak açık: ekranda ${stats.total} konuşma var (son 3 zaten açık).`);
      } else {
        setStatus(`Odak açık: ${stats.hidden} eski konuşma gizlendi, ${stats.visible} görünüyor.`);
      }
    } else {
      setStatus('Odak modu kapalı: tüm konuşmalar görünüyor.');
    }

    window.setTimeout(() => {
      if (!state.loadingHistory) setStatus('');
    }, 3800);
  }

  function scrollToMessage(item) {
    if (!item) return;
    state.selectedMessageId = item.id;
    state.activeMessageId = item.id;
    applyFocusMode();
    if (item.el && document.body.contains(item.el)) {
      item.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      flashElement(item.el);
      renderList();
    } else {
      scrollToFindCachedMessage(item.id);
    }
  }

  function scrollEdge(toBottom) {
    const sample = state.messages.find((m) => m.el)?.el;
    const scroller = findScrollContainer(sample);
    if (!scroller) return;
    scroller.scrollTo({
      top: toBottom ? scroller.scrollHeight : 0,
      behavior: 'smooth',
    });
  }

  function updateActiveOnScroll() {
    if (state.tab !== 'messages' || state.messages.length === 0) return;
    const mid = window.innerHeight * 0.35;
    let bestId = null;
    let bestDist = Infinity;

    for (const m of state.messages) {
      if (!m.el || !document.body.contains(m.el)) continue;
      const rect = m.el.getBoundingClientRect();
      const dist = Math.abs(rect.top - mid);
      if (dist < bestDist) {
        bestDist = dist;
        bestId = m.id;
      }
    }

    if (bestId && bestId !== state.activeMessageId) {
      state.activeMessageId = bestId;
      const list = document.querySelector(`#${PANEL_ID} .gkr-list`);
      if (!list) return;
      list.querySelectorAll('.gkr-row').forEach((row) => {
        row.classList.toggle('gkr-row-active', row.getAttribute('data-id') === bestId);
      });
    }
  }

  function bindScrollListener() {
    const sample = state.messages.find((m) => m.el)?.el;
    const scroller = findScrollContainer(sample);
    if (scroller === state.scrollContainer) return;

    if (state.scrollContainer && state.scrollBound) {
      state.scrollContainer.removeEventListener('scroll', state.scrollBound);
    }

    state.scrollContainer = scroller;
    state.scrollBound = () => window.requestAnimationFrame(updateActiveOnScroll);
    if (state.scrollContainer) {
      state.scrollContainer.addEventListener('scroll', state.scrollBound, { passive: true });
    }
    window.addEventListener('scroll', state.scrollBound, { passive: true });
  }

  /* -------------------- Yıldızlama -------------------- */

  function isMessageStarred(msgId) {
    return Boolean(state.starredMsgs[state.chatKey]?.[msgId]);
  }

  function toggleMessageStar(msgId) {
    if (!state.starredMsgs[state.chatKey]) state.starredMsgs[state.chatKey] = {};
    if (state.starredMsgs[state.chatKey][msgId]) {
      delete state.starredMsgs[state.chatKey][msgId];
    } else {
      state.starredMsgs[state.chatKey][msgId] = true;
    }
    saveJson(KEY_STARS_MSG, state.starredMsgs);
    renderUI();
  }

  function isChatStarred(href) {
    return Boolean(state.starredChats[href]);
  }

  function toggleChatStar(href) {
    if (state.starredChats[href]) delete state.starredChats[href];
    else state.starredChats[href] = true;
    saveJson(KEY_STARS_CHAT, state.starredChats);
    renderUI();
  }

  function countStarredForCurrentTab() {
    if (state.tab === 'messages') {
      const map = state.starredMsgs[state.chatKey] || {};
      return state.messages.filter((m) => map[m.id]).length;
    }
    return state.chats.filter((c) => state.starredChats[c.href]).length;
  }

  /* -------------------- Yenileme ve Önbellek Temizleme -------------------- */

  function cancelAutoHide() {
    if (state.autoHideTimer) {
      clearTimeout(state.autoHideTimer);
      state.autoHideTimer = null;
    }
    const panel = document.getElementById(PANEL_ID);
    if (panel) panel.classList.remove('gkr-fading');
  }

  function scheduleAutoHide() {
    cancelAutoHide();
    if (!state.open || state.loadingHistory) return;

    const panel = document.getElementById(PANEL_ID);
    if (!panel) return;

    // Arama kutusu odaktayken paneli gizleme
    const searchEl = panel.querySelector('.gkr-search-input');
    if (searchEl && document.activeElement === searchEl) return;

    // Saydamlaşma animasyonunu başlat
    void panel.offsetWidth;
    panel.classList.add('gkr-fading');

    // 5 saniye sonra Rehber butonuna dön
    state.autoHideTimer = setTimeout(() => {
      state.autoHideTimer = null;
      if (!state.isPointerInside && !state.loadingHistory) {
        setOpen(false);
      } else {
        panel.classList.remove('gkr-fading');
      }
    }, 5000);
  }

  function setOpen(nextOpen) {
    cancelAutoHide();
    state.open = nextOpen;
    localStorage.setItem(KEY_OPEN, String(nextOpen));
    const panel = document.getElementById(PANEL_ID);
    const fab = document.getElementById(TOGGLE_ID);
    if (panel) panel.classList.toggle('gkr-hidden', !nextOpen);
    if (fab) fab.classList.toggle('gkr-hidden', nextOpen);
    if (nextOpen) refreshData();
  }

  function setTab(nextTab) {
    state.tab = nextTab;
    localStorage.setItem(KEY_TAB, nextTab);
    renderUI();
  }

  function toggleStarOnly() {
    state.starOnly = !state.starOnly;
    localStorage.setItem(KEY_STAR_ONLY, String(state.starOnly));
    renderUI();
  }

  function clearCurrentCache() {
    if (state.tab === 'messages') {
      localStorage.removeItem(getMsgCacheKey(state.chatKey));
      state.messages = readDomMessages();
      saveCachedMessages(state.chatKey, state.messages);
      setStatus('Bu sohbetin önbelleği sıfırlandı.');
    } else {
      localStorage.removeItem(KEY_CHAT_CACHE);
      state.chats = readAndMergeSidebarChats();
      setStatus('Sohbet listesi önbelleği sıfırlandı.');
    }
    renderUI();
    window.setTimeout(() => {
      if (!state.loadingHistory) setStatus('');
    }, 2500);
  }

  function refreshData() {
    const newChatKey = getChatKey();
    if (newChatKey !== state.chatKey) {
      state.chatKey = newChatKey;
      state.activeMessageId = null;
      state.selectedMessageId = null;
      state.messages = loadCachedMessages(state.chatKey);
    } else if (state.messages.length === 0) {
      state.messages = loadCachedMessages(state.chatKey);
    }

    const domMsgs = readDomMessages();
    state.messages = mergeMessages(state.messages, domMsgs);
    if (state.messages.length > 0) {
      saveCachedMessages(state.chatKey, state.messages);
    }

    state.chats = readAndMergeSidebarChats();
    state.theme = detectTheme();
    applyFocusMode();
    bindScrollListener();

    const panel = document.getElementById(PANEL_ID);
    const fab = document.getElementById(TOGGLE_ID);
    if (panel) panel.setAttribute('data-theme', state.theme);
    if (fab) fab.setAttribute('data-theme', state.theme);

    renderUI();
  }

  function scheduleRefresh(delay = 400) {
    if (state.refreshTimer) clearTimeout(state.refreshTimer);
    state.refreshTimer = setTimeout(refreshData, delay);
  }

  /* -------------------- Arayüz Çizimi -------------------- */

  function updateFooterButtons() {
    const loadBtn = document.querySelector(`#${PANEL_ID} [data-action="autoload"]`);
    if (!loadBtn) return;
    loadBtn.replaceChildren();
    loadBtn.classList.toggle('gkr-loading', state.loadingHistory);
    loadBtn.classList.toggle('gkr-primary', !state.loadingHistory);

    if (state.loadingHistory) {
      loadBtn.appendChild(createSvgIcon(['M6 6h12v12H6z'], 13, 'currentColor'));
      loadBtn.appendChild(el('span', { text: 'Yüklemeyi Durdur' }));
    } else {
      loadBtn.appendChild(createSvgIcon(['M12 19V5', 'M5 12l7-7 7 7', 'M5 5h14'], 13));
      loadBtn.appendChild(el('span', { text: 'Eskileri Yükle' }));
    }

    const focusBtn = document.querySelector(`#${PANEL_ID} [data-action="focus-mode"]`);
    if (focusBtn) {
      focusBtn.replaceChildren();
      focusBtn.classList.toggle('gkr-focus-on', state.focusMode);
      if (state.focusMode) {
        focusBtn.appendChild(
          createSvgIcon(['M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'], 13)
        );
        focusBtn.appendChild(el('span', { text: 'Odak Açık (Son 3)' }));
      } else {
        focusBtn.appendChild(
          createSvgIcon(
            ['M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a21.77 21.77 0 0 1 5.06-5.94', 'M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a21.8 21.8 0 0 1-2.16 3.19', 'M1 1l22 22'],
            13
          )
        );
        focusBtn.appendChild(el('span', { text: 'Diğerlerini Gizle' }));
      }
    }
  }

  function renderList() {
    const list = document.querySelector(`#${PANEL_ID} .gkr-list`);
    if (!list) return;

    const query = trLower(state.search.trim());
    list.replaceChildren();

    if (state.tab === 'messages') {
      const filtered = state.messages
        .map((m, idx) => ({ ...m, idx, starred: isMessageStarred(m.id) }))
        .filter((m) => (!state.starOnly || m.starred) && (!query || trLower(m.text).includes(query)));

      if (filtered.length === 0) {
        list.appendChild(
          el('div', {
            class: 'gkr-empty',
            text: state.starOnly
              ? 'Bu sohbette henüz yıldızlanmış mesaj yok.'
              : query
                ? 'Aramanızla eşleşen mesaj bulunamadı.'
                : 'Mesaj bulunamadı. Çok eski mesajlar için alttaki "Eskileri Yükle" düğmesini kullanabilirsiniz.',
          })
        );
        return;
      }

      filtered.forEach((item) => {
        const isLive = Boolean(item.el && document.body.contains(item.el));
        const row = el(
          'div',
          {
            class:
              'gkr-row' +
              (item.id === state.activeMessageId ? ' gkr-row-active' : '') +
              (!isLive ? ' gkr-row-cached' : ''),
            'data-id': item.id,
          },
          [
            el(
              'button',
              {
                type: 'button',
                class: 'gkr-item',
                title: isLive ? item.text : `${item.text}\n(Önbellekten — tıklayınca yukarı kaydırıp bulur)`,
                onClick: () => scrollToMessage(item),
              },
              [
                el('span', { class: 'gkr-index', text: String(item.idx + 1) }),
                el('div', { class: 'gkr-item-body' }, [
                  el('div', { class: 'gkr-item-text', text: item.preview }),
                ]),
              ]
            ),
            el(
              'button',
              {
                type: 'button',
                class: 'gkr-star-btn' + (item.starred ? ' gkr-starred' : ''),
                title: item.starred ? 'Yıldızı kaldır' : 'Yıldızla',
                onClick: (e) => {
                  e.stopPropagation();
                  toggleMessageStar(item.id);
                },
              },
              [createSvgIcon([STAR_PATH], 14, item.starred ? 'currentColor' : 'none')]
            ),
          ]
        );
        list.appendChild(row);
      });
    } else {
      const filtered = state.chats
        .map((c, idx) => ({ ...c, idx, starred: isChatStarred(c.href) }))
        .filter((c) => (!state.starOnly || c.starred) && (!query || trLower(c.text).includes(query)));

      if (filtered.length === 0) {
        list.appendChild(
          el('div', {
            class: 'gkr-empty',
            text: state.starOnly
              ? 'Henüz yıldızlanmış sohbet yok.'
              : query
                ? 'Aramanızla eşleşen sohbet bulunamadı.'
                : 'Sol menüdeki sohbetler henüz görünmüyor. Sol kenar çubuğunu açıp Yenile düğmesine basın.',
          })
        );
        return;
      }

      filtered.forEach((chat) => {
        const row = el(
          'div',
          {
            class: 'gkr-row' + (chat.active ? ' gkr-row-active' : ''),
          },
          [
            el(
              'a',
              {
                href: chat.href,
                class: 'gkr-item',
                title: chat.text,
              },
              [
                el('span', { class: 'gkr-index', text: String(chat.idx + 1) }),
                el('div', { class: 'gkr-item-body' }, [
                  el('div', { class: 'gkr-item-text', text: chat.text }),
                ]),
              ]
            ),
            el(
              'button',
              {
                type: 'button',
                class: 'gkr-star-btn' + (chat.starred ? ' gkr-starred' : ''),
                title: chat.starred ? 'Yıldızı kaldır' : 'Sohbeti yıldızla',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  toggleChatStar(chat.href);
                },
              },
              [createSvgIcon([STAR_PATH], 14, chat.starred ? 'currentColor' : 'none')]
            ),
          ]
        );
        list.appendChild(row);
      });
    }
  }

  function renderUI() {
    const panel = document.getElementById(PANEL_ID);
    if (!panel) return;

    const msgTab = panel.querySelector('[data-tab="messages"]');
    const chatTab = panel.querySelector('[data-tab="chats"]');
    const msgBadge = panel.querySelector('[data-badge="messages"]');
    const chatBadge = panel.querySelector('[data-badge="chats"]');
    const starFilterBtn = panel.querySelector('[data-action="star-filter"]');
    const starCount = panel.querySelector('[data-star-count]');

    if (msgTab) msgTab.classList.toggle('gkr-active', state.tab === 'messages');
    if (chatTab) chatTab.classList.toggle('gkr-active', state.tab === 'chats');
    if (msgBadge) msgBadge.textContent = String(state.messages.length);
    if (chatBadge) chatBadge.textContent = String(state.chats.length);
    if (starFilterBtn) starFilterBtn.classList.toggle('gkr-active', state.starOnly);
    if (starCount) starCount.textContent = String(countStarredForCurrentTab());

    updateFooterButtons();
    renderList();
  }

  function buildPanel() {
    if (document.getElementById(PANEL_ID)) return;

    state.theme = detectTheme();
    state.messages = loadCachedMessages(state.chatKey);

    const searchInput = el('input', {
      type: 'search',
      class: 'gkr-search-input',
      placeholder: 'Ara…',
      value: state.search,
      onInput: (e) => {
        state.search = e.target.value || '';
        renderList();
      },
      onFocus: () => cancelAutoHide(),
      onBlur: () => {
        if (!state.isPointerInside) scheduleAutoHide();
      },
    });

    const panel = el(
      'aside',
      {
        id: PANEL_ID,
        class: state.open ? '' : 'gkr-hidden',
        'data-theme': state.theme,
        'aria-label': 'Gemini Konuşma Rehberi',
      },
      [
        el('div', { class: 'gkr-header' }, [
          el('div', { class: 'gkr-title-wrap' }, [
            createSvgIcon(['M4 6h16', 'M4 12h16', 'M4 18h10'], 16),
            el('span', { class: 'gkr-title', text: 'Konuşma Rehberi' }),
          ]),
          el('div', { class: 'gkr-header-actions' }, [
            el(
              'button',
              {
                type: 'button',
                class: 'gkr-icon-btn gkr-danger',
                title: 'Bu sekmenin önbelleğini sıfırla (yıldızlar korunur)',
                onClick: () => clearCurrentCache(),
              },
              [createSvgIcon(['M3 6h18', 'M8 6V4h8v2', 'M19 6l-1 14H6L5 6'], 14)]
            ),
            el(
              'button',
              {
                type: 'button',
                class: 'gkr-icon-btn',
                title: 'Yenile',
                onClick: () => refreshData(),
              },
              [createSvgIcon(['M21 12a9 9 0 1 1-2.64-6.36', 'M21 3v6h-6'], 15)]
            ),
            el(
              'button',
              {
                type: 'button',
                class: 'gkr-icon-btn',
                title: 'Gizle (Alt+G)',
                onClick: () => setOpen(false),
              },
              [createSvgIcon(['M9 18l6-6-6-6'], 16)]
            ),
          ]),
        ]),
        el('div', { class: 'gkr-tabs' }, [
          el(
            'button',
            {
              type: 'button',
              class: 'gkr-tab',
              'data-tab': 'messages',
              onClick: () => setTab('messages'),
            },
            [
              el('span', { text: 'Bu Sohbet' }),
              el('span', { class: 'gkr-badge', 'data-badge': 'messages', text: '0' }),
            ]
          ),
          el(
            'button',
            {
              type: 'button',
              class: 'gkr-tab',
              'data-tab': 'chats',
              onClick: () => setTab('chats'),
            },
            [
              el('span', { text: 'Sohbetler' }),
              el('span', { class: 'gkr-badge', 'data-badge': 'chats', text: '0' }),
            ]
          ),
        ]),
        el('div', { class: 'gkr-controls' }, [
          searchInput,
          el(
            'button',
            {
              type: 'button',
              class: 'gkr-star-filter-btn',
              'data-action': 'star-filter',
              title: 'Sadece yıldızlıları göster',
              onClick: () => toggleStarOnly(),
            },
            [
              createSvgIcon([STAR_PATH], 13, 'currentColor'),
              el('span', { 'data-star-count': 'true', text: '0' }),
            ]
          ),
        ]),
        el('div', { class: 'gkr-status' }),
        el('div', { class: 'gkr-list' }),
        el('div', { class: 'gkr-footer' }, [
          el(
            'button',
            {
              type: 'button',
              class: 'gkr-foot-btn',
              'data-action': 'focus-mode',
              title: 'Sadece seçili ve son 3 konuşmayı göster',
              onClick: () => toggleFocusMode(),
            },
            [
              el('span', { text: 'Diğerlerini Gizle' }),
            ]
          ),
          el(
            'button',
            {
              type: 'button',
              class: 'gkr-foot-btn gkr-primary',
              'data-action': 'autoload',
              title: 'Sayfayı yukarı kaydırarak tüm eski mesajları otomatik yükle',
              onClick: () => toggleAutoLoadHistory(),
            },
            [
              createSvgIcon(['M12 19V5', 'M5 12l7-7 7 7', 'M5 5h14'], 13),
              el('span', { text: 'Eskileri Yükle' }),
            ]
          ),
          el('div', { class: 'gkr-footer-row' }, [
            el(
              'button',
              {
                type: 'button',
                class: 'gkr-foot-btn',
                title: 'Konuşmanın başına git',
                onClick: () => scrollEdge(false),
              },
              [
                createSvgIcon(['M12 19V5', 'M5 12l7-7 7 7'], 13),
                el('span', { text: 'En Başa' }),
              ]
            ),
            el(
              'button',
              {
                type: 'button',
                class: 'gkr-foot-btn',
                title: 'Konuşmanın sonuna git',
                onClick: () => scrollEdge(true),
              },
              [
                createSvgIcon(['M12 5v14', 'M19 12l-7 7-7-7'], 13),
                el('span', { text: 'En Sona' }),
              ]
            ),
          ]),
        ]),
      ]
    );

    const fab = el(
      'button',
      {
        type: 'button',
        id: TOGGLE_ID,
        class: state.open ? 'gkr-hidden' : '',
        'data-theme': state.theme,
        title: 'Konuşma Rehberini Aç (Alt+G)',
        onClick: () => setOpen(true),
      },
      [
        createSvgIcon(['M15 18l-6-6 6-6'], 15),
        el('span', { text: ' ' }),
      ]
    );

    // Fare Rehber butonuna gelince aç, panelden ayrılınca saydamlaşıp 5 sn sonra kapan
    fab.addEventListener('mouseenter', () => {
      state.isPointerInside = true;
      cancelAutoHide();
      if (!state.open) setOpen(true);
    });

    panel.addEventListener('mouseenter', () => {
      state.isPointerInside = true;
      cancelAutoHide();
    });

    panel.addEventListener('mouseleave', () => {
      state.isPointerInside = false;
      scheduleAutoHide();
    });

    document.body.appendChild(panel);
    document.body.appendChild(fab);
  }

  function setupObservers() {
    if (state.observer) state.observer.disconnect();
    state.observer = new MutationObserver((mutations) => {
      const panel = document.getElementById(PANEL_ID);
      const isInternal = mutations.every(
        (m) => panel && (panel.contains(m.target) || m.target === panel)
      );
      if (!isInternal) scheduleRefresh(450);
    });
    state.observer.observe(document.body, { childList: true, subtree: true });

    setInterval(() => {
      if (location.href !== state.lastUrl) {
        state.lastUrl = location.href;
        state.stopLoadingRequested = true;
        state.chatKey = getChatKey();
        state.activeMessageId = null;
        state.messages = loadCachedMessages(state.chatKey);
        scheduleRefresh(550);
      }
    }, 700);

    window.addEventListener('keydown', (e) => {
      if (e.altKey && (e.key === 'g' || e.key === 'G')) {
        e.preventDefault();
        setOpen(!state.open);
      }
    });
  }

  function init() {
    injectStyles();
    buildPanel();
    setupObservers();
    refreshData();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();