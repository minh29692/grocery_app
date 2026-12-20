# Grocery List PWA

A lightweight, offline-first Progressive Web App (PWA) for managing everyday shopping across multiple stores—stored entirely on your device.

## Features

- **Two Views** (switched with a floating bottom-right button, iOS Reminders style)
  - **Current List**: Organize items to buy, grouped by store, with direct inline item entry, offline autocomplete from history, a 24-hour crossed-out grace period when purchased, and subtle `Xd ago` hints for items bought in the last 30 days.
  - **History**: Review previously purchased items and quickly re-add staples.
- **Store Sections**
  - Walmart
  - Home Depot
  - T&T
  - Costco
  - Canadian Tire
  - Amazon
  - AliExpress
  - Other
- **Local Storage Only**: All data stays in the browser (`localStorage`). No accounts, no servers, and no tracking.
- **Offline-First PWA**: Installable on mobile and desktop and works reliably without an internet connection via a Service Worker.
- **6-Month History Retention**: Purchase history is automatically pruned to keep only the last 6 months of records, keeping storage fast and lightweight.

## Architecture Overview

- **Storage**: Browser `localStorage` for active items and timestamped purchase history.
- **Offline Support**: Web App Manifest + Service Worker for caching app assets.
- **Retention Policy**: On app load (and when archiving items), entries older than 6 months are automatically removed from history.

## Getting Started

This app is a zero-build, static Progressive Web App (vanilla ES Modules + CSS + Service Worker).

### Run Locally

Serve the project directory with any static HTTP server (required for ES Modules and Service Worker registration):

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080` in your browser.

### Run Screenshot & E2E Tests

Runs a zero-dependency Python + headless Chrome (CDP) suite covering empty state, 24-hour completed pruning, 30-day `Xd ago` hints, inline autocomplete, 6-month history pruning, and store filtering, saving mobile (`390×844 @2x`) screenshots to `tests/screenshots/`:

```bash
python3 tests/screenshot_test.py
```

### Install as a PWA / Deploy

- Host directly on **GitHub Pages**, Cloudflare Pages, or Netlify with no build step.
- On iOS Safari: tap **Share → Add to Home Screen** for the full standalone OLED dark-mode experience.

See [VISION.md](./VISION.md) for product goals and [DESIGN.md](./DESIGN.md) for UI mockups and data specs.
