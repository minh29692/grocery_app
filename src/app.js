import { STORES } from './stores.js';
import {
  loadState,
  saveState,
  addItemToState,
  toggleItemInState,
  updateItemNameInState,
  getRecentPurchaseLabel,
  getAutocompleteSuggestions,
  groupHistoryByPeriod,
  formatShortDate,
  normalizeName,
} from './storage.js';

const APP_VERSION = '2026-12-20 14:50';
const ALWAYS_OPEN_STORES = new Set(['Walmart']);

let state = loadState();
let activeTab = 'current'; // 'current' | 'history'
let historyQuery = '';
let historyStoreFilter = 'All';

// Track manually collapsed/expanded stores during the session
const manuallyCollapsed = new Set();
const temporarilyExpanded = new Set();

// Track active inline-add input for autocomplete bar
let activeInlineStore = null;
let activeInlineInput = null;

// DOM references
const viewCurrent = document.getElementById('view-current');
const viewHistory = document.getElementById('view-history');
const tabBar = document.getElementById('tab-bar');
const tabCurrent = document.getElementById('tab-current');
const tabHistory = document.getElementById('tab-history');
const historySearch = document.getElementById('history-search');
const historySearchClear = document.getElementById('history-search-clear');
const historyFilters = document.getElementById('history-filters');
const historyListEl = document.getElementById('history-list');
const appVersionEl = document.getElementById('app-version');
const autocompleteBar = document.getElementById('autocomplete-bar');
const autocompleteSuggestionsEl = document.getElementById('autocomplete-suggestions');
const autocompleteDoneBtn = document.getElementById('autocomplete-done');

function persist() {
  state = saveState(state);
}

function getItemsByStore(store) {
  return state.currentList.filter((item) => item.store === store);
}

function isStoreExpanded(store, itemCount) {
  if (ALWAYS_OPEN_STORES.has(store)) {
    return true;
  }
  if (itemCount === 0) {
    return temporarilyExpanded.has(store);
  }
  return !manuallyCollapsed.has(store);
}

function createChevronSVG() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'store-chevron');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');

  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M3.5 6L8 10.5L12.5 6');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.75');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');

  svg.appendChild(path);
  return svg;
}

function createCheckSVG() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'checkbox-check');
  svg.setAttribute('viewBox', '0 0 14 14');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');

  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M2.75 7.25L5.75 10.25L11.25 4');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '2');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');

  svg.appendChild(path);
  return svg;
}

function getEditableText(el) {
  return el ? el.textContent || '' : '';
}

function setEditableText(el, text) {
  if (el) el.textContent = text;
}

function placeCaretAtEnd(el) {
  el.focus();
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
}

function handlePlainTextPaste(e) {
  e.preventDefault();
  const text = (e.clipboardData || window.clipboardData)
    .getData('text/plain')
    .replace(/[\r\n]+/g, ' ');
  document.execCommand('insertText', false, text);
}

function focusInlineAdd(store) {
  const input = viewCurrent.querySelector(`.inline-add-input[data-store="${CSS.escape(store)}"]`);
  if (input) {
    placeCaretAtEnd(input);
  }
}

function commitInlineAdd(store, inputEl, { keepFocus = false } = {}) {
  if (!inputEl || inputEl.dataset.committed === 'true') return false;
  const raw = getEditableText(inputEl);
  const trimmed = normalizeName(raw);

  if (trimmed) {
    inputEl.dataset.committed = 'true';
    setEditableText(inputEl, '');
    const result = addItemToState(state, store, trimmed);
    state = result.state;
    persist();
    temporarilyExpanded.delete(store);
    manuallyCollapsed.delete(store);
    renderCurrentList();
    if (keepFocus) {
      focusInlineAdd(store);
    } else {
      hideAutocompleteBar(inputEl);
    }
    return true;
  }

  // Empty input: if store has no items, collapse back to muted gray (except always-open stores)
  if (!keepFocus) {
    inputEl.dataset.committed = 'true';
    if (!ALWAYS_OPEN_STORES.has(store) && getItemsByStore(store).length === 0) {
      temporarilyExpanded.delete(store);
      renderCurrentList();
    }
    hideAutocompleteBar(inputEl);
  }
  return false;
}

