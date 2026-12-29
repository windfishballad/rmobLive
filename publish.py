#!/usr/bin/env python3
"""Makes the page of Leela for a web server which only hands out files.

Usage: publish.py FEED FOLDER [--site ADDRESS]

FEED is the file with the search of Leela, rewritten at every update. FOLDER gets everything the page needs:
  index.html leela.js chess.js pieces.svg   the page
  now.json                                  the search of the position which is played now
  past.json                                 {"game": name, "positions": {position: file}} of this game
  p-GAME-PLY.json                           the last numbers of a past position: such a file never changes
Files are written beside (name.tmp) and renamed. Started again, it goes on with the files in the folder.
ADDRESS is where the page finds live.json, data.json... of TCEC, "../" if not given.

Only the fields named here are published. It needs Python 3.8 and leela.py, nothing else.
"""
import argparse
import html
import json
import math
import os
import re
import time
from pathlib import Path

import leela

HERE = Path(__file__).resolve().parent
PAUSE = 1.0      # seconds between two versions of now.json, at least
POINTS = 60      # updates kept for the chart of each position
NUMBERS = {"N", "P", "WL", "D", "M", "Q", "U", "V", "rank"}
MOVE = re.compile(r"[a-h][1-8][a-h][1-8][qrbnQRBN]?")
FEN = re.compile(r"[1-8pnbrqkPNBRQK/]{15,80} [wb] [A-Ha-hKQkq-]{1,4} (-|[a-h][36]) \d{1,4} \d{1,4}")
SAN = re.compile(r"[A-Za-z0-9+#=-]{2,10}")
PAST = re.compile(r"p-(g\d+)-\d+\.json(\.tmp)?")


def is_number(x):
    return type(x) in (int, float) and math.isfinite(x)


def text(pattern, x):
    if not isinstance(x, str) or not pattern.fullmatch(x):
        raise ValueError("unexpected text")
    return x


def numbers(data, names=NUMBERS):
    return {k: data[k] for k in names if is_number(data.get(k))}


def clean_move(move):
    found = {"move": text(MOVE, move["move"]), **numbers(move)}
    found["N"] = move["N"] if is_number(move["N"]) else 0
    wdl = move.get("wdl")
    if isinstance(wdl, list) and len(wdl) == 3 and all(map(is_number, wdl)):
        found["wdl"] = wdl
    if move.get("pv"):
        found["pv"] = [text(MOVE, m) for m in move["pv"][:20]]
    return found


def clean(data):
    """Only what is made to be published"""
    found = {"fen": text(FEN, data["fen"]), "time": 0, "nodes": 0,
             **numbers(data, ("seq", "time", "nodes", "nps", "tbhits", "depth", "seldepth")),
             "root": numbers(data.get("root") or {}), "moves": [clean_move(m) for m in data["moves"]]}
    last = data.get("last")
    if last:
        found["last"] = {"san": text(SAN, last["san"]), "after": text(FEN, last["after"]),
                         "moves": [{"san": text(SAN, m["san"]), **numbers(m)} for m in last["moves"][:5]],
                         "total": sum(m["N"] for m in last["moves"] if is_number(m["N"]))}
    return found


def ply(fen):
    fields = fen.split()
    return 2 * int(fields[5]) + (fields[1] == "b")


def men(fen):
    return sum(c.isalpha() for c in fen.split()[0])


def same_game(old, new):
    """Can the position new come after old?"""
    if ply(new) == ply(old):
        return leela.key(new) == leela.key(old)
    return ply(new) > ply(old) and men(new) <= men(old)


class Publisher:
    def __init__(self, folder, clock=time.time):
        self.folder, self.clock = folder, clock
        self.now, self.game, self.positions = None, "", {}
        folder.mkdir(parents=True, exist_ok=True)
        try:
            past, now = (json.loads((folder / n).read_text(encoding="utf-8")) for n in ("past.json", "now.json"))
            ply(now["fen"]), now["series"][-1][0]
            if past["game"] == now["game"]:
                self.now, self.game, self.positions = now, past["game"], dict(past["positions"])
        except (OSError, ValueError, KeyError, TypeError, IndexError):
            pass         # nothing yet, or not complete: start again

    def write(self, name, data):
        beside = self.folder / (name + ".tmp")
        beside.write_text(data if isinstance(data, str) else json.dumps(data, separators=(",", ":")), encoding="utf-8")
        beside.chmod(0o644)
        os.replace(beside, self.folder / name)

    def page(self, site):
        for name in ("leela.js", "chess.js", "pieces.svg"):
            self.write(name, (HERE / name).read_text(encoding="utf-8"))
        page = (HERE / "leela.html").read_text(encoding="utf-8")
        pieces = '<div id="pieces" hidden></div>'
        assert page.count("<body>") == page.count(pieces) == page.count("<title>") == 1
        page = page.replace("<body>", f'<body data-site="{html.escape(site)}">')
        # Fewer requests one after the other: the pieces are in the page, and both scripts are asked for at once
        page = page.replace(pieces, pieces.replace("</div>", (HERE / "pieces.svg").read_text(encoding="utf-8") + "</div>"))
        page = page.replace("<title>", "".join(f'<link rel="preload" href="{name}" as="script">\n' for name in ("leela.js", "chess.js")) + "<title>")
        self.write("index.html", page)

    def add(self, data):
        """A new update of Leela"""
        data = clean(data)
        old = self.now
        if old and not same_game(old["fen"], data["fen"]):
            old = None
        if old is None:
            self.start_game()
        elif leela.key(old["fen"]) != leela.key(data["fen"]):
            self.keep(old)
            old = None
        entry = leela.update({"series": old["series"]} if old else None, data, POINTS)
        self.now = {"game": self.game, **data, "series": entry["series"]}

    def start_game(self):
        before, stamp = self.game, int(self.clock())
        if before:
            stamp = max(stamp, int(before[1:]) + 1)
        self.game, self.positions = f"g{stamp}", {}
        self.write("past.json", {"game": self.game, "positions": {}})
        for path in self.folder.iterdir():        # the last game stays, somebody may be looking at it
            m = PAST.fullmatch(path.name)
            if m and m[1] not in (before, self.game):
                path.unlink()

    def keep(self, entry):
        name = f"p-{self.game}-{ply(entry['fen'])}.json"
        self.write(name, entry)
        self.positions[leela.key(entry["fen"])] = name
        self.write("past.json", {"game": self.game, "positions": self.positions})

    def flush(self):
        self.write("now.json", self.now)


def main():
    parser = argparse.ArgumentParser(description="Makes the page of Leela for a web server")
    parser.add_argument("feed", type=Path)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--site", default="../", help="where the page finds live.json and the other files of TCEC")
    args = parser.parse_args()
    publisher = Publisher(args.folder)
    publisher.page(args.site)
    stamp, written, waiting, told = None, 0, False, ""
    while True:
        try:
            stat = args.feed.stat()
            if (stat.st_mtime_ns, stat.st_ino) != stamp:
                stamp = (stat.st_mtime_ns, stat.st_ino)
                publisher.add(json.loads(args.feed.read_text(encoding="utf-8")))
                waiting = True
            if waiting and time.monotonic() - written >= PAUSE:
                publisher.flush()
                written, waiting = time.monotonic(), False
            told = ""
        except (OSError, ValueError, KeyError, TypeError, IndexError, AttributeError) as e:
            if type(e).__name__ != told:          # once for each problem, the next update may be good
                told = type(e).__name__
                print(time.strftime("%F %T"), "update not used:", told, e, flush=True)
        time.sleep(0.1)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
