# Design Specification — Grocery List PWA

## Design System (Flat iOS Reminders Dark Mode)

Modeled directly after the native iOS Reminders sectioned list ([reference screenshot](./assets/ios_reminder.PNG)), stripped of extra chrome to maximize vertical space for items:

- **Theme**: Flat, cardless **pure OLED black (`#000000`)** layout—no elevated boxes or rounded cards around store sections. Sections are separated by clean full-width thin horizontal dividers (`#2C2C2E`).
- **Maximized Vertical Space**:
  - No top title bar, toolbar buttons, or "Offline Ready" badge—store sections start immediately at the top of the viewport.
  - No floating `+` or `+ New Item` button and no modal sheets—items are added directly inline inside each store section.
- **Colors**:
  - Background: `#000000` (pure OLED black)
  - Section / Row Divider: `#2C2C2E` (thin `1px` horizontal line)
  - Search / Chip Surface: `#1C1C1E`
  - Primary Accent: `#0A84FF` (iOS system blue)
  - Primary Text & Active Section Headers: `#FFFFFF`
  - Empty Section Headers & Secondary Text: `#636366` / `#8E8E93`
- **Store Sections**:
  - **Active sections**: Bold white store name (`Walmart`, `Home Depot`, `T&T`, `Costco`, `Canadian Tire`, `Amazon`, `AliExpress`, `Other`) with a right-aligned chevron (`v`) to collapse/expand.
  - **Empty sections**: Muted gray header (`#636366`) with a chevron so empty stores stay visually quiet until needed. **Tapping anywhere on a muted/collapsed store header expands it and immediately focuses its inline input** (opening the keyboard in one tap). As soon as an item is added, the header turns bold white; tapping away without typing collapses it cleanly back to muted gray.
- **Checkboxes, 24h Strikethrough & Inline Add**:
  - Active items use hollow circular checkboxes (`22px`, `#636366` stroke).
  - **24-Hour Crossed-Out State**: Checking an item fills the circle in iOS blue (`#0A84FF`) with a checkmark, crosses out the label in muted gray, and logs it to `grocery_history`. The crossed-out item remains visible in the Current List for **24 hours** (allowing easy undo/uncheck if tapped by mistake), then is automatically cleared from the Current List on next load/render.
  - **Recent Purchase Hint (`Xd ago`)**: When an item on the Current List matches an entry in `grocery_history` purchased within the **last 30 days**, a subtle muted gray `Xd ago` label (e.g. `5d ago`, `18d ago`) appears right next to the item name to help prevent accidental re-buys.
  - Each open section ends with a **dotted empty circle** (no placeholder text)—tapping it focuses an inline text input right on that line, just like iOS Reminders.
- **No Quantity Field**: Items are plain text only.
- **Navigation**: A floating 52px round button at the bottom right (iOS Reminders "+" style, dark glass with a `#0A84FF` icon) toggles between **Current List** (shows a clock icon) and **History** (shows a list icon). It fades out while typing so it never rides up on the keyboard.

---

## Screen Mockups

### 1. Current List Tab

Flat `#000000` layout starting directly at the top with no header chrome. Store sections are separated by thin horizontal dividers, with hollow circular checkboxes for items, subtle muted `Xd ago` labels next to items purchased within the last 30 days, a 24-hour crossed-out state for checked items, a dotted empty circle at the bottom of each section for inline adding, and muted headers for empty stores.

![Current List Mockup](./assets/current-list-mockup.jpg)

### 2. Inline Item Entry & History Autocomplete

Tapping the dotted circle inside any store section activates an inline text cursor right in the list—no modal sheet or separate button required. Pressing **Return** saves the item and moves to a new dotted-circle row.

- **History Autocomplete**: As you type, the app instantly matches against deduplicated items in `grocery_history` (case-insensitive prefix/substring match, prioritizing items previously bought at the **same store**, then most recently purchased).
- **QuickType-Style Suggestion Bar**: Matching suggestions appear as compact tappable pills in the keyboard accessory bar (beside `Done`) so they never block the list. Tapping a suggestion fills and adds the item in one tap, working 100% offline.

![Inline Item Entry Mockup](./assets/inline-add-mockup.jpg)

### 3. Purchase History Tab

Maximized for vertical space with no top title, no "Last 6 Months" label, and no footer banner—starting directly with the compact dark search bar and horizontal store filter chips. Displays a flat cardless list with one section per purchase date (e.g. `Sun, Dec 20`, newest first). Each row is a single line, `Eggs - Costco`. Swipe a row left to reveal a red **Delete** button that removes that history entry (tap elsewhere to close). Entries older than **6 months** are silently pruned in the background.

![Purchase History Mockup](./assets/history-mockup.jpg)

---

## Local Storage & Data Model

All state is stored locally in `localStorage` under two keys (no quantity field):

- `grocery_current_list`: Array of active (and recently completed `< 24h`) items
  ```json
  {
    "id": "uuid",
    "name": "Milk 2%",
    "store": "Walmart",
    "createdAt": "2026-12-20T18:00:00Z",
    "completedAt": null,
    "historyEntryId": null
  }
  ```
  - When checked off, `completedAt` is set to the current ISO timestamp and a matching entry is added to `grocery_history` (linked via `historyEntryId` so unchecking within 24 hours cleanly removes that history entry).
  - On app load / refresh, any item with `completedAt` older than **24 hours** is automatically removed from `grocery_current_list`.
  - The `Xd ago` label is computed dynamically from the most recent matching item in `grocery_history` (excluding the item's own `historyEntryId`) if purchased within the **last 30 days**.
- `grocery_history`: Array of completed purchases
  ```json
  {
    "id": "uuid",
    "name": "Organic Bananas",
    "store": "Walmart",
    "purchasedAt": "2026-12-18T16:30:00Z"
  }
  ```

### 6-Month Retention Rule
On app startup and whenever a new purchase is archived, any entry in `grocery_history` with `purchasedAt` older than 6 months (`~180 days`) is automatically removed before saving back to `localStorage`.

---

## Offline & PWA Support

- **Web App Manifest**: Enables "Add to Home Screen" installation with standalone display mode and `#000000` theme color.
- **Service Worker**: Precaches the app shell (HTML, CSS, JS, icons) using a cache-first strategy so the app loads instantaneously with zero network connectivity—silently, without cluttering the UI.