function updateAutocompleteBar() {
  if (!activeInlineInput || !activeInlineStore || activeTab !== 'current') {
    hideAutocompleteBar();
    return;
  }

  const query = getEditableText(activeInlineInput);
  const suggestions = getAutocompleteSuggestions(query, activeInlineStore, state.history, 5);

  autocompleteSuggestionsEl.innerHTML = '';
  if (suggestions.length === 0) {
    autocompleteBar.classList.add('hidden');
    return;
  }

  for (const suggestion of suggestions) {
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'suggestion-pill';
    pill.textContent = suggestion.name;
    // Prevent blur before click commits the suggestion
    pill.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (!activeInlineStore) return;
      const store = activeInlineStore;
      if (activeInlineInput) {
        activeInlineInput.dataset.committed = 'true';
        setEditableText(activeInlineInput, '');
      }
      const result = addItemToState(state, store, suggestion.name);
      state = result.state;
      persist();
      temporarilyExpanded.delete(store);
      manuallyCollapsed.delete(store);
      renderCurrentList();
      focusInlineAdd(store);
    });
    autocompleteSuggestionsEl.appendChild(pill);
  }

  autocompleteBar.classList.remove('hidden');
  positionAutocompleteBar();
}

function hideAutocompleteBar(expectedInput = null) {
  if (expectedInput && activeInlineInput && activeInlineInput !== expectedInput) {
    return;
  }
  activeInlineStore = null;
  activeInlineInput = null;
  autocompleteBar.classList.add('hidden');
  autocompleteSuggestionsEl.innerHTML = '';
}

let autocompleteRafId = null;

function isEditableElement(el) {
  return Boolean(
    el &&
      (el.isContentEditable ||
        el.tagName === 'INPUT' ||
        el.tagName === 'TEXTAREA')
  );
}

// --- Stable app height (iOS standalone PWA keyboard fix) -------------------
// On iOS standalone PWAs the layout viewport (window.innerHeight, 100dvh)
// shrinks when the keyboard opens — and sometimes stays shrunk after it closes.
// We pin the app shell to the largest full-screen height seen for the current
// orientation so the tab bar stays at the physical bottom of the screen, under
// the keyboard, instead of riding up on top of it.
const isTouchDevice = window.matchMedia('(pointer: coarse)').matches;
const appShell = document.getElementById('app');
const mainContent = document.getElementById('main-content');
let stableHeight = window.innerHeight;
let stableWidth = window.innerWidth;

function updateAppHeight() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (!isTouchDevice || w !== stableWidth) {
    // Desktop resize or orientation change: accept the new size as-is.
    stableWidth = w;
    stableHeight = h;
  } else if (h > stableHeight) {
    stableHeight = h;
  }
  // Never shrink on touch devices for the same width: a smaller height there
  // is the keyboard (or the iOS stuck-viewport bug), not a real resize.
  document.documentElement.style.setProperty('--app-height', `${stableHeight}px`);
}

function isKeyboardOpen() {
  const vv = window.visualViewport;
  return Boolean(vv && stableHeight - vv.height > 80);
}

// Force WebKit to re-measure the viewport if it stays shrunk after the keyboard
// closes (https://dev.to/cederhook/fixing-the-ios-standalone-pwa-keyboard-bug-that-shrinks-your-viewport-for-good-63d)
function healViewport() {
  if (!isTouchDevice || isEditableElement(document.activeElement)) return;
  if (stableHeight - window.innerHeight <= 4) return;
  const scrollTop = mainContent ? mainContent.scrollTop : 0;
  appShell.style.display = 'none';
  void appShell.offsetHeight; // synchronous reflow, no paint in between
  appShell.style.display = '';
  if (mainContent) mainContent.scrollTop = scrollTop;
}

function syncTabBarPosition() {
  if (!tabBar) return;
  const vv = window.visualViewport;
  const isEditing = isEditableElement(document.activeElement);

  if (isEditing && vv && isKeyboardOpen()) {
    // Tab bar normally sits under the keyboard already. If iOS pans the visual
    // viewport down to reveal a low input, push the bar down by the overlap so
    // it never peeks out above the keyboard.
    const overlap = Math.ceil(vv.offsetTop + vv.height - tabBar.offsetTop);
    tabBar.style.transform = overlap > 0 ? `translate3d(0, ${overlap}px, 0)` : '';
    return;
  }

  if (tabBar.style.transform) {
    tabBar.style.transform = '';
  }

  // Clear any leftover visual-viewport pan once editing ends.
  if (!isEditing && (window.scrollY > 0 || (vv && vv.offsetTop > 0))) {
    window.scrollTo(0, 0);
  }
}

