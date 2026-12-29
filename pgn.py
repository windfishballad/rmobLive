"""Reads the finished games in the PGN files of cutechess (-pgnout), for the web page."""
import re

import position

HEADER = re.compile(r'^\[(\w+) "(.*)"\]\s*$', re.M)
TOKEN = re.compile(r"\{([^}]*)\}|;[^\n]*|(\()|(\))|\$\d+|(1-0|0-1|1/2-1/2|\*)|\d+\.+|([^\s{}();$]+)")
SAN = re.compile(r"([KQRBN]?)([a-h]?)([1-8]?)x?([a-h][1-8])(?:=?([QRBN]))?[+#]*[!?]*")
KEYS = ("d", "sd", "mt", "tl", "s", "n", "tb", "rtb", "wv", "pv", "acc", "rmob")
START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
CORNERS = {0: "Q", 4: "KQ", 7: "K", 56: "q", 60: "kq", 63: "k"}  # what a move from or to there loses


class BadGame(ValueError):
    pass


def index(text):
    """[(start, end, headers)] of the games of a file"""
    starts = [m.start() for m in re.finditer(r"^\[Event ", text, re.M)]
    found = []
    for start, end in zip(starts, starts[1:] + [len(text)]):
        moves = re.search(r"^(?!\[)\s*\S", text[start:end], re.M)
        head = text[start:start + moves.start()] if moves else text[start:end]
        found.append((start, end, {k: v.replace('\\"', '"').replace("\\\\", "\\") for k, v in HEADER.findall(head)}))
    return found


def find(pos, san):
    """The legal move written so"""
    m = SAN.fullmatch(san)
    if not m:
        raise BadGame(f"Move not understood: {san[:20]}")
    kind, file, rank, target, promotion = m.groups()
    target = "abcdefgh".index(target[0]) + 8 * (int(target[1]) - 1)
    found = [o for o in pos.moves() if o[1] == target and pos.board[o[0]].upper() == (kind or "P")
             and o[2] == (promotion or "")
             and (not file or position.name(o[0])[0] == file) and (not rank or position.name(o[0])[1] == rank)]
    if len(found) != 1:
        raise BadGame(f"Move not possible: {san[:20]}")
    return found[0]


def castle(pos, long):
    king = 4 if pos.white else 60
    rook, to, rook_to = (king - 4, king - 2, king - 1) if long else (king + 3, king + 2, king + 1)
    letters = "KR" if pos.white else "kr"
    if pos.board[king] != letters[0] or pos.board[rook] != letters[1]:
        raise BadGame("Castling not possible")
    board = pos.board[:]
    board[king] = board[rook] = ""
    board[to], board[rook_to] = letters
    return king, to, position.Position(board, not pos.white)


def moves(text, fen=""):
    """The moves with the positions, in the form of the live files"""
    fields = (fen or START).split()
    fields += ["w", "-", "-", "0", "1"][len(fields) - 1:]
    try:
        pos = position.Position.parse(f"{fields[0]} {fields[1]} - {fields[3]}")
        rights, clock, number = fields[2], int(fields[4]), int(fields[5])
    except ValueError as e:
        raise BadGame(f"Starting position not understood: {e}")
    found, depth = [], 0
    for comment, opened, closed, result, san in TOKEN.findall(text):
        if opened or closed:
            depth += 1 if opened else -1
        elif depth:
            continue
        elif result:
            break
        elif comment and found:
            values = dict(re.findall(r"(\w+)=([^,]*)", comment))
            found[-1].update((k, values[k]) for k in KEYS if k in values)
            found[-1]["book"] = re.match(r"\s*book\b", comment) is not None
        elif san:
            reset = False
            if re.match("O-O|0-0", san):
                origin, target, child = castle(pos, re.match("O-O-O|0-0-0", san) is not None)
            else:
                move = find(pos, san)
                origin, target = move[:2]
                # Like cutechess, which also starts again when a rook loses the right to castle
                reset = pos.is_reset(move) or (pos.board[origin] in "Rr" and CORNERS.get(origin, "?") in rights)
                child = pos.after(move)
            lost = CORNERS.get(origin, "") + CORNERS.get(target, "")
            rights = "".join(c for c in rights if c not in lost) or "-"
            clock = 0 if reset else clock + 1
            number += not pos.white
            pos = child
            board, side, _, ep, _, _ = pos.fen().split()
            found.append({"m": san, "from": position.name(origin), "to": position.name(target), "book": False, "pv": "",
                          "fen": f"{board} {side} {rights} {ep} {clock} {number}"})
    return found
