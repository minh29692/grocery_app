import { STORES } from './stores.js';

export const CURRENT_LIST_KEY = 'grocery_current_list';
export const HISTORY_KEY = 'grocery_history';

const DAY_MS = 24 * 60 * 60 * 1000;
const COMPLETED_RETENTION_MS = 24 * 60 * 60 * 1000; // 24 hours
const RECENT_HINT_DAYS = 30;
const HISTORY_RETENTION_MONTHS = 6;

export function generateId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizeName(name) {
  return String(name ?? '').trim().replace(/\s+/g, ' ');
}

export function getSixMonthsAgoTimestamp(nowMs = Date.now()) {
  const cutoff = new Date(nowMs);
  cutoff.setMonth(cutoff.getMonth() - HISTORY_RETENTION_MONTHS);
  return cutoff.getTime();
}

export function pruneHistory(history, nowMs = Date.now()) {
  const cutoffMs = getSixMonthsAgoTimestamp(nowMs);
  return (Array.isArray(history) ? history : []).filter((entry) => {
    if (!entry || !entry.name || !entry.purchasedAt) return false;
    const ts = Date.parse(entry.purchasedAt);
    return Number.isFinite(ts) && ts >= cutoffMs;
  });
}

export function pruneCompletedCurrent(currentList, nowMs = Date.now()) {
  return (Array.isArray(currentList) ? currentList : []).filter((item) => {
    if (!item || !item.name) return false;
    if (!item.completedAt) return true;
    const ts = Date.parse(item.completedAt);
    if (!Number.isFinite(ts)) return false;
    return nowMs - ts < COMPLETED_RETENTION_MS;
  });
}