function schedulePositionAutocompleteBar() {
  if (autocompleteRafId !== null) return;
  autocompleteRafId = requestAnimationFrame(() => {
    autocompleteRafId = null;
    updateAppHeight();
    syncTabBarPosition();
    positionAutocompleteBar();
  });
}

function positionAutocompleteBar() {
  syncTabBarPosition();
  if (autocompleteBar.classList.contains('hidden')) return;
  if (window.visualViewport && isKeyboardOpen()) {
    const vv = window.visualViewport;
    const barHeight = autocompleteBar.offsetHeight || 44;
    const y = Math.max(0, Math.round(vv.offsetTop + vv.height - barHeight));
    autocompleteBar.style.top = '0px';
    autocompleteBar.style.bottom = 'auto';
    autocompleteBar.style.transform = `translate3d(0, ${y}px, 0)`;
    return;
  }
  autocompleteBar.style.top = 'auto';
  autocompleteBar.style.bottom = 'calc(var(--tab-bar-height) + var(--safe-bottom))';
  autocompleteBar.style.transform = 'none';
}

function startInlineEditItem(item, rowEl) {
  if (item.completedAt) return;
  const contentEl = rowEl.querySelector('.item-content');
  if (!contentEl || contentEl.querySelector('.item-edit-input')) return;

  const editor = document.createElement('div');
  editor.className = 'item-edit-input';
  editor.contentEditable = 'true';
  editor.setAttribute('role', 'textbox');
  editor.setAttribute('aria-label', `Edit ${item.name}`);
  editor.setAttribute('autocorrect', 'on');
  editor.setAttribute('autocapitalize', 'sentences');
  editor.setAttribute('spellcheck', 'true');
  editor.setAttribute('enterkeyhint', 'done');
  editor.textContent = item.name;

  let committed = false;
  const finish = () => {
    if (committed) return;
    committed = true;
    state = updateItemNameInState(state, item.id, getEditableText(editor));
    persist();
    renderCurrentList();
  };

  editor.addEventListener('paste', handlePlainTextPaste);
  editor.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      finish();
    } else if (e.key === 'Escape') {
      committed = true;
      renderCurrentList();
    }
  });
  editor.addEventListener('blur', finish);

  contentEl.innerHTML = '';
  contentEl.appendChild(editor);
  placeCaretAtEnd(editor);
}

