#!/usr/bin/env python3
"""
Zero-dependency screenshot & E2E verification suite for Grocery List PWA.

Starts a local HTTP server, launches headless Chrome via Chrome DevTools Protocol (CDP),
runs assertions covering all core PWA behaviors, and saves mobile viewport (390x844 @2x)
screenshots to tests/screenshots/.

Usage:
    python3 tests/screenshot_test.py
"""

import base64
import functools
import hashlib
import http.server
import json
import os
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
SCREENSHOT_DIR = ROOT_DIR / "tests" / "screenshots"

CHROME_CANDIDATES = [
    os.environ.get("CHROME_BIN", ""),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    shutil.which("google-chrome") or "",
    shutil.which("chromium") or "",
    shutil.which("chromium-browser") or "",
]


def find_chrome() -> str:
    for path in CHROME_CANDIDATES:
        if path and os.path.isfile(path):
            return path
    raise RuntimeError(
        "Chrome/Chromium binary not found. Set CHROME_BIN to your browser executable."
    )


def get_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


def start_static_server(directory: Path):
    port = get_free_port()
    handler = functools.partial(QuietHandler, directory=str(directory))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, f"http://127.0.0.1:{port}"


class SimpleCDPClient:
    """Minimal RFC 6455 WebSocket client for Chrome DevTools Protocol (stdlib only)."""

    def __init__(self, ws_url: str):
        assert ws_url.startswith("ws://")
        rest = ws_url[5:]
        host_port, path = rest.split("/", 1)
        host, port = host_port.split(":")
        self.sock = socket.create_connection((host, int(port)), timeout=15)
        self._handshake(host_port, "/" + path)
        self._next_id = 1
        self.console_errors = []
        self.page_exceptions = []

    def _handshake(self, host_port: str, path: str):
        key = base64.b64encode(os.urandom(16)).decode("ascii")
        req = (
            f"GET {path} HTTP/1.1\r\n"
            f"Host: {host_port}\r\n"
            f"Upgrade: websocket\r\n"
            f"Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            f"Sec-WebSocket-Version: 13\r\n\r\n"
        )
        self.sock.sendall(req.encode("ascii"))
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise RuntimeError("WebSocket handshake closed unexpectedly")
            buf += chunk
        header = buf.split(b"\r\n\r\n", 1)[0].decode("ascii", errors="replace")
        if "101" not in header.splitlines()[0]:
            raise RuntimeError(f"WebSocket handshake failed: {header}")
        # Check expected accept key
        expected = base64.b64encode(
            hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()
        ).decode("ascii")
        if expected not in header:
            raise RuntimeError("Invalid Sec-WebSocket-Accept header")

    def _recv_exact(self, n: int) -> bytes:
        data = bytearray()
        while len(data) < n:
            chunk = self.sock.recv(n - len(data))
            if not chunk:
                raise RuntimeError("WebSocket closed while reading")
            data.extend(chunk)
        return bytes(data)

    def _send_text(self, text: str):
        payload = text.encode("utf-8")
        mask = os.urandom(4)
        header = bytearray([0x81])
        length = len(payload)
        if length < 126:
            header.append(0x80 | length)
        elif length < 65536:
            header.append(0x80 | 126)
            header.extend(struct.pack("!H", length))
        else:
            header.append(0x80 | 127)
            header.extend(struct.pack("!Q", length))
        header.extend(mask)
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        self.sock.sendall(bytes(header) + masked)

    def _recv_frame(self) -> str:
        while True:
            b1, b2 = self._recv_exact(2)
            opcode = b1 & 0x0F
            masked = (b2 & 0x80) != 0
            length = b2 & 0x7F
            if length == 126:
                length = struct.unpack("!H", self._recv_exact(2))[0]
            elif length == 127:
                length = struct.unpack("!Q", self._recv_exact(8))[0]
            mask = self._recv_exact(4) if masked else b""
            payload = self._recv_exact(length)
            if masked:
                payload = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
            if opcode == 0x8:  # close
                raise RuntimeError("WebSocket closed by Chrome")
            if opcode == 0x9:  # ping -> pong
                self.sock.sendall(bytes([0x8A, 0x80, 0, 0, 0, 0]))
                continue
            if opcode == 0x1:  # text
                return payload.decode("utf-8")

    def send(self, method: str, params: dict | None = None) -> dict:
        cmd_id = self._next_id
        self._next_id += 1
        msg = {"id": cmd_id, "method": method}
        if params:
            msg["params"] = params
        self._send_text(json.dumps(msg))

        while True:
            raw = self._recv_frame()
            data = json.loads(raw)
            if "method" in data:
                self._handle_event(data["method"], data.get("params", {}))
                continue
            if data.get("id") == cmd_id:
                if "error" in data:
                    raise RuntimeError(f"CDP error for {method}: {data['error']}")
                return data.get("result", {})

    def _handle_event(self, method: str, params: dict):
        if method == "Runtime.exceptionThrown":
            details = params.get("exceptionDetails", {})
            self.page_exceptions.append(details.get("text", "Unknown exception"))
        elif method == "Runtime.consoleAPICalled" and params.get("type") == "error":
            args = [a.get("value", a.get("description", "")) for a in params.get("args", [])]
            self.console_errors.append(" ".join(str(x) for x in args))

    def evaluate(self, expression: str):
        res = self.send(
            "Runtime.evaluate",
            {"expression": expression, "returnByValue": True, "awaitPromise": True},
        )
        if "exceptionDetails" in res:
            raise RuntimeError(f"JS evaluation error: {res['exceptionDetails']}")
        return res.get("result", {}).get("value")

    def screenshot(self, filename: str):
        SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)
        res = self.send("Page.captureScreenshot", {"format": "png"})
        out_path = SCREENSHOT_DIR / filename
        out_path.write_bytes(base64.b64decode(res["data"]))
        return out_path

    def close(self):
        try:
            self.sock.close()
        except OSError:
            pass


