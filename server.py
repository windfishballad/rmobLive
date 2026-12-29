#!/usr/bin/env python3
"""Shows the games written by cutechess (-livepgnout) in a web browser.

Usage: server.py [-p PORT] [--pgn FILES] [--leela FILE] [FOLDER]    (default: port 8000, home folder)

Every *live*.json file in the folder can be watched. Only this computer can
connect: use the port forwarding of VS Code or "ssh -L 8000:localhost:8000".
"""
import argparse
import glob
import json
import os
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import leela
import pgn

HERE = Path(__file__).resolve().parent
PAGES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/leela": ("leela.html", "text/html; charset=utf-8"),
    "/leela.js": ("leela.js", "text/javascript; charset=utf-8"),
    "/chess.js": ("chess.js", "text/javascript; charset=utf-8"),
    "/view.js": ("view.js", "text/javascript; charset=utf-8"),
    "/pieces.svg": ("pieces.svg", "image/svg+xml; charset=utf-8"),
}
KEYS = ("m", "from", "to", "fen", "book", "d", "sd", "mt", "tl", "s", "n",
        "tb", "rtb", "wv", "rem", "acc", "rmob")
cache = {}
lock = threading.Lock()


def games(folder):
    """Names of the live files, the last written first"""
    found = []
    for path in folder.glob("*live*.json"):
        try:
            found.append((path.stat().st_mtime, path.name))
        except OSError:
            pass
    return [name for _, name in sorted(found, reverse=True)]


def shorten(data):
    """The moves without the positions of the variations"""
    moves = []
    for move in data.get("Moves", []):
        short = {k: move[k] for k in KEYS if k in move}
        short["pv"] = (move.get("pv") or {}).get("San", "")
        moves.append(short)
    return moves


def load(path):
    """The game without the positions of the variations, or None"""
    for _ in range(5):
        try:
            stat = path.stat()
            stamp = (stat.st_mtime_ns, stat.st_size)
            with lock:
                if path in cache and cache[path][0] == stamp:
                    return cache[path][1]
            data = json.loads(path.read_text(encoding="utf-8"))
            game = {"name": path.name, "mtime": stat.st_mtime,
                    "headers": data.get("Headers", {}), "moves": shorten(data)}
            with lock:
                cache[path] = (stamp, game)
            return game
        except (OSError, ValueError):
            time.sleep(0.05)  # cutechess is writing it
    return None


def finished(patterns):
    """{name: path} of the PGN files, the last written first"""
    found = {}
    for pattern in patterns:
        for name in glob.glob(os.path.expanduser(pattern), recursive=True):
            path = Path(name).resolve()
            try:
                if path.is_file():
                    found[path] = path.stat().st_mtime
            except OSError:
                pass
    return {str(path): path for path in sorted(found, key=found.get, reverse=True)}


def archive(path):
    """(stamp, text, games) of a PGN file"""
    stat = path.stat()
    stamp = f"{stat.st_mtime_ns}-{stat.st_size}"
    with lock:
        if path in cache and cache[path][0] == stamp:
            return cache[path]
    text = path.read_bytes().decode("utf-8", "replace").replace("\r\n", "\n")
    entry = (stamp, text, pgn.index(text))
    with lock:
        cache[path] = entry
    return entry


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def reply(self, code, body, kind="application/json"):
        if not isinstance(body, bytes):
            body = json.dumps(body, separators=(",", ":")).encode()
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        # Other web sites must not read the games through the browser
        host = re.sub(r":\d+$", "", self.headers.get("Host", ""))
        if host not in ("localhost", "127.0.0.1"):
            return self.reply(403, {"error": "use localhost"})

        url = urlsplit(self.path)
        if url.path in PAGES:
            name, kind = PAGES[url.path]
            return self.reply(200, (HERE / name).read_bytes(), kind)
        query = parse_qs(url.query)
        if url.path in ("/finished", "/finished-game"):
            return self.finished(url.path, query)
        if url.path == "/leela-data":
            value = lambda name: query.get(name, [""])[0]
            answer = self.server.search.get(value("key"), value("seq"))
            answer["tcec"] = self.server.tcec.get(value("have"))
            return self.reply(200, answer)
        if url.path != "/game":
            return self.reply(404, {"error": "not found"})

        names = games(self.server.folder)
        name = query.get("name", [""])[0] or (names[0] if names else "")
        if name not in names:
            return self.reply(200, {"names": names})
        game = load(self.server.folder / name)
        if game is None:
            return self.reply(503, {"error": "file not readable"})
        answer = {"names": names, "name": name,
                  "age": max(0, time.time() - game["mtime"])}
        if query.get("have", [""])[0] != repr(game["mtime"]) + name:
            answer["game"] = game
            answer["have"] = repr(game["mtime"]) + name
        self.reply(200, answer)

    def finished(self, path, query):
        """The list of the finished games, or one of them"""
        files = finished(self.server.pgn)
        name = query.get("file", [""])[0] or next(iter(files), "")
        if name not in files:
            return self.reply(200, {"files": list(files), "file": "", "stamp": "", "games": []})
        try:
            stamp, text, found = archive(files[name])
            if path == "/finished":
                answer = {"files": list(files), "file": name, "stamp": stamp}
                if query.get("have", [""])[0] != stamp:
                    answer["games"] = [headers for _, _, headers in found]
                return self.reply(200, answer)
            number = int(query.get("number", [""])[0])
            if not 1 <= number <= len(found):
                return self.reply(404, {"error": "This game is not in the file"})
            start, end, headers = found[number - 1]
            moves = pgn.moves(text[start:end].split("\n\n", 1)[-1], headers.get("FEN", ""))
        except (OSError, ValueError) as e:
            return self.reply(200, {"error": str(e)})
        self.reply(200, {"name": f"{name}#{number}", "headers": headers, "moves": moves})

    def log_message(self, *args):
        pass


def main():
    parser = argparse.ArgumentParser(description="Shows live cutechess games")
    parser.add_argument("-p", "--port", type=int, default=8000)
    parser.add_argument("--pgn", action="append", default=[], help="PGN files with the finished games, can be a pattern between quotes")
    parser.add_argument("--leela", type=Path, default=Path.home() / "leela-feed/lc0-bt6.json",
                        help="file with the search of the kibitzing Leela, for the page /leela")
    parser.add_argument("folder", nargs="?", type=Path, default=Path.home())
    args = parser.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    server.daemon_threads = True
    server.folder = args.folder
    server.pgn = args.pgn
    server.search = leela.Search(args.leela)
    server.tcec = leela.Tcec(shorten)
    print(f"Open http://localhost:{args.port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
