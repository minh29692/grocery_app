# Grocery List PWA

A lightweight, offline-first Progressive Web App (PWA) for managing everyday shopping across multiple stores—stored entirely on your device.

## Features

- **Two-Tab Layout**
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

> Project setup is in progress. See [VISION.md](./VISION.md) for product goals and design principles.
