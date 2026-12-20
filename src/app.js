import { STORES } from './stores.js';
import {
  loadState,
  saveState,
  addItemToState,
  toggleItemInState,
  updateItemNameInState,
  getRecentPurchaseLabel,
  getAutocompleteSuggestions,
  groupHistoryByDay,
  deleteHistoryEntryFromState,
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
const viewToggle = document.getElementById('view-toggle');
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

// --- Keyboard / viewport tracking -----------------------------------------
// On iOS standalone PWAs the layout viewport (window.innerHeight, 100dvh)
// shrinks when the keyboard opens, so keyboard detection compares against the
// largest full-screen height seen for the current orientation instead.
const isTouchDevice = window.matchMedia('(pointer: coarse)').matches;
const appShell = document.getElementById('app');
const mainContent = document.getElementById('main-content');
let stableHeight = window.innerHeight;
let stableWidth = window.innerWidth;

function updateStableHeight() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (!isTouchDevice || w !== stableWidth) {
    // Desktop resize or orientation change: accept the new size as-is.
    stableWidth = w;
    stableHeight = h;
  } else if (h > stableHeight) {
    stableHeight = h;
  }
}

function isKeyboardOpen() {
  const vv = window.visualViewport;
  return Boolean(vv && stableHeight - vv.height > 80);
}

// Hide the floating toggle while typing so it never rides up on the keyboard.
function syncEditingState() {
  document.body.classList.toggle('is-editing', isEditableElement(document.activeElement));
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

function scheduleViewportSync() {
  if (autocompleteRafId !== null) return;
  autocompleteRafId = requestAnimationFrame(() => {
    autocompleteRafId = null;
    updateStableHeight();
    syncEditingState();
    // Clear any leftover visual-viewport pan once editing ends.
    const vv = window.visualViewport;
    if (!isEditableElement(document.activeElement) && (window.scrollY > 0 || (vv && vv.offsetTop > 0))) {
      window.scrollTo(0, 0);
    }
    positionAutocompleteBar();
  });
}

function positionAutocompleteBar() {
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
  autocompleteBar.style.bottom = 'var(--safe-bottom)';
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

    // Count only items still to buy (crossed-out ones in their grace period don't count).
    const remaining = items.filter((item) => !item.completedAt).length;
    if (remaining > 0) {
      const count = document.createElement('span');
      count.className = 'store-count';
      count.textContent = ` (${remaining})`;
      title.appendChild(count);
    }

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
  // A focused input removed by this re-render never fires focusout, so re-check
  // the editing state (keeps the floating toggle from staying hidden).
  scheduleViewportSync();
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

// ---- Swipe-left-to-delete for History rows (iOS style) ----
const SWIPE_ACTION_WIDTH = 84;
let openSwipeRow = null;

function setRowOffset(row, x, animate) {
  const content = row.querySelector('.history-row-content');
  content.style.transition = animate ? 'transform 0.22s ease' : 'none';
  content.style.transform = x ? `translate3d(${x}px, 0, 0)` : '';
  row.classList.toggle('is-open', x < 0);
}

function closeOpenSwipeRow() {
  if (openSwipeRow) {
    setRowOffset(openSwipeRow, 0, true);
    openSwipeRow = null;
  }
}

function attachSwipeToDelete(row) {
  const content = row.querySelector('.history-row-content');
  let startX = 0;
  let startY = 0;
  let baseX = 0;
  let currentX = 0;
  let tracking = false;
  let swiping = false;

  content.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (openSwipeRow && openSwipeRow !== row) closeOpenSwipeRow();
    tracking = true;
    swiping = false;
    startX = e.clientX;
    startY = e.clientY;
    baseX = row.classList.contains('is-open') ? -SWIPE_ACTION_WIDTH : 0;
    currentX = baseX;
  });

  content.addEventListener('pointermove', (e) => {
    if (!tracking) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (!swiping) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
        tracking = false; // vertical scroll wins
        return;
      }
      if (Math.abs(dx) < 8) return;
      swiping = true;
      content.setPointerCapture?.(e.pointerId);
    }
    let x = baseX + dx;
    if (x > 0) x = 0;
    if (x < -SWIPE_ACTION_WIDTH) x = -SWIPE_ACTION_WIDTH + (x + SWIPE_ACTION_WIDTH) * 0.3; // rubber band
    currentX = x;
    setRowOffset(row, x, false);
  });

  const finish = () => {
    if (!tracking) return;
    tracking = false;
    if (!swiping) {
      // Plain tap on an open row closes it
      if (row.classList.contains('is-open')) closeOpenSwipeRow();
      return;
    }
    swiping = false;
    if (currentX < -SWIPE_ACTION_WIDTH / 2) {
      setRowOffset(row, -SWIPE_ACTION_WIDTH, true);
      openSwipeRow = row;
    } else {
      setRowOffset(row, 0, true);
      if (openSwipeRow === row) openSwipeRow = null;
    }
  };
  content.addEventListener('pointerup', finish);
  content.addEventListener('pointercancel', finish);
}

function deleteHistoryRow(row, entryId) {
  openSwipeRow = null;
  row.style.height = `${row.offsetHeight}px`;
  void row.offsetHeight;
  row.classList.add('is-deleting');
  row.style.height = '0px';
  setTimeout(() => {
    state = deleteHistoryEntryFromState(state, entryId);
    persist();
    renderHistoryList();
  }, 220);
}

function renderHistoryList() {
  openSwipeRow = null;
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

  const groups = groupHistoryByDay(filtered);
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

      // Single line: "Eggs - Costco"
      const info = document.createElement('div');
      info.className = 'history-item-info';

      const name = document.createElement('span');
      name.className = 'history-item-name';
      name.textContent = entry.name;

      const store = document.createElement('span');
      store.className = 'history-item-store';
      store.textContent = ` - ${entry.store}`;

      info.appendChild(name);
      info.appendChild(store);

      const content = document.createElement('div');
      content.className = 'history-row-content';
      content.appendChild(info);

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'history-delete-btn';
      deleteBtn.textContent = 'Delete';
      deleteBtn.setAttribute('aria-label', `Delete ${entry.name} from history`);
      deleteBtn.addEventListener('click', () => deleteHistoryRow(li, entry.id));

      li.appendChild(deleteBtn);
      li.appendChild(content);
      attachSwipeToDelete(li);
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

  document.body.classList.toggle('view-history', !isCurrent);
  viewToggle.setAttribute('aria-label', isCurrent ? 'Show purchase history' : 'Show current list');
  mainContent.scrollTop = 0;

  if (isCurrent) {
    renderCurrentList();
  } else {
    renderHistory();
  }
  scheduleViewportSync();
}

// Wire up global controls
viewToggle.addEventListener('click', () => switchTab(activeTab === 'current' ? 'history' : 'current'));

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

// Tapping anywhere outside an open History row closes it (like iOS)
document.addEventListener('pointerdown', (e) => {
  if (openSwipeRow && !openSwipeRow.contains(e.target)) closeOpenSwipeRow();
}, true);

updateStableHeight();
syncEditingState();
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', scheduleViewportSync);
  window.visualViewport.addEventListener('scroll', scheduleViewportSync);
}
window.addEventListener('resize', scheduleViewportSync);
window.addEventListener('orientationchange', () => setTimeout(scheduleViewportSync, 300));
window.addEventListener('scroll', scheduleViewportSync, { passive: true });
document.addEventListener('focusin', () => {
  syncEditingState(); // hide the floating toggle immediately, before the keyboard animates in
  scheduleViewportSync();
});
document.addEventListener('focusout', () => {
  scheduleViewportSync();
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
