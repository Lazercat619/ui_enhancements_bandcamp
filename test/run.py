"""Runs test/index.html in headless Firefox and prints the results.

Usage: python test/run.py [--firefox PATH] [--show]

Serves the repository on localhost, opens the test page in a throwaway Firefox profile,
and waits for the page to post its results. Images in temp/ (not committed) are read too,
and the codes found in them are printed for a person to compare.
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SAMPLE_TYPES = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"}
DEFAULT_FIREFOX = [
    r"C:\Program Files\Mozilla Firefox\firefox.exe",
    "/Applications/Firefox.app/Contents/MacOS/firefox",
    "/usr/bin/firefox",
]


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".wasm": "application/wasm"}
    result = None
    done = threading.Event()

    def do_GET(self):
        if self.path == "/__samples":
            folder = ROOT / "temp"
            names = sorted(p.name for p in folder.iterdir() if p.suffix.lower() in SAMPLE_TYPES) if folder.is_dir() else []
            return self._json(names)
        return super().do_GET()

    def do_POST(self):
        if self.path != "/__result":
            self.send_error(404)
            return
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        Handler.result = json.loads(body)
        self._json({"ok": True})
        Handler.done.set()

    def _json(self, value):
        data = json.dumps(value).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--firefox", help="path to the Firefox executable")
    parser.add_argument("--show", action="store_true", help="print the full OCR text of each sample")
    parser.add_argument("--timeout", type=int, default=300)
    parser.add_argument("--page", default="test/index.html", help="page to run, relative to the repository")
    args = parser.parse_args()

    firefox = args.firefox or next((p for p in DEFAULT_FIREFOX if os.path.exists(p)), None) or shutil.which("firefox")
    if not firefox:
        sys.exit("Firefox not found; pass --firefox PATH")

    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_port}/{args.page}"

    profile = tempfile.mkdtemp(prefix="codesifter-test-")
    proc = subprocess.Popen(
        [firefox, "-headless", "-no-remote", "-new-instance", "-profile", profile, url],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    try:
        if not Handler.done.wait(args.timeout):
            sys.exit(f"No result within {args.timeout} s. Open {url} in Firefox to see what happened.")
    finally:
        proc.kill()
        proc.wait()
        server.shutdown()
        shutil.rmtree(profile, ignore_errors=True)

    result = Handler.result
    if "report" in result:  # free-form output from another page
        print(result["report"])
        return
    for sample in result["samples"]:
        if "error" in sample:
            print(f"\n{sample['name']}: ERROR {sample['error']}")
            continue
        print(f"\n{sample['name']} ({sample['ms']} ms): {len(sample['codes'])} codes")
        print("  " + " ".join(sample["codes"]))
        if sample["flagged"]:
            print("  look-alikes: " + " ".join(sample["flagged"]))
        if args.show:
            print("  --- text ---\n  " + sample["text"].replace("\n", "\n  "))
    print(f"\n{result['passed']} passed, {len(result['failed'])} failed")
    for failure in result["failed"]:
        print(f"  FAIL {failure}")
    sys.exit(1 if result["failed"] else 0)


if __name__ == "__main__":
    main()