def launch_chrome(chrome_bin: str, debug_port: int, user_data_dir: str):
    cmd = [
        chrome_bin,
        "--headless=new",
        "--disable-gpu",
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--disable-background-networking",
        f"--remote-debugging-port={debug_port}",
        f"--user-data-dir={user_data_dir}",
        "--window-size=390,844",
        "about:blank",
    ]
    return subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def wait_for_cdp_ws_url(debug_port: int, timeout: float = 10.0) -> str:
    deadline = time.time() + timeout
    url = f"http://127.0.0.1:{debug_port}/json/list"
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1) as resp:
                targets = json.loads(resp.read().decode("utf-8"))
                for t in targets:
                    if t.get("type") == "page" and t.get("webSocketDebuggerUrl"):
                        return t["webSocketDebuggerUrl"]
        except Exception:
            time.sleep(0.15)
    raise RuntimeError("Timed out waiting for Chrome DevTools Protocol endpoint")


def run_tests():
    chrome_bin = find_chrome()
    server, base_url = start_static_server(ROOT_DIR)
    debug_port = get_free_port()
    user_data_dir = tempfile.mkdtemp(prefix="grocery-pwa-chrome-")
    chrome_proc = launch_chrome(chrome_bin, debug_port, user_data_dir)
    cdp = None

    try:
        ws_url = wait_for_cdp_ws_url(debug_port)
        cdp = SimpleCDPClient(ws_url)
        cdp.send("Page.enable")
        cdp.send("Runtime.enable")
        cdp.send("Page.bringToFront")
        cdp.send(
            "Emulation.setDeviceMetricsOverride",
            {
                "width": 390,
                "height": 844,
                "deviceScaleFactor": 2,
                "mobile": True,
            },
        )

        # ------------------------------------------------------------------
        # 1. Empty initial state
        # ------------------------------------------------------------------
        cdp.send("Page.navigate", {"url": base_url})
        time.sleep(0.6)
        cdp.evaluate("localStorage.clear()")
        cdp.send("Page.reload")
        time.sleep(0.5)

        stores = cdp.evaluate(
            "Array.from(document.querySelectorAll('.store-section .store-title')).map(el => el.textContent)"
        )
        expected_stores = [
            "Walmart",
            "Home Depot",
            "T&T",
            "Costco",
            "Canadian Tire",
            "Amazon",
            "AliExpress",
            "Other",
        ]
        assert stores == expected_stores, f"Unexpected stores: {stores}"

        bg = cdp.evaluate("getComputedStyle(document.body).backgroundColor")
        assert bg == "rgb(0, 0, 0)", f"Expected pure black background, got {bg}"

        fab = cdp.evaluate(
            """
            (() => {
              const r = document.getElementById('view-toggle').getBoundingClientRect();
              return { right: window.innerWidth - r.right, bottom: window.innerHeight - r.bottom, w: r.width, h: r.height,
                       radius: getComputedStyle(document.getElementById('view-toggle')).borderRadius };
            })()
            """
        )
        assert fab["w"] == fab["h"] == 52 and fab["radius"] == "50%", f"Floating toggle should be a 52px circle: {fab}"
        assert 15 <= fab["right"] <= 25 and 15 <= fab["bottom"] <= 25, f"Floating toggle should sit bottom-right: {fab}"

        walmart_collapsed = cdp.evaluate(
            "document.querySelector('.store-section[data-store=\"Walmart\"]').classList.contains('is-collapsed')"
        )
        assert not walmart_collapsed, "Walmart section should stay open even when empty"

        shot1 = cdp.screenshot("01-empty-current-list.png")
        print(f"[PASS] 1. Empty initial Current List -> {shot1.relative_to(ROOT_DIR)}")

        # ------------------------------------------------------------------
        # 2. Seed realistic data + pruning edge cases (25h completed & 7m history)
        # ------------------------------------------------------------------
        cdp.evaluate(
            """
            (() => {
              const now = Date.now();
              const day = 24 * 60 * 60 * 1000;
              const current = [
                { id: 'c1', name: 'Milk 2%', store: 'Walmart', createdAt: new Date(now - 3600e3).toISOString(), completedAt: null, historyEntryId: null },
                { id: 'c2', name: 'Whole Wheat Bread', store: 'Walmart', createdAt: new Date(now - 3500e3).toISOString(), completedAt: null, historyEntryId: null },
                { id: 'c3', name: 'Eggs', store: 'Walmart', createdAt: new Date(now - 3400e3).toISOString(), completedAt: new Date(now - 2 * 3600e3).toISOString(), historyEntryId: 'h_eggs' },
                { id: 'c_old', name: 'Expired Checkoff', store: 'Walmart', createdAt: new Date(now - 30 * 3600e3).toISOString(), completedAt: new Date(now - 25 * 3600e3).toISOString(), historyEntryId: 'h_exp' },
                { id: 'c4', name: 'Paper Towels', store: 'Costco', createdAt: new Date(now - 3300e3).toISOString(), completedAt: null, historyEntryId: null },
                { id: 'c5', name: 'Olive Oil', store: 'Costco', createdAt: new Date(now - 3200e3).toISOString(), completedAt: null, historyEntryId: null },
                { id: 'c6', name: 'Bok Choy', store: 'T&T', createdAt: new Date(now - 3100e3).toISOString(), completedAt: null, historyEntryId: null },
                { id: 'c7', name: 'AA Batteries', store: 'Home Depot', createdAt: new Date(now - 3000e3).toISOString(), completedAt: null, historyEntryId: null },
              ];
              const history = [
                { id: 'h_eggs', name: 'Eggs', store: 'Walmart', purchasedAt: new Date(now - 2 * 3600e3).toISOString() },
                { id: 'h1', name: 'Milk 2%', store: 'Walmart', purchasedAt: new Date(now - 5 * day).toISOString() },
                { id: 'h2', name: 'Avocados', store: 'Costco', purchasedAt: new Date(now - 3 * day).toISOString() },
                { id: 'h3', name: 'Avocado Oil', store: 'Costco', purchasedAt: new Date(now - 14 * day).toISOString() },
                { id: 'h4', name: 'Paper Towels', store: 'Costco', purchasedAt: new Date(now - 18 * day).toISOString() },
                { id: 'h5', name: 'Jasmine Rice', store: 'T&T', purchasedAt: new Date(now - 4 * day).toISOString() },
                { id: 'h6', name: 'LED Light Bulbs', store: 'Home Depot', purchasedAt: new Date(now - 26 * day).toISOString() },
                { id: 'h7', name: 'Windshield Washer Fluid', store: 'Canadian Tire', purchasedAt: new Date(now - 35 * day).toISOString() },
                { id: 'h_old', name: 'Old Soap (7 months)', store: 'Walmart', purchasedAt: new Date(now - 215 * day).toISOString() },
              ];
              localStorage.setItem('grocery_current_list', JSON.stringify(current));
              localStorage.setItem('grocery_history', JSON.stringify(history));
            })()
            """
        )
        cdp.send("Page.reload")
        time.sleep(0.5)

        visible_items = cdp.evaluate(
            "Array.from(document.querySelectorAll('.item-label')).map(el => el.textContent)"
        )
        assert "Expired Checkoff" not in visible_items, "25h-old completed item should be pruned"
        assert "Eggs" in visible_items, "2h-old completed item should remain crossed out"

        recency_hints = cdp.evaluate(
            """
            Object.fromEntries(
              Array.from(document.querySelectorAll('.item-row')).map(row => [
                row.querySelector('.item-label')?.textContent,
                row.querySelector('.item-recency')?.textContent || null
              ])
            )
            """
        )
        assert recency_hints.get("Milk 2%") == "5d ago", f"Expected 5d ago, got {recency_hints}"
        assert recency_hints.get("Paper Towels") == "18d ago", f"Expected 18d ago, got {recency_hints}"

        section_titles = cdp.evaluate(
            "Array.from(document.querySelectorAll('.store-section .store-title')).map(el => el.textContent)"
        )
        assert section_titles[:4] == ["Walmart (2)", "Home Depot (1)", "T&T (1)", "Costco (2)"], \
            f"Unexpected section counts: {section_titles}"
        assert "Amazon" in section_titles, f"Empty sections should have no count: {section_titles}"

        shot2 = cdp.screenshot("02-current-list-populated.png")
        print(f"[PASS] 2. Populated Current List (24h strikethrough + 30d hints) -> {shot2.relative_to(ROOT_DIR)}")

        # Verify clicking anywhere on an item row (.item-content) opens inline edit
        edit_opened = cdp.evaluate(
            """
            (() => {
              const content = document.querySelector('.store-section[data-store="Walmart"] .item-row:not(.is-completed) .item-content');
              content.click();
              const editor = content.querySelector('.item-edit-input');
              const ok = Boolean(editor && editor.isContentEditable && editor.getAttribute('autocorrect') === 'on');
              if (editor) editor.blur();
              return ok;
            })()
            """
        )
        assert edit_opened, "Clicking item row should open contenteditable inline editor with autocorrect=on"

        # ------------------------------------------------------------------
        # 3. Inline entry + QuickType autocomplete from history
        # ------------------------------------------------------------------
        cdp.evaluate(
            """
            (() => {
              const input = document.querySelector('.inline-add-input[data-store="Costco"]');
              input.focus();
              input.textContent = 'Avo';
              input.dispatchEvent(new Event('input', { bubbles: true }));
            })()
            """
        )
        time.sleep(0.25)

        fab_hidden = cdp.evaluate(
            "document.body.classList.contains('is-editing') && getComputedStyle(document.getElementById('view-toggle')).pointerEvents === 'none'"
        )
        assert fab_hidden, "Floating toggle should hide while typing"

        suggestions = cdp.evaluate(
            "Array.from(document.querySelectorAll('.suggestion-pill')).map(el => el.textContent)"
        )
        assert suggestions == ["Avocados", "Avocado Oil"], f"Unexpected suggestions: {suggestions}"

        shot3 = cdp.screenshot("03-inline-autocomplete.png")
        print(f"[PASS] 3. Inline entry & QuickType autocomplete -> {shot3.relative_to(ROOT_DIR)}")

        # Commit suggestion via pointerdown and verify single add
        cdp.evaluate(
            "document.querySelector('.suggestion-pill').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }))"
        )
        time.sleep(0.2)
        costco_items = cdp.evaluate(
            "Array.from(document.querySelectorAll('.store-section[data-store=\"Costco\"] .item-label')).map(el => el.textContent)"
        )
        assert costco_items.count("Avocados") == 1, f"Expected Avocados once, got {costco_items}"
        assert "Avo" not in costco_items, "Partial query should not be added"

        # ------------------------------------------------------------------
        # 4. History tab (compact layout + 6-month pruning verification)
        # ------------------------------------------------------------------
        cdp.evaluate("document.getElementById('view-toggle').click()")
        time.sleep(0.7)

        history_names = cdp.evaluate(
            "Array.from(document.querySelectorAll('.history-item-name')).map(el => el.textContent)"
        )
        assert "Old Soap (7 months)" not in history_names, "7-month-old history item should be pruned"
        assert "Avocados" in history_names and "Windshield Washer Fluid" in history_names

        fab_visible = cdp.evaluate(
            "!document.body.classList.contains('is-editing') && getComputedStyle(document.getElementById('view-toggle')).opacity === '1'"
        )
        assert fab_visible, "Floating toggle should be visible again after editing ends"

        plus_btns = cdp.evaluate("document.querySelectorAll('.history-row .add-icon-btn, .history-row .add-pill-btn').length")
        assert plus_btns == 0, f"History rows should have no plus button, found {plus_btns}"

        group_titles = cdp.evaluate(
            "Array.from(document.querySelectorAll('.history-group-title')).map(el => el.textContent)"
        )
        assert len(group_titles) == len(set(group_titles)) >= 5, f"Expected one section per date, got {group_titles}"
        assert not any(t in ("This Week", "Last Month", "Earlier This Month") for t in group_titles), group_titles

        row_info = cdp.evaluate(
            """
            (() => {
              const info = document.querySelector('.history-row .history-item-info');
              return [info.textContent, getComputedStyle(info).whiteSpace];
            })()
            """
        )
        assert " - " in row_info[0] and row_info[1] == "nowrap", f"Expected single-line 'Name - Store' row, got {row_info}"

        # Swipe left on "Jasmine Rice" to reveal Delete (real pointer drag via CDP)
        rect = cdp.evaluate(
            """
            (() => {
              const row = Array.from(document.querySelectorAll('.history-row'))
                .find(r => r.querySelector('.history-item-name').textContent === 'Jasmine Rice');
              const b = row.getBoundingClientRect();
              return [b.left + b.width * 0.7, b.top + b.height / 2];
            })()
            """
        )
        sx, sy = rect
        cdp.send("Input.dispatchMouseEvent", {"type": "mousePressed", "x": sx, "y": sy, "button": "left", "buttons": 1, "clickCount": 1})
        for step in range(1, 11):
            cdp.send("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": sx - step * 14, "y": sy, "button": "left", "buttons": 1})
        cdp.send("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": sx - 140, "y": sy, "button": "left", "buttons": 0, "clickCount": 1})
        time.sleep(0.4)

        swipe_state = cdp.evaluate(
            """
            (() => {
              const row = document.querySelector('.history-row.is-open');
              if (!row) return null;
              return [row.querySelector('.history-item-name').textContent,
                      row.querySelector('.history-delete-btn').textContent,
                      getComputedStyle(row.querySelector('.history-delete-btn')).visibility];
            })()
            """
        )
        assert swipe_state == ["Jasmine Rice", "Delete", "visible"], f"Swipe left should reveal Delete, got {swipe_state}"

        shot4 = cdp.screenshot("04-history-tab.png")
        print(f"[PASS] 4. History tab (date sections, single-line rows, swipe-to-delete) -> {shot4.relative_to(ROOT_DIR)}")

        cdp.evaluate("document.querySelector('.history-row.is-open .history-delete-btn').click()")
        time.sleep(0.5)
        after_delete = cdp.evaluate(
            """
            [Array.from(document.querySelectorAll('.history-item-name')).map(el => el.textContent),
             JSON.parse(localStorage.getItem('grocery_history')).map(e => e.name)]
            """
        )
        assert "Jasmine Rice" not in after_delete[0], f"Deleted entry still shown: {after_delete[0]}"
        assert "Jasmine Rice" not in after_delete[1], f"Deleted entry still stored: {after_delete[1]}"
        assert "Avocados" in after_delete[0], "Other entries should remain"

        # Deleting a recently checked-off purchase also removes its crossed-out row from the main list
        cdp.evaluate(
            """
            (() => {
              const row = Array.from(document.querySelectorAll('.history-row'))
                .find(r => r.querySelector('.history-item-name').textContent === 'Eggs');
              row.classList.add('is-open');
              row.querySelector('.history-delete-btn').click();
              return true;
            })()
            """
        )
        time.sleep(0.5)
        eggs_left = cdp.evaluate(
            "JSON.parse(localStorage.getItem('grocery_current_list')).filter(i => i.name === 'Eggs').length"
        )
        assert eggs_left == 0, "Deleting a history entry should remove its linked crossed-out item"

        # ------------------------------------------------------------------
        # 5. History tab filtered by store
        # ------------------------------------------------------------------
        cdp.evaluate(
            "Array.from(document.querySelectorAll('.filter-chip')).find(el => el.textContent === 'Costco').click()"
        )
        time.sleep(0.2)

        filtered_names = cdp.evaluate(
            "Array.from(document.querySelectorAll('.history-item-name')).map(el => el.textContent)"
        )
        assert filtered_names == ["Avocados", "Avocado Oil", "Paper Towels"], f"Unexpected Costco history: {filtered_names}"

        shot5 = cdp.screenshot("05-history-filtered.png")
        print(f"[PASS] 5. History tab filtered by store -> {shot5.relative_to(ROOT_DIR)}")

        # Floating toggle switches back to the current list
        back = cdp.evaluate(
            """
            (() => {
              document.getElementById('view-toggle').click();
              return !document.getElementById('view-current').classList.contains('hidden')
                && document.getElementById('view-history').classList.contains('hidden')
                && !document.body.classList.contains('view-history');
            })()
            """
        )
        assert back, "Floating toggle should switch back to the current list"

        # ------------------------------------------------------------------
        # Console & exception check
        # ------------------------------------------------------------------
        assert not cdp.console_errors, f"Console errors detected: {cdp.console_errors}"
        assert not cdp.page_exceptions, f"Page exceptions detected: {cdp.page_exceptions}"
        print("\nAll 5 screenshot & E2E tests passed with 0 console errors!")

    finally:
        if cdp:
            cdp.close()
        chrome_proc.terminate()
        try:
            chrome_proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            chrome_proc.kill()
        server.shutdown()
        shutil.rmtree(user_data_dir, ignore_errors=True)


if __name__ == "__main__":
    try:
        run_tests()
    except Exception as exc:
        print(f"[FAIL] {exc}", file=sys.stderr)
        sys.exit(1)
