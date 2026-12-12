"""Loads the extension into headless Firefox and reads a made-up code sheet with OCR on the
extension's own page, to check that the manifest, the security policy and the bundled
tesseract files work together. Never opens Bandcamp.

Usage: python test/smoke.py [--firefox PATH]
"""
import argparse
import base64
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ADDON_ID = "ui-enhancements-bandcamp@lazercat619"
DEFAULT_FIREFOX = [r"C:\Program Files\Mozilla Firefox\firefox.exe", "/usr/bin/firefox"]

# Runs in the extension page: picks a made-up code sheet in the page's file box,
# and waits for the codes to appear in the list.
PAGE_SCRIPT = r"""
(async () => {
  const codes = ["hkmw-p7tc", "zxnv-r2ya", "wxyz-8723", "pqrs-ab34"];
  const canvas = new OffscreenCanvas(1000, 400);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, 1000, 400);
  ctx.fillStyle = "#000"; ctx.font = "bold 44px Arial, sans-serif";
  codes.forEach((c, i) => ctx.fillText(c, 40 + (i % 2) * 500, 120 + Math.floor(i / 2) * 180));
  const file = new File([await canvas.convertToBlob({ type: "image/png" })], "sheet.png", { type: "image/png" });
  const data = new DataTransfer();
  data.items.add(file);
  const input = document.getElementById("file");
  input.files = data.files;
  input.dispatchEvent(new Event("change"));
  const list = document.getElementById("codes");
  const status = document.getElementById("ocr-text");
  for (let i = 0; i < 120 && !/Found|No codes|Couldn't/.test(status.textContent); i++) {
    await new Promise((r) => setTimeout(r, 500));
  }
  return JSON.stringify({ codes, list: list.value.trim().split(/\s+/), status: status.textContent,
                          summary: document.getElementById("summary").textContent });
})()
"""


class BiDi:
    """The smallest WebDriver BiDi client that works: one socket, text frames only."""

    def __init__(self, port):
        self.sock = socket.create_connection(("127.0.0.1", port), timeout=120)
        key = base64.b64encode(os.urandom(16)).decode()
        self.sock.sendall((f"GET /session HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nUpgrade: websocket\r\n"
                           f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
        response = b""
        while b"\r\n\r\n" not in response:
            response += self.sock.recv(1)
        if b" 101 " not in response.split(b"\r\n")[0]:
            raise RuntimeError(response.decode(errors="replace"))
        self.next_id = 1

    def _recv_exact(self, n):
        data = b""
        while len(data) < n:
            chunk = self.sock.recv(n - len(data))
            if not chunk:
                raise ConnectionError("closed")
            data += chunk
        return data

    def _recv(self):
        message = b""
        while True:
            head = self._recv_exact(2)
            length = head[1] & 0x7F
            if length == 126:
                length = int.from_bytes(self._recv_exact(2), "big")
            elif length == 127:
                length = int.from_bytes(self._recv_exact(8), "big")
            message += self._recv_exact(length)
            if head[0] & 0x80:
                return json.loads(message)

    def send(self, method, params):
        msg_id = self.next_id
        self.next_id += 1
        payload = json.dumps({"id": msg_id, "method": method, "params": params}).encode()
        mask = os.urandom(4)
        n = len(payload)
        header = bytes([0x81]) + (bytes([0x80 | n]) if n < 126 else bytes([0x80 | 126]) + n.to_bytes(2, "big")
                                  if n < 65536 else bytes([0x80 | 127]) + n.to_bytes(8, "big"))
        self.sock.sendall(header + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(payload)))
        while True:
            reply = self._recv()
            if reply.get("id") == msg_id:
                if reply.get("type") == "error":
                    raise RuntimeError(f"{method}: {reply.get('error')}: {reply.get('message')}")
                return reply["result"]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--firefox")
    args = parser.parse_args()
    firefox = args.firefox or next((p for p in DEFAULT_FIREFOX if os.path.exists(p)), None) or shutil.which("firefox")
    if not firefox:
        sys.exit("Firefox not found; pass --firefox PATH")

    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    ext_uuid = str(uuid.uuid4())
    profile = tempfile.mkdtemp(prefix="bcui-smoke-")
    Path(profile, "user.js").write_text(
        f'user_pref("extensions.webextensions.uuids", {json.dumps(json.dumps({ADDON_ID: ext_uuid}))});\n')
    proc = subprocess.Popen([firefox, "-headless", "-no-remote", "-new-instance", "-profile", profile,
                             f"--remote-debugging-port={port}"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                            env={**os.environ, "MOZ_REMOTE_ALLOW_SYSTEM_ACCESS": "1"})
    try:
        for _ in range(60):
            try:
                bidi = BiDi(port)
                break
            except OSError:
                time.sleep(0.5)
        else:
            sys.exit("Couldn't connect to Firefox")
        subprocess.run(["node", str(ROOT / "scripts" / "build.mjs"), "--target", "firefox"], check=True, stdout=subprocess.DEVNULL)
        bidi.send("session.new", {"capabilities": {}})
        bidi.send("webExtension.install", {"extensionData": {"type": "path", "path": str(ROOT / "dist" / "firefox")}})
        # Web content may not open extension pages, so open the tab from the browser window itself.
        app_url = f"moz-extension://{ext_uuid}/app/code_tester.html"
        chrome = bidi.send("browsingContext.getTree", {"moz:scope": "chrome"})["contexts"][0]["context"]
        bidi.send("script.evaluate", {"target": {"context": chrome}, "awaitPromise": False, "expression":
                  f"gBrowser.selectedTab = gBrowser.addTab({json.dumps(app_url)}, "
                  "{triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal()})"})
        context = None
        for _ in range(60):
            tree = bidi.send("browsingContext.getTree", {})["contexts"]
            context = next((c["context"] for c in tree if c["url"] == app_url), None)
            if context:
                break
            time.sleep(0.5)
        if not context:
            sys.exit("FAIL: the extension page didn't open")
        time.sleep(1)
        result = bidi.send("script.evaluate", {"expression": PAGE_SCRIPT, "target": {"context": context},
                                               "awaitPromise": True})
        if result.get("type") == "exception":
            sys.exit(f"FAIL: {result['exceptionDetails'].get('text')}")
        out = json.loads(result["result"]["value"])
        print(json.dumps(out))
        ok = sorted(out["list"]) == sorted(out["codes"])
        print("OK: the extension page loads and reads codes" if ok else "FAIL")
        sys.exit(0 if ok else 1)
    finally:
        proc.kill()
        proc.wait()
        shutil.rmtree(profile, ignore_errors=True)


if __name__ == "__main__":
    main()
