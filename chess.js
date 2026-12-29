"use strict";
const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

// ---- Chess: only what is needed to count the legal moves ----
function parseFen(fen) {
  const [rows, side, castling, ep, clock] = fen.split(" ");
  const board = [];                          // a8 = 0, h1 = 63
  for (const c of rows.replace(/\//g, ""))
    if (c >= "1" && c <= "8") for (let i = 0; i < +c; i++) board.push("");
    else board.push(c);
  return { board, white: side !== "b", castling: castling || "-", ep: ep || "-", clock: +clock || 0 };
}
const isWhite = p => p !== "" && p < "a";
const own = (p, white) => p !== "" && isWhite(p) === white;
const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const ROOK = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const BISHOP = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const KING = ROOK.concat(BISHOP);
function at(sq, dx, dy) {
  const x = (sq & 7) + dx, y = (sq >> 3) + dy;
  return x >= 0 && x < 8 && y >= 0 && y < 8 ? y * 8 + x : -1;
}
function attacked(b, sq, byWhite) {
  const is = (s, t) => s >= 0 && own(b[s], byWhite) && t.includes(b[s].toUpperCase());
  for (const [x, y] of KNIGHT) if (is(at(sq, x, y), "N")) return true;
  for (const [x, y] of KING) if (is(at(sq, x, y), "K")) return true;
  for (const x of [-1, 1]) if (is(at(sq, x, byWhite ? 1 : -1), "P")) return true;
  for (const [dirs, types] of [[ROOK, "RQ"], [BISHOP, "BQ"]])
    for (const [x, y] of dirs)
      for (let s = at(sq, x, y); s >= 0; s = at(s, x, y))
        if (b[s] !== "") { if (is(s, types)) return true; break; }
  return false;
}
// Legal moves without the en passant captures, as in the tablebases
function mobility(pos) {
  const { board: b, white } = pos;
  const king = b.indexOf(white ? "K" : "k");
  const check = attacked(b, king, !white);
  let count = 0;
  const test = (from, to, n = 1) => {
    const c = b.slice(); c[to] = c[from]; c[from] = "";
    if (!attacked(c, from === king ? to : king, !white)) count += n;
  };
  for (let s = 0; s < 64; s++) {
    if (!own(b[s], white)) continue;
    const type = b[s].toUpperCase();
    if (type === "P") {
      const up = white ? -1 : 1, one = at(s, 0, up);
      const n = one >= 0 && (one < 8 || one >= 56) ? 4 : 1;
      if (one >= 0 && b[one] === "") {
        test(s, one, n);
        const two = at(s, 0, 2 * up);
        if ((s >> 3) === (white ? 6 : 1) && b[two] === "") test(s, two);
      }
      for (const x of [-1, 1]) {
        const t = at(s, x, up);
        if (t >= 0 && own(b[t], !white)) test(s, t, n);
      }
      continue;
    }
    const slide = type === "Q" || type === "R" || type === "B";
    const dirs = type === "N" ? KNIGHT : type === "R" ? ROOK : type === "B" ? BISHOP : KING;
    for (const [x, y] of dirs)
      for (let t = at(s, x, y); t >= 0; t = slide ? at(t, x, y) : -1) {
        if (own(b[t], white)) break;
        test(s, t);
        if (b[t] !== "") break;
      }
  }
  if (!check) {
    const row = white ? 56 : 0, free = l => l.every(x => b[row + x] === "");
    const safe = l => l.every(x => !attacked(b, row + x, !white));
    if (pos.castling.includes(white ? "K" : "k") && free([5, 6]) && safe([5, 6])) count++;
    if (pos.castling.includes(white ? "Q" : "q") && free([1, 2, 3]) && safe([2, 3])) count++;
  }
  return { count, check };
}
// Best mobility since the last capture or pawn move, from White's side
function accruals(fens) {
  let best = 0;
  return fens.map(fen => {
    const pos = parseFen(fen), { count, check } = mobility(pos);
    if (pos.clock === 0) best = 0;
    const score = count > 0 && count < 64 ? 127 - 2 * count - (check ? 0 : 1) : 0;
    if (score > Math.abs(best)) best = pos.white ? -score : score;
    return { score: best, count, check };
  });
}
const gString = s => s === 0 ? "–" : (s < 0 ? "-" : "") + "g" + ((127 - Math.abs(s)) / 2).toFixed(1);

// ---- Moves of the engines ("e2e4") written for people ----
const toSquare = name => (8 - +name[1]) * 8 + name.charCodeAt(0) - 97;
const toName = s => "abcdefgh"[s & 7] + (8 - (s >> 3));
// Castling is the king taking its own rook, or moving two squares or more
function isCastling(pos, from, to) {
  const p = pos.board[from];
  return p.toUpperCase() === "K" && (from >> 3) === (to >> 3)
    && (own(pos.board[to], pos.white) || Math.abs(from - to) > 1);
}
function play(pos, uci) {
  const from = toSquare(uci), to = toSquare(uci.slice(2)), b = pos.board.slice(), p = b[from], up = pos.white ? -8 : 8;
  let ep = "-", last = to;
  if (isCastling(pos, from, to)) {
    const right = to > from, row = from & 56, rook = pos.white ? "R" : "r";
    let corner = to;
    if (b[to] !== rook) for (corner = row + (right ? 7 : 0); b[corner] !== rook && corner !== from;) corner += right ? -1 : 1;
    b[from] = b[corner] = "";
    last = row + (right ? 6 : 2);
    b[last] = p; b[row + (right ? 5 : 3)] = rook;
  } else {
    if (p.toUpperCase() === "P") {
      if ((from & 7) !== (to & 7) && b[to] === "") b[to - up] = "";        // en passant
      if (to - from === 2 * up) ep = toName(from + up);
    }
    b[from] = "";
    b[to] = uci[4] ? (pos.white ? uci[4].toUpperCase() : uci[4].toLowerCase()) : p;
  }
  return { board: b, white: !pos.white, castling: pos.castling, ep, clock: 0, from, to: last };
}
// Can the piece go there? Castling is not looked at
function legal(pos, from, to) {
  const { board: b, white } = pos, type = b[from].toUpperCase(), up = white ? -1 : 1;
  const dx = (to & 7) - (from & 7), dy = (to >> 3) - (from >> 3);
  if (from === to || own(b[to], white)) return false;
  if (type === "P") {
    if (dx === 0) {
      if (b[to] !== "" || !(dy === up || (dy === 2 * up && (from >> 3) === (white ? 6 : 1) && b[from + 8 * up] === ""))) return false;
    } else if (Math.abs(dx) !== 1 || dy !== up || (b[to] === "" && toName(to) !== pos.ep)) return false;
  } else if (type === "N") {
    if (Math.abs(dx * dy) !== 2) return false;
  } else {
    const straight = dx === 0 || dy === 0, far = Math.max(Math.abs(dx), Math.abs(dy));
    if (!straight && Math.abs(dx) !== Math.abs(dy)) return false;
    if ((type === "R" && !straight) || (type === "B" && straight) || (type === "K" && far > 1)) return false;
    const step = Math.sign(dy) * 8 + Math.sign(dx);
    for (let s = from + step; s !== to; s += step) if (b[s] !== "") return false;
  }
  const after = play(pos, toName(from) + toName(to)).board;
  return !attacked(after, after.indexOf(white ? "K" : "k"), !white);
}
function san(pos, uci) {
  const from = toSquare(uci), to = toSquare(uci.slice(2)), b = pos.board, type = b[from].toUpperCase(), after = play(pos, uci);
  let text;
  if (isCastling(pos, from, to)) text = to > from ? "O-O" : "O-O-O";
  else {
    const takes = b[to] !== "" || (type === "P" && (from & 7) !== (to & 7));
    if (type === "P") text = takes ? toName(from)[0] : "";
    else {
      const others = b.map((p, s) => s).filter(s => s !== from && b[s] === b[from] && legal(pos, s, to));
      text = type;
      if (others.length) {
        if (others.every(s => (s & 7) !== (from & 7))) text += toName(from)[0];
        else if (others.every(s => (s >> 3) !== (from >> 3))) text += toName(from)[1];
        else text += toName(from);
      }
    }
    text += (takes ? "x" : "") + toName(to) + (uci[4] ? "=" + uci[4].toUpperCase() : "");
  }
  const c = after.board;
  if (attacked(c, c.indexOf(after.white ? "K" : "k"), !after.white)) {
    const free = c.some((p, s) => own(p, after.white) && c.some((q, t) => legal(after, s, t)));
    text += free ? "+" : "#";
  }
  return text;
}
if (typeof module !== "undefined") module.exports = { accruals, mobility, parseFen, gString, play, san, toName };
