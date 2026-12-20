# Product Vision — Grocery List PWA

## Purpose

Build a fast, distraction-free grocery and household shopping list that works anywhere—especially inside stores with poor cell reception.

## Core Principles

1. **Offline-First**: The app must load instantly and remain 100% functional without an internet connection.
2. **Local-Only & Private**: All data lives strictly in `localStorage` on the user's device. Zero sign-ups, zero cloud dependencies.
3. **Store-Centric Organization**: Shoppers think by store. Grouping the active list by specific retailers makes in-store trips faster and prevents forgotten items.
4. **Lightweight by Design**: Keep the interface focused on two views and automatically cap history at 6 months so the app stays snappy over time.

## User Experience

### 1. Current List Tab
- Items are organized under dedicated store sections: **Walmart, Home Depot, T&T, Costco, Canadian Tire, Amazon, AliExpress, and Other**.
- Add items directly inline inside any store section (with offline autocomplete from past purchases and a subtle `Xd ago` label if bought within the last 30 days).
- Checking off an item crosses it out in the list for **24 hours** (for easy visibility and undo) while recording it in history.

### 2. History Tab
- Displays past purchases with dates (and store context) for easy reference.
- Supports quick re-adding of recurring items back to the Current List.
- Automatically retains only the most recent **6 months** of purchase history; older entries are pruned cleanly.

## Non-Goals

- User authentication, cloud sync, or multi-user sharing.
- Price tracking, receipt scanning, or loyalty card integrations.
- Heavy backend infrastructure or third-party analytics.