function renderCurrentList() {
  viewCurrent.innerHTML = '';

  for (const store of STORES) {
    const items = getItemsByStore(store);
    const isEmpty = items.length === 0;
    const expanded = isStoreExpanded(store, items.length);

    const section = document.createElement('section');
    section.className = 'store-section';
    section.dataset.store = store;
    if (isEmpty && !expanded) section.classList.add('is-empty');
    if (!expanded) section.classList.add('is-collapsed');

    const header = document.createElement('button');
    header.type = 'button';
    header.className = 'store-header';
    header.setAttribute('aria-expanded', String(expanded));

    const title = document.createElement('span');
    title.className = 'store-title';
    title.textContent = store;

    header.appendChild(title);
    header.appendChild(createChevronSVG());

    header.addEventListener('click', () => {
      if (ALWAYS_OPEN_STORES.has(store)) {
        focusInlineAdd(store);
        return;
      }

      if (isEmpty) {
        if (temporarilyExpanded.has(store)) {
          temporarilyExpanded.delete(store);
          renderCurrentList();
        } else {
          // One tap on greyed-out store expands & immediately focuses inline input
          temporarilyExpanded.add(store);
          renderCurrentList();
          focusInlineAdd(store);
        }
        return;
      }

      if (manuallyCollapsed.has(store)) {
        manuallyCollapsed.delete(store);
      } else {
        manuallyCollapsed.add(store);
      }
      renderCurrentList();
    });

    section.appendChild(header);

    const list = document.createElement('ul');
    list.className = 'store-items';

    for (const item of items) {
      const li = document.createElement('li');
      li.className = 'item-row';
      if (item.completedAt) li.classList.add('is-completed');

      const checkboxBtn = document.createElement('button');
      checkboxBtn.type = 'button';
      checkboxBtn.className = 'checkbox-btn';
      checkboxBtn.setAttribute('role', 'checkbox');
      checkboxBtn.setAttribute('aria-checked', String(Boolean(item.completedAt)));
      checkboxBtn.setAttribute('aria-label', item.completedAt ? `Uncheck ${item.name}` : `Mark ${item.name} purchased`);

      const circle = document.createElement('span');
      circle.className = 'checkbox-circle';
      circle.appendChild(createCheckSVG());
      checkboxBtn.appendChild(circle);

      checkboxBtn.addEventListener('click', () => {
        state = toggleItemInState(state, item.id);
        persist();
        renderCurrentList();
        if (activeTab === 'history') renderHistory();
      });

      const content = document.createElement('div');
      content.className = 'item-content';

      const label = document.createElement('span');
      label.className = 'item-label';
      label.textContent = item.name;
      content.appendChild(label);

      // Show "Xd ago" next to active items purchased within the last 30 days
      if (!item.completedAt) {
        const recency = getRecentPurchaseLabel(item.name, state.history, item.historyEntryId);
        if (recency) {
          const hint = document.createElement('span');
          hint.className = 'item-recency';
          hint.textContent = recency;
          content.appendChild(hint);
        }

        // Clicking anywhere on the row (outside checkbox) edits the item inline
        content.addEventListener('click', () => startInlineEditItem(item, li));
      }

      li.appendChild(checkboxBtn);
      li.appendChild(content);
      list.appendChild(li);
    }

    // Dotted empty circle inline add row (contenteditable avoids iOS Safari's ^ v ✓ form bar
    // while enabling native iOS QuickType autocomplete & autocorrect)
    const addLi = document.createElement('li');
    addLi.className = 'inline-add-row';

    const dotted = document.createElement('span');
    dotted.className = 'dotted-circle';
    dotted.setAttribute('aria-hidden', 'true');

    const input = document.createElement('div');
    input.className = 'inline-add-input';
    input.contentEditable = 'true';
    input.dataset.store = store;
    input.setAttribute('role', 'textbox');
    input.setAttribute('aria-label', `Add item to ${store}`);
    input.setAttribute('autocorrect', 'on');
    input.setAttribute('autocapitalize', 'sentences');
    input.setAttribute('spellcheck', 'true');
    input.setAttribute('enterkeyhint', 'done');

    addLi.addEventListener('click', (e) => {
      if (e.target !== input) placeCaretAtEnd(input);
    });

    input.addEventListener('paste', handlePlainTextPaste);

    input.addEventListener('focus', () => {
      activeInlineStore = store;
      activeInlineInput = input;
      updateAutocompleteBar();
    });

    input.addEventListener('input', () => {
      updateAutocompleteBar();
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitInlineAdd(store, input, { keepFocus: true });
      } else if (e.key === 'Escape') {
        setEditableText(input, '');
        input.blur();
      }
    });

    input.addEventListener('blur', () => {
      // Delay slightly so pointerdown on suggestion pill or Done button runs cleanly
      setTimeout(() => {
        if (!input.isConnected || input.dataset.committed === 'true') return;
        if (document.activeElement === input) return;
        commitInlineAdd(store, input, { keepFocus: false });
      }, 0);
    });

    addLi.appendChild(dotted);
    addLi.appendChild(input);
    list.appendChild(addLi);

    section.appendChild(list);
    viewCurrent.appendChild(section);
  }
}

function renderHistoryFilters() {
  historyFilters.innerHTML = '';
  const options = ['All', ...STORES];

  for (const option of options) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'filter-chip';
    if (historyStoreFilter === option) chip.classList.add('active');
    chip.setAttribute('role', 'tab');
    chip.setAttribute('aria-selected', String(historyStoreFilter === option));
    chip.textContent = option;

    chip.addEventListener('click', () => {
      historyStoreFilter = option;
      renderHistoryFilters();
      renderHistoryList();
    });

    historyFilters.appendChild(chip);
  }
}

