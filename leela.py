"""What the kibitzing Leela of TCEC sees, for the page /leela.

- Her search comes from a file which is rewritten at every update: visits, policy, value and line of each move.
- The game, and the evaluations of both kibitzers during it, are public files of the TCEC site.
  They are only downloaded while somebody watches the page.
"""
import email.utils
import gzip
import json
import threading
import time
import urllib.error
import urllib.request
from collections import OrderedDict

SITE = "https://tcec-chess.com/"
FILES = {"live.json": 2, "data.json": 3, "data1.json": 3, "liveeval.json": 10, "liveeval1.json": 10}  # seconds between two checks
KEPT = 1000      # positions remembered
POINTS = 240     # updates remembered for each position
TOP = 8          # moves remembered in each update


def key(fen):
    """The same for every program: they write the castling rights and en passant differently"""
    fields = fen.split()
    return " ".join((fields[0], fields[1], fields[5] if len(fields) > 5 else "1"))


def update(entry, data, points=POINTS):
    """Adds an update to what is known of its position (None if it is new)"""
    total = sum(m["N"] for m in data["moves"]) or 1
    moves = sorted(data["moves"], key=lambda m: -m["N"])
    point = [data["time"], data["nodes"], data.get("root", {}).get("Q"),
             {m["move"]: round(m["N"] / total, 4) for m in moves[:TOP]}]
    if entry is None or entry["series"][-1][0] > data["time"]:   # new position, or a new search of it
        entry = {"series": []}
    series = entry["series"]
    series.append(point)
    if len(series) > points:       # keep the whole search, with half of the points
        del series[1:-1:2]
    return entry


class Search:
    """Follows the file of Leela and remembers the searches"""

    def __init__(self, path):
        self.path, self.lock = path, threading.Lock()
        self.found, self.last, self.stamp = OrderedDict(), None, None
        threading.Thread(target=self.follow, daemon=True).start()

    def follow(self):
        while True:
            try:
                self.read()
            except (OSError, ValueError, KeyError, TypeError, IndexError, AttributeError):
                pass     # not there, or not understood: the next one may be good
            time.sleep(0.2)

    def read(self):
        stat = self.path.stat()
        stamp = (stat.st_mtime_ns, stat.st_ino)
        if stamp == self.stamp:
            return
        self.stamp = stamp
        self.add(json.loads(self.path.read_text(encoding="utf-8")), stat.st_mtime)

    def add(self, data, when):
        name = key(data["fen"])
        with self.lock:
            entry = update(self.found.get(name), data)
            self.found.pop(name, None)
            entry.update(data=data, when=when)
            self.found[name] = entry
            self.last = name
            while len(self.found) > KEPT:
                self.found.popitem(last=False)

    def get(self, name, have):
        with self.lock:
            last = self.found.get(self.last)
            answer = {"live": last and {"fen": last["data"]["fen"], "age": max(0, time.time() - last["when"])}}
            entry = self.found.get(name) if name else last
            if entry:
                answer["seq"] = entry["data"].get("seq")
                if str(answer["seq"]) != have:
                    answer["search"] = dict(entry["data"], series=list(entry["series"]))
            return answer


class Tcec:
    """The files of the TCEC site"""

    def __init__(self, shorten):
        self.shorten, self.lock = shorten, threading.Lock()
        self.data, self.modified, self.due = {}, {}, dict.fromkeys(FILES, 0)
        self.version, self.moved, self.good, self.asked = 0, 0, 0, 0
        self.wake = threading.Event()
        threading.Thread(target=self.follow, daemon=True).start()

    def follow(self):
        while True:
            if time.time() - self.asked > 15:
                self.wake.clear()
                self.wake.wait()
            for name, pause in FILES.items():
                if time.time() >= self.due[name]:
                    try:
                        self.fetch(name)
                    except (OSError, ValueError, KeyError, TypeError, AttributeError, EOFError):
                        pause = max(pause, 10)
                    self.due[name] = time.time() + pause
            time.sleep(0.3)

    def fetch(self, name):
        headers = {"Accept-Encoding": "gzip", "User-Agent": "Mozilla/5.0 (chess viewer)"}
        if name in self.modified:
            headers["If-Modified-Since"] = self.modified[name]
        try:
            with urllib.request.urlopen(urllib.request.Request(SITE + name, headers=headers), timeout=8) as r:
                body, answer = r.read(), r.headers
        except urllib.error.HTTPError as e:
            e.close()
            if e.code != 304:
                raise
            self.good = time.time()
            return
        if answer.get("Content-Encoding") == "gzip":
            body = gzip.decompress(body)
        data = json.loads(body)
        if name == "live.json":
            data = {"headers": data.get("Headers", {}), "moves": self.shorten(data)}
        elif name.startswith("liveeval"):
            data = {"desc": data.get("desc"), "moves": data.get("moves") or []}
        with self.lock:
            self.data[name] = data
            self.good = time.time()
            if name not in ("data.json", "data1.json"):
                self.version += 1
            if name == "live.json":
                try:                      # both dates are from their clock
                    dates = [email.utils.parsedate_to_datetime(answer[k]) for k in ("Date", "Last-Modified")]
                    age = max(0, (dates[0] - dates[1]).total_seconds())
                except (TypeError, ValueError):
                    age = 0
                self.moved = time.time() - age
            if answer.get("Last-Modified"):
                self.modified[name] = answer["Last-Modified"]

    def get(self, have):
        self.asked = time.time()
        self.wake.set()
        with self.lock:
            answer = {"version": self.version, "age": max(0, time.time() - self.moved),
                      "silent": time.time() - self.good if self.good else None, "now": [self.data.get("data.json"), self.data.get("data1.json")]}
            if str(self.version) != have and "live.json" in self.data:
                answer["game"] = self.data["live.json"]
                answer["evals"] = [self.data.get("liveeval.json"), self.data.get("liveeval1.json")]
            return answer