function safeReadJSON(storage, key) {
  try {
    const raw = storage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function safeWriteJSON(storage, key, value) {
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or private-mode errors gracefully
  }
}

export function loadState(storage = globalThis.localStorage, nowMs = Date.now()) {
  const rawCurrent = safeReadJSON(storage, CURRENT_LIST_KEY);
  const rawHistory = safeReadJSON(storage, HISTORY_KEY);

  const currentList = pruneCompletedCurrent(rawCurrent, nowMs).map((item) => ({
    id: item.id || generateId(),
    name: normalizeName(item.name),
    store: STORES.includes(item.store) ? item.store : 'Other',
    createdAt: item.createdAt || new Date(nowMs).toISOString(),
    completedAt: item.completedAt || null,
    historyEntryId: item.historyEntryId || null,
  }));

  const history = pruneHistory(rawHistory, nowMs)
    .map((entry) => ({
      id: entry.id || generateId(),
      name: normalizeName(entry.name),
      store: STORES.includes(entry.store) ? entry.store : 'Other',
      purchasedAt: entry.purchasedAt,
    }))
    .sort((a, b) => Date.parse(b.purchasedAt) - Date.parse(a.purchasedAt));

  if (currentList.length !== rawCurrent.length) {
    safeWriteJSON(storage, CURRENT_LIST_KEY, currentList);
  }
  if (history.length !== rawHistory.length) {
    safeWriteJSON(storage, HISTORY_KEY, history);
  }

  return { currentList, history };
}

export function saveState(state, storage = globalThis.localStorage, nowMs = Date.now()) {
  const prunedCurrent = pruneCompletedCurrent(state.currentList, nowMs);
  const prunedHistory = pruneHistory(state.history, nowMs);
  safeWriteJSON(storage, CURRENT_LIST_KEY, prunedCurrent);
  safeWriteJSON(storage, HISTORY_KEY, prunedHistory);
  return { currentList: prunedCurrent, history: prunedHistory };
}

export function addItemToState(state, store, rawName, nowMs = Date.now()) {
  const name = normalizeName(rawName);
  if (!name) return { state, added: null };

  const validStore = STORES.includes(store) ? store : 'Other';
  const item = {
    id: generateId(),
    name,
    store: validStore,
    createdAt: new Date(nowMs).toISOString(),
    completedAt: null,
    historyEntryId: null,
  };

  return {
    state: {
      ...state,
      currentList: [...state.currentList, item],
    },
    added: item,
  };
}

export function toggleItemInState(state, itemId, nowMs = Date.now()) {
  const target = state.currentList.find((item) => item.id === itemId);
  if (!target) return state;

  const nowISO = new Date(nowMs).toISOString();

  if (!target.completedAt) {
    // Mark as purchased: stays crossed out for 24h and logs to history
    const historyEntry = {
      id: generateId(),
      name: target.name,
      store: target.store,
      purchasedAt: nowISO,
    };

    const nextCurrent = state.currentList.map((item) =>
      item.id === itemId
        ? { ...item, completedAt: nowISO, historyEntryId: historyEntry.id }
        : item
    );

    const nextHistory = pruneHistory([historyEntry, ...state.history], nowMs);
    return { currentList: nextCurrent, history: nextHistory };
  }

  // Uncheck within 24h: restore item and remove the linked history entry
  const linkedHistoryId = target.historyEntryId;
  const nextCurrent = state.currentList.map((item) =>
    item.id === itemId
      ? { ...item, completedAt: null, historyEntryId: null }
      : item
  );

  const nextHistory = linkedHistoryId
    ? state.history.filter((entry) => entry.id !== linkedHistoryId)
    : state.history;

  return { currentList: nextCurrent, history: nextHistory };
}

export function updateItemNameInState(state, itemId, rawName) {
  const name = normalizeName(rawName);
  if (!name) {
    return {
      ...state,
      currentList: state.currentList.filter((item) => item.id !== itemId),
    };
  }

  return {
    ...state,
    currentList: state.currentList.map((item) =>
      item.id === itemId ? { ...item, name } : item
    ),
  };
}

export function deleteHistoryEntryFromState(state, entryId) {
  // Deleting the purchase also removes the crossed-out (24h grace) item it came from.
  return {
    currentList: state.currentList.filter((item) => item.historyEntryId !== entryId),
    history: state.history.filter((entry) => entry.id !== entryId),
  };
}

export function getRecentPurchaseLabel(name, history, excludeHistoryId = null, nowMs = Date.now()) {
  const target = normalizeName(name).toLowerCase();
  if (!target) return null;

  let latestTs = null;
  for (const entry of history) {
    if (excludeHistoryId && entry.id === excludeHistoryId) continue;
    if (normalizeName(entry.name).toLowerCase() !== target) continue;
    const ts = Date.parse(entry.purchasedAt);
    if (!Number.isFinite(ts) || ts > nowMs) continue;
    if (latestTs === null || ts > latestTs) {
      latestTs = ts;
    }
  }

  if (latestTs === null) return null;

  const diffDays = Math.floor((nowMs - latestTs) / DAY_MS);
  if (diffDays < 0 || diffDays > RECENT_HINT_DAYS) return null;
  return `${diffDays}d ago`;
}

export function getAutocompleteSuggestions(query, store, history, limit = 5) {
  const q = normalizeName(query).toLowerCase();
  if (!q) return [];

  // Deduplicate by lowercase item name, keeping best store match / most recent
  const byName = new Map();
  for (const entry of history) {
    const key = normalizeName(entry.name).toLowerCase();
    if (!key || !key.includes(q)) continue;

    const existing = byName.get(key);
    const isSameStore = entry.store === store;
    const ts = Date.parse(entry.purchasedAt) || 0;

    if (!existing) {
      byName.set(key, {
        name: entry.name,
        store: entry.store,
        sameStore: isSameStore,
        latestTs: ts,
      });
    } else {
      if (isSameStore && !existing.sameStore) {
        existing.sameStore = true;
        existing.store = store;
      }
      if (ts > existing.latestTs) {
        existing.latestTs = ts;
        existing.name = entry.name;
      }
    }
  }

  const ranked = Array.from(byName.values()).sort((a, b) => {
    const aPrefix = a.name.toLowerCase().startsWith(q) ? 1 : 0;
    const bPrefix = b.name.toLowerCase().startsWith(q) ? 1 : 0;
    if (aPrefix !== bPrefix) return bPrefix - aPrefix;
    if (a.sameStore !== b.sameStore) return a.sameStore ? -1 : 1;
    return b.latestTs - a.latestTs;
  });

  return ranked.slice(0, limit);
}

// One section per date with a purchase, newest first, labelled like "Sun, Dec 20"
// (year appended when it isn't the current year).
export function groupHistoryByDay(history, nowMs = Date.now()) {
  const currentYear = new Date(nowMs).getFullYear();

  const sorted = history
    .map((entry) => ({ entry, ts: Date.parse(entry.purchasedAt) }))
    .filter(({ ts }) => Number.isFinite(ts))
    .sort((a, b) => b.ts - a.ts);

  const groups = new Map();
  for (const { entry, ts } of sorted) {
    const date = new Date(ts);
    const dayKey = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
    if (!groups.has(dayKey)) {
      const opts = { weekday: 'short', month: 'short', day: 'numeric' };
      if (date.getFullYear() !== currentYear) opts.year = 'numeric';
      groups.set(dayKey, { label: date.toLocaleDateString('en-US', opts), items: [] });
    }
    groups.get(dayKey).items.push(entry);
  }

  return Array.from(groups.values());
}