function renderHistoryList() {
  historyListEl.innerHTML = '';
  const q = normalizeName(historyQuery).toLowerCase();

  const filtered = state.history.filter((entry) => {
    if (historyStoreFilter !== 'All' && entry.store !== historyStoreFilter) {
      return false;
    }
    if (q && !entry.name.toLowerCase().includes(q) && !entry.store.toLowerCase().includes(q)) {
      return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent =
      state.history.length === 0
        ? 'No purchase history yet.'
        : 'No matching past purchases.';
    historyListEl.appendChild(empty);
    return;
  }

  const groups = groupHistoryByPeriod(filtered);
  for (const group of groups) {
    const groupEl = document.createElement('div');
    groupEl.className = 'history-group';

    const title = document.createElement('h2');
    title.className = 'history-group-title';
    title.textContent = group.label;
    groupEl.appendChild(title);

    const ul = document.createElement('ul');
    ul.className = 'history-items';

    for (const entry of group.items) {
      const li = document.createElement('li');
      li.className = 'history-row';

      const info = document.createElement('div');
      info.className = 'history-item-info';

      const name = document.createElement('div');
      name.className = 'history-item-name';
      name.textContent = entry.name;

      const meta = document.createElement('div');
      meta.className = 'history-item-meta';
      meta.textContent = `${entry.store} · ${formatShortDate(entry.purchasedAt)}`;

      info.appendChild(name);
      info.appendChild(meta);

      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'add-pill-btn';
      addBtn.textContent = '+ Add';
      addBtn.setAttribute('aria-label', `Add ${entry.name} to ${entry.store}`);

      addBtn.addEventListener('click', () => {
        const result = addItemToState(state, entry.store, entry.name);
        state = result.state;
        persist();
        manuallyCollapsed.delete(entry.store);
        addBtn.textContent = 'Added';
        addBtn.classList.add('is-added');
        setTimeout(() => {
          addBtn.textContent = '+ Add';
          addBtn.classList.remove('is-added');
        }, 1100);
      });

      li.appendChild(info);
      li.appendChild(addBtn);
      ul.appendChild(li);
    }

    groupEl.appendChild(ul);
    historyListEl.appendChild(groupEl);
  }
}

function renderHistory() {
  renderHistoryFilters();
  renderHistoryList();
}

function switchTab(nextTab) {
  if (activeTab === nextTab) return;
  activeTab = nextTab;

  // Refresh pruned state (24h completed items & 6-month history) on tab switch
  state = loadState();
  hideAutocompleteBar();

  const isCurrent = activeTab === 'current';
  viewCurrent.classList.toggle('hidden', !isCurrent);
  viewHistory.classList.toggle('hidden', isCurrent);

  tabCurrent.classList.toggle('active', isCurrent);
  tabCurrent.setAttribute('aria-selected', String(isCurrent));
  tabHistory.classList.toggle('active', !isCurrent);
  tabHistory.setAttribute('aria-selected', String(!isCurrent));

  if (isCurrent) {
    renderCurrentList();
  } else {
    renderHistory();
  }
}

// Wire up global controls
tabCurrent.addEventListener('click', () => switchTab('current'));
tabHistory.addEventListener('click', () => switchTab('history'));

autocompleteDoneBtn.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (activeInlineStore && activeInlineInput) {
    const store = activeInlineStore;
    const input = activeInlineInput;
    commitInlineAdd(store, input, { keepFocus: false });
    input.blur();
  } else {
    hideAutocompleteBar();
  }
});

historySearch.addEventListener('input', () => {
  historyQuery = historySearch.value;
  historySearchClear.classList.toggle('hidden', !historyQuery);
  renderHistoryList();
});

historySearchClear.addEventListener('click', () => {
  historyQuery = '';
  historySearch.value = '';
  historySearchClear.classList.add('hidden');
  renderHistoryList();
  historySearch.focus();
});

updateAppHeight();
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', schedulePositionAutocompleteBar);
  window.visualViewport.addEventListener('scroll', schedulePositionAutocompleteBar);
}
window.addEventListener('resize', schedulePositionAutocompleteBar);
window.addEventListener('orientationchange', () => setTimeout(schedulePositionAutocompleteBar, 300));
window.addEventListener('scroll', schedulePositionAutocompleteBar, { passive: true });
document.addEventListener('focusin', schedulePositionAutocompleteBar);
document.addEventListener('focusout', () => {
  schedulePositionAutocompleteBar();
  // After the keyboard has finished closing, undo any stuck viewport shrink.
  setTimeout(healViewport, 400);
});

// Re-prune 24h completed items & 6-month history when returning to app
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    state = loadState();
    if (activeTab === 'current') {
      renderCurrentList();
    } else {
      renderHistory();
    }
  }
});

// Register Service Worker for offline PWA support and auto-reload on update
if ('serviceWorker' in navigator) {
  let refreshing = false;
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // Service worker registration failed (e.g. unsupported context)
    });
  });
}

// Initial render
if (appVersionEl) {
  appVersionEl.textContent = `Updated: ${APP_VERSION}`;
}
renderCurrentList();
