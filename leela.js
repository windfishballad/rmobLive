"use strict";
(async () => {
  const $ = id => document.getElementById(id);
  const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  const SHOWN = 10, COLOURS = 5;
  const el = (name, attrs = {}, ...inside) => {
    const e = document.createElement(name);
    for (const k in attrs) if (k in e) e[k] = attrs[k]; else e.setAttribute(k, attrs[k]);
    e.append(...inside);
    return e;
  };
  const svg = (name, attrs, parent) => {
    const e = document.createElementNS("http://www.w3.org/2000/svg", name);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    parent.appendChild(e);
    return e;
  };
  if (!$("pieces").children.length) $("pieces").innerHTML = await (await fetch("pieces.svg")).text();   // publish.py puts them into the page

  let game = null, evals = [], newest = [], version = "", age = 0, received = 0;
  let fens = [START], at = 0, follow = true, flip = false, all = false, failed = 0;
  let live = null, search = null, searchKey = "", seq = "";    // live: newest position of Leela; search: her numbers for the position shown
  let line = null;                                             // {move, ply}: a position inside a line
  let colours = {}, coloursOf = "";

  const keyOf = fen => { const f = fen.split(" "); return [f[0], f[1], f[5] || "1"].join(" "); };
  const plyOf = fen => { const f = fen.split(" "); return 2 * (+f[5] || 1) + (f[1] === "b"); };
  const number = n => {
    n = +n || 0;
    for (const [d, u] of [[1e12, "T"], [1e9, "G"], [1e6, "M"], [1e3, "k"]]) if (n >= d) return (n / d).toFixed(n >= 100 * d ? 0 : 1) + u;
    return String(n);
  };
  const percent = x => x >= 99.95 ? "100%" : x.toFixed(x < 10 ? 1 : 0) + "%";
  const signed = (x, digits = 2) => x == null || isNaN(x) ? "–" : (x > 0 ? "+" : x < 0 ? "−" : "") + Math.abs(x).toFixed(digits);
  const clock = ms => {
    if (ms == null || isNaN(ms)) return "–:––";
    const s = Math.max(0, ms) / 1000, h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, sec = String(Math.floor(s % 60)).padStart(2, "0");
    return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + sec;
  };
  const running = () => game && (game.headers.Result || "*") === "*";
  const ahead = () => live && !fens.some(f => keyOf(f) === keyOf(live.fen)) && game && running()
    && plyOf(live.fen) > plyOf(fens.at(-1)) && plyOf(live.fen) - plyOf(fens.at(-1)) < 4;   // Leela got the move before the game file
  const shown = () => follow && live && (!game || ahead()) ? live.fen : fens[at];
  const byWhite = i => fens[i + 1].split(" ")[1] === "b";
  const lastOf = white => { for (let i = at - 1; i >= 0; i--) if (byWhite(i) === white) return game.moves[i]; return null; };

  // Evaluations in pawns from White's side
  const pawns = m => {
    if (!m || !m.wv || m.book) return null;
    if (/M/.test(m.wv)) return m.wv.trim()[0] === "-" ? -99 : 99;
    const v = parseFloat(m.wv);
    return isNaN(v) ? null : v;
  };
  // An evaluation of the kibitzers: a number, or "M#6" and "-M#6" for a mate, which counts as 99
  function scored(m, sign) {
    const mate = /^\s*(-?)\+?M#?(\d+)/.exec(m.eval), v = mate ? (mate[1] ? -99 : 99) : parseFloat(m.eval);
    return { ...m, eval: isNaN(v) ? null : sign * v, mate: mate ? "M" + mate[2] : "" };
  }
  // The files of the kibitzers give their evaluation for the side to move, with the move number in the line
  const kibitz = which => {
    const found = new Map();
    for (const m of (evals[which] || {}).moves || []) {
      const n = /^\s*(\d+)\.(\.\.)?/.exec(m.pv || "");
      if (n) found.set(2 * n[1] + (n[2] ? 1 : 0), scored(m, n[2] ? -1 : 1));
    }
    return found;
  };

  // ---- Board ----
  function drawBoard(fen) {
    const board = $("board");
    let pos = parseFen(fen), marks = [];
    const move = at > 0 && fen === fens[at] ? game.moves[at - 1] : null;
    if (move) {
      let to = toSquare(move.to);
      if (/^O-O/.test(move.m)) to = (to & 56) + (/^O-O-O/.test(move.m) ? 2 : 6);
      marks = [toSquare(move.from), to];
    }
    const m = line && data() && search.moves.find(m => m.move === line.move);
    if (m) for (const u of (m.pv || [m.move]).slice(0, line.ply)) { pos = play(pos, u); marks = [pos.from, pos.to]; }
    const { board: b, white } = pos, king = b.indexOf(white ? "K" : "k"), check = attacked(b, king, !white);
    const place = s => flip ? [7 - (s & 7), 7 - (s >> 3)] : [s & 7, s >> 3];
    board.replaceChildren();
    for (let s = 0; s < 64; s++) {
      const [x, y] = place(s), dark = ((s >> 3) + s) & 1, text = dark ? "onDark" : "onLight";
      const fill = c => svg("rect", { x, y, width: 1, height: 1, class: c }, board);
      fill(dark ? "dark" : "light");
      if (marks.includes(s)) fill("mark");
      if (check && s === king) fill("check");
      if (y === 7) svg("text", { x: x + .95, y: 7.95, class: text, "text-anchor": "end" }, board).textContent = "abcdefgh"[s & 7];
      if (x === 0) svg("text", { x: .05, y: y + .21, class: text }, board).textContent = 8 - (s >> 3);
      if (b[s]) svg("use", { href: "#" + (isWhite(b[s]) ? "w" : "b") + b[s].toUpperCase(), x, y, width: 1, height: 1 }, board);
    }
    if (m || !data()) return;
    for (const m of search.moves.filter(m => m.share >= 3).slice(0, 5).reverse()) {   // the thickest one on top
      const after = play(parseFen(search.fen), m.move), [x1, y1] = place(after.from), to = toSquare(m.move.slice(2));
      const [x2, y2] = place(after.to === after.from ? to : after.to);     // in Chess960 the king may stay where it is when castling
      const far = Math.hypot(x2 - x1, y2 - y1), dx = (x2 - x1) / far, dy = (y2 - y1) / far, w = .06 + .16 * m.share / 100, head = .16 + w;
      const g = svg("g", { class: "arrow", style: `stroke:${colour(m.move)};fill:${colour(m.move)}` }, board);
      const ex = x2 + .5 - dx * .12, ey = y2 + .5 - dy * .12, bx = ex - dx * head, by = ey - dy * head;
      svg("line", { x1: x1 + .5 + dx * .25, y1: y1 + .5 + dy * .25, x2: bx, y2: by, "stroke-width": w }, g);
      svg("polygon", { points: `${ex},${ey} ${bx - dy * head * .7},${by + dx * head * .7} ${bx + dy * head * .7},${by - dx * head * .7}`, stroke: "none" }, g);
      svg("title", {}, g).textContent = `${m.san}: ${percent(m.share)} of the visits`;
    }
  }
  function drawPlayers() {
    const white = parseFen(shown()).white, h = game ? game.headers : {};
    for (const [id, w] of [["top", flip], ["bottom", !flip]]) {
      const m = game && lastOf(w), e = $(id), turn = running() && w === white;
      const tc = /^(?:\d+\/)?(\d+(?:\.\d+)?)/.exec(h.TimeControl || "");
      let left = m && m.tl != null ? +m.tl : tc ? tc[1] * 1000 : NaN;
      if (follow && turn && !ahead()) left -= age * 1000 + performance.now() - received;
      e.classList.toggle("turn", !!turn);
      e.querySelector(".dot").className = "dot " + (w ? "w" : "b");
      e.querySelector(".name").textContent = (w ? h.White : h.Black) || (w ? "White" : "Black");
      e.querySelector(".clock").textContent = clock(left);
    }
  }

  // ---- Leela's search ----
  const data = () => search && searchKey === keyOf(shown());
  function prepare(s) {                       // adds the notation and White's point of view
    const pos = parseFen(s.fen), w = pos.white ? 1 : -1, total = s.moves.reduce((n, m) => n + m.N, 0) || 1;
    pos.ep = s.fen.split(" ")[3] || "-";
    s.sign = w;
    for (const m of s.moves) {
      m.san = san(pos, m.move);
      m.share = 100 * m.N / total;
      if (m.wdl && w < 0) m.wdl = m.wdl.slice().reverse();
    }
    return s;
  }
  function setColours() {                     // a move keeps its colour during the whole search
    const k = keyOf(search.fen);
    if (k !== coloursOf) { coloursOf = k; colours = {}; }
    for (const m of search.moves.slice(0, COLOURS)) {
      const n = Object.keys(colours).length;
      if (!(m.move in colours) && n < COLOURS && m.share >= 1) colours[m.move] = `var(--s${n + 1})`;
    }
  }
  const colour = move => colours[move] || "var(--other)";
  function wdlBar(v) {
    const bar = el("div", { className: "wdl", title: v.map((x, i) => ["White wins ", "draw ", "Black wins "][i] + percent(x / 10)).join(" · ") });
    bar.setAttribute("role", "img"); bar.setAttribute("aria-label", bar.title);
    for (const x of v) { const i = el("i"); i.style.flex = `${x} 0 0`; if (!x) i.hidden = true; bar.append(i); }
    return bar;
  }
  function tile(label, value, title = "", big = false) {
    return el("div", { className: big ? "big" : "", title }, el("small", {}, label), el("b", {}, value));
  }
  function wideWdl(v) {
    return el("div", { className: "wide" }, wdlBar(v), el("span", {}, `White wins ${percent(v[0] / 10)} · draw ${percent(v[1] / 10)} · Black wins ${percent(v[2] / 10)}`));
  }
  const VALUE = "White's wins minus losses: +1 = White wins, 0 = equal, −1 = Black wins";
  const score = x => x == null ? "–" : (Math.abs(x) < .0005 ? "0.000" : signed(x, 3));     // win minus loss of White
  function drawSearch() {
    const ok = data(), old = !ok && kibitz(0).get(plyOf(shown()));
    const pos = parseFen(shown());
    // the same number as in her own data, which come a moment later: not pawns first and then this
    const wdl = old && old.wdl ? old.wdl.split(" ").map(Number) : null, early = wdl && wdl.length === 3 ? (wdl[0] - wdl[2]) / 1000 : null;
    for (const id of ["rows", "lines", "shareKey"]) $(id).replaceChildren();
    $("more").textContent = "";
    if (!ok) {
      $("tiles").replaceChildren(...old
        ? [early == null ? tile("Evaluation", signed(old.eval), "", true) : tile("Value", score(early), VALUE, true), tile("Visits", number(old.nodes)), tile("Speed", old.speed), tile("Depth", old.depth), tile("Tablebase hits", number(old.tbhits)),
          ...(old.wdl ? [wideWdl(old.wdl.split(" ").map(Number))] : [])]
        : [el("span", { className: "note" }, follow ? "Waiting for Leela to search this position…" : "Leela gave no numbers for this position.")]);
      $("lines").append(el("div", { className: "note" }, old ? old.pv : "–"));
      $("rows").append(el("tr", {}, el("td", { colSpan: 8, className: "note" }, old ? "The visits of each move were not recorded for this position." : "–")));
      return;
    }
    const s = search, w = s.sign;
    $("tiles").dataset.seq = s.seq;
    const root = s.root || {}, best = s.moves[0];
    const q = root.Q == null ? null : w * root.Q;
    // moves with next to no visits have no reliable value
    const value = s.moves.filter(m => m.share >= 1 && m.Q != null).sort((a, b) => b.Q - a.Q)[0];

    $("tiles").replaceChildren(
      tile("Value", score(q), VALUE, true),
      tile("Most visited", best ? best.san : "–", "The move Leela would play now"),
      tile("Best value", value ? value.san : "–", "Highest value among the moves with at least 1% of the visits. If it is not the most visited one, Leela may change her mind"),
      tile("Visits", number(s.nodes), "Including those kept from the search of the previous positions"),
      tile("Speed", number(s.nps) + "/s"), tile("Thinking", clock(s.time)),
      tile("Depth", `${s.depth}/${s.seldepth}`), tile("Tablebase hits", number(s.tbhits)),
      ...(root.M ? [tile("Moves left", Math.round(root.M / 2), "How long Leela expects the game to last")] : []),
      ...(root.WL != null && root.D != null ? [wideWdl([(1 - root.D + w * root.WL) * 500, root.D * 1000, (1 - root.D - w * root.WL) * 500].map(x => Math.max(0, x)))] : []));
    const list = all ? s.moves : s.moves.slice(0, SHOWN), first = list.some(m => m.V != null);
    $("first-look").hidden = !first;
    for (const m of list) {
      const bar = el("i"), mark = el("u"), key = el("span", { className: "key" });
      bar.style.width = m.share + "%"; key.style.background = colour(m.move);
      if (m.P != null) mark.style.left = `min(${m.P}%, calc(100% - 2px))`; else mark.hidden = true;
      const tag = m.P == null ? "" : m.share >= 5 && m.P < 15 && m.share > 2.5 * m.P ? "▲ found by search" : m.P >= 8 && m.share < m.P / 2.5 ? "▼ liked less now" : "";
      const row = el("tr", { className: line && line.move === m.move ? "on" : "" },
        el("td", {}, key, el("button", { onclick: e => { e.stopPropagation(); enter(m.move, 1); } }, m.san), " ", el("span", { className: "tag" }, tag)),
        el("td", { className: "l" }, el("div", { className: "share", title: m.N.toLocaleString("en") + " visits" }, el("div", { className: "track" }, bar, mark), el("span", {}, percent(m.share)))),
        el("td", {}, m.P == null ? "–" : percent(m.P)),
        el("td", {}, m.Q == null ? "–" : score(w * m.Q)),
        el("td", { className: "l" }, m.wdl ? wdlBar(m.wdl) : "–"),
        el("td", {}, m.M == null ? "–" : Math.round(m.M / 2)),
        el("td", { hidden: !first }, m.V == null ? "–" : score(w * m.V)),
        el("td", {}, m.U == null ? "–" : m.U.toFixed(3)));
      row.onclick = () => enter(m.move, 1);
      $("rows").append(row);
    }
    if (s.moves.length > SHOWN) $("more").textContent = all ? "Show fewer" : `Show all ${s.moves.length} moves`;
    const some = s.moves.filter(m => m.pv && m.pv.length).slice(0, 5), chosen = line && s.moves.find(m => m.move === line.move);
    if (chosen && !some.includes(chosen)) some.push(chosen);
    for (const m of some) $("lines").append(drawLine(m));
  }
  function drawLine(m) {
    let pos = parseFen(search.fen), full = +search.fen.split(" ")[5] || 1;
    pos.ep = search.fen.split(" ")[3] || "-";
    const text = el("div"), moves = m.pv && m.pv.length ? m.pv : [m.move];
    moves.forEach((u, i) => {
      if (pos.white || i === 0) text.append(el("span", { className: "no" }, full + (pos.white ? "." : "…")));
      const on = line && line.move === m.move && line.ply === i + 1;
      text.append(el("button", { className: on ? "on" : "", onclick: () => enter(m.move, i + 1) }, san(pos, u)), " ");
      if (!pos.white) full++;
      pos = play(pos, u);
    });
    const key = el("span", { className: "key" }); key.style.background = colour(m.move);
    return el("div", { className: "line" }, el("span", {}, key, m.Q == null ? "–" : score(search.sign * m.Q)), text);
  }
  // What she thought, at the end of her previous search, about the replies to the move she liked best
  function drawBefore() {
    const l = data() && search.last;
    $("before").hidden = !(l && l.after && l.moves && l.moves.length);
    if ($("before").hidden) return;
    const right = keyOf(l.after) === keyOf(search.fen), w = parseFen(l.after).white ? 1 : -1, total = l.total || l.moves.reduce((n, m) => n + m.N, 0) || 1;
    const next = plyOf(l.after) === plyOf(search.fen);
    $("beforeNote").textContent = right ? `Leela expected ${l.san}, and it was played. The replies as she saw them then:`
      : next ? `Leela expected ${l.san}, but another move was played. The replies to ${l.san}:` : `In an earlier position Leela expected ${l.san}. The replies to it:`;
    $("beforeRows").replaceChildren(...l.moves.slice(0, 5).map(m => {
      const share = 100 * m.N / total, bar = el("i"), mark = el("u");
      bar.style.width = share + "%";
      if (m.P != null) mark.style.left = `min(${m.P}%, calc(100% - 2px))`; else mark.hidden = true;
      return el("tr", { style: "cursor:default" }, el("td", {}, el("b", {}, m.san || m.move)),
        el("td", { className: "l" }, el("div", { className: "share", title: m.N.toLocaleString("en") + " visits" }, el("div", { className: "track" }, bar, mark), el("span", {}, percent(share)))),
        el("td", {}, m.P == null ? "–" : percent(m.P)), el("td", {}, m.Q == null ? "–" : score(w * m.Q)), el("td", {}, m.M == null ? "–" : Math.round(m.M / 2)));
    }));
  }
  function enter(move, ply) { line = { move, ply }; draw(); }

  // ---- The four engines ----
  function drawEngines() {
    const h = game ? game.headers : {}, ply = plyOf(shown()), rows = [];
    const add = (name, value, m) => rows.push(el("tr", {}, el("td", {}, name), el("td", {}, value == null ? "–" : Math.abs(value) === 99 ? (value > 0 ? "+" : "−") + (m.mate || "mate") : signed(value)),
      el("td", {}, m.depth || "–"), el("td", {}, m.nodes ? number(m.nodes) : "–"), el("td", {}, m.speed || "–"), el("td", { className: "l" }, m.next || "–")));
    const first = pv => (/^\s*\d+\.(?:\.\.)?\s*(\S+)/.exec(pv || "") || [])[1];
    // The small files are newer than the lists, but only good for the position which is played now
    const evalOf = which => {
      const m = newest[which], n = m && /^\s*(\d+)\.(\.\.)?/.exec(m.pv || "");
      return n && follow && 2 * n[1] + (n[2] ? 1 : 0) === ply ? scored(m, 1) : kibitz(which).get(ply);
    };
    const l = evalOf(0), s = evalOf(1);
    if (data()) add("Leela", l ? l.eval : null, { mate: l && l.mate, depth: `${search.depth}/${search.seldepth}`, nodes: search.nodes, speed: number(search.nps) + "/s", next: search.moves[0] && search.moves[0].san });
    else add("Leela", l ? l.eval : null, l ? { ...l, next: first(l.pv) } : {});
    add("Stockfish", s ? s.eval : null, s ? { ...s, next: first(s.pv) } : {});
    for (const w of [true, false]) {
      const m = (game && lastOf(w)) || {};
      add((w ? h.White : h.Black) || "?", pawns(m), m.book ? { next: "book" } : { depth: m.d ? m.d + "/" + (m.sd || m.d) : "", nodes: m.n, speed: m.s ? number(m.s) + "/s" : "", next: m.m ? m.m + " (played)" : "" });
    }
    $("engines").replaceChildren(...rows);
  }

  // ---- Charts ----
  function chart(box, { height, xs, series, x, y, yTicks, xTicks, label, cursor, onclick }) {
    const hovered = box.hover;
    box.replaceChildren();
    const W = Math.max(box.clientWidth, 200), H = height, L = 38, R = 8, T = 8, B = 20;
    const X = v => L + (W - L - R) * x(v), Y = v => T + (H - T - B) * (1 - y(v));
    const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, height: H, role: "img", "aria-label": label }, box);
    for (const [v, t] of yTicks) {
      svg("line", { x1: L, x2: W - R, y1: Y(v), y2: Y(v), class: "grid" }, s);
      svg("text", { x: L - 6, y: Y(v) + 4, "text-anchor": "end" }, s).textContent = t;
    }
    for (const [v, t] of xTicks) svg("text", { x: X(v), y: H - 4, "text-anchor": "middle" }, s).textContent = t;
    if (cursor != null) svg("line", { x1: X(cursor), x2: X(cursor), y1: T, y2: H - B, class: "cursor", "stroke-dasharray": "3 3" }, s);
    for (const one of series) {
      const parts = []; let part = null;
      one.values.forEach((v, i) => { if (v == null) { if (!one.join) part = null; } else { if (!part) parts.push(part = []); part.push(X(xs[i]).toFixed(1) + "," + Y(v).toFixed(1)); } });
      for (const p of parts) if (p.length > 1) svg("polyline", { points: p.join(" "), class: "series", style: `stroke:${one.colour}` }, s);
        else { const [cx, cy] = p[0].split(","); svg("circle", { cx, cy, r: 4, style: `fill:${one.colour}` }, s); }
    }
    const cross = svg("line", { y1: T, y2: H - B, class: "cross", visibility: "hidden" }, s), tip = el("div", { className: "tip", hidden: true });
    box.append(tip);
    const nearest = px => { let best = 0; xs.forEach((v, i) => { if (Math.abs(X(v) - px) < Math.abs(X(xs[best]) - px)) best = i; }); return best; };
    const show = px => {
      if (!xs.length) return;
      const i = nearest(px), at = X(xs[i]);
      cross.setAttribute("x1", at); cross.setAttribute("x2", at); cross.setAttribute("visibility", "visible");
      const lines = series.filter(o => o.values[i] != null).map(o => {
        const key = el("span", { className: "key" }); key.style.background = o.colour;
        return el("div", {}, key, `${o.name} ${o.text(o.values[i])}${o.more ? o.more(i) : ""}`);
      });
      tip.replaceChildren(el("b", {}, box.head(i)), ...lines);
      tip.hidden = false;
      tip.style.left = (at + 12 + tip.offsetWidth > W ? Math.max(0, at - 12 - tip.offsetWidth) : at + 12) + "px";
    };
    const px = e => (e.clientX - s.getBoundingClientRect().left) * W / s.getBoundingClientRect().width;
    box.onpointermove = e => { box.hover = px(e); show(box.hover); };
    box.onpointerleave = () => { box.hover = null; tip.hidden = true; cross.setAttribute("visibility", "hidden"); };
    box.onclick = onclick ? e => onclick(nearest(px(e))) : null;
    if (hovered != null) show(hovered);          // the numbers change under the mouse
  }
  const legend = (box, series) => box.replaceChildren(...series.map(o => {
    const key = el("span", { className: "key" }); key.style.background = o.colour;
    return el("span", {}, key, o.name);
  }));
  function drawShare() {
    const box = $("share");
    if (!data() || !search.series.length) { box.replaceChildren(el("div", { className: "note" }, "–")); box.onpointermove = box.onclick = null; return; }
    const points = search.series, xs = points.map(p => p[0] / 1000), from = xs[0], span = Math.max(xs.at(-1) - from, 1);
    const top = Object.keys(colours), pos = search.moves;
    const series = top.map(move => ({ name: (pos.find(m => m.move === move) || { san: move }).san, colour: colour(move), join: false,
      values: points.map(p => p[3][move] == null ? null : 100 * p[3][move]), text: percent }));
    box.head = i => `${xs[i].toFixed(1)} s · ${number(points[i][1])} visits` + (points[i][2] == null ? "" : ` · value ${score(search.sign * points[i][2])}`);
    legend($("shareKey"), series);
    chart(box, { height: 170, xs, series, x: v => (v - from) / span, y: v => v / 100, yTicks: [0, 25, 50, 75, 100].map(v => [v, v + "%"]),
      xTicks: [0, .25, .5, .75, 1].map(f => [from + f * span, (from + f * span).toFixed(span < 8 ? 1 : 0) + " s"]).slice(0, 5), label: "Share of the visits of the main moves during the search" });
  }
  // lc0 makes pawns from its chances w and l of a win and a loss: with a = ln(1/l - 1) and b = ln(1/w - 1), pawns = (a - b) / (a + b).
  // 2 / (a + b) is large when few games are drawn. Both together give the chances back
  const spread = (w, l) => { const odds = x => Math.log(1 / Math.min(.99, Math.max(.006, x)) - 1), s = 2 / (odds(w) + odds(l)); return s > 0 ? Math.min(.85, s) : .85; };
  const fromPawns = (v, s) => 1 / (1 + Math.exp((1 - v) / s)) - 1 / (1 + Math.exp((1 + v) / s));
  // The lists get a position when it is over, and a little later. The small files have the one which is played now: they are kept until then
  const lately = [new Map(), new Map()];
  function soFar(which) {
    const m = newest[which], n = m && /^\s*(\d+)\.(\.\.)?/.exec(m.pv || "");
    if (n) lately[which].set(2 * n[1] + (n[2] ? 1 : 0), scored(m, 1));
    return new Map([...lately[which], ...kibitz(which)]);
  }
  function drawGame() {
    const box = $("graph");
    if (!game || !game.moves.length) { box.replaceChildren(); return; }
    const h = game.headers, xs = fens.map((f, i) => i), n = Math.max(fens.length - 1, 1), kib = [soFar(0), soFar(1)];
    const text = v => Math.abs(v) === 99 ? (v > 0 ? "+" : "−") + "mate" : signed(v);
    const series = [
      { name: "Leela", colour: "var(--s1)", values: fens.map(f => (kib[0].get(plyOf(f)) || { eval: null }).eval), text },
      { name: "Stockfish", colour: "var(--s2)", values: fens.map(f => (kib[1].get(plyOf(f)) || { eval: null }).eval), text },
      ...[true, false].map(w => ({ name: (w ? h.White : h.Black) || "?", colour: w ? "var(--s3)" : "var(--s4)", join: true, text,
        values: fens.map((f, i) => i && byWhite(i - 1) === w ? pawns(game.moves[i - 1]) : null) }))];
    // Everything as wins minus losses, 1 to -1. Leela says it herself. The pawns of the others are read as if they were hers: with
    // her formula (WDL_mu of lc0), and as drawish as the position is for her
    const chances = fens.map(f => { const m = kib[0].get(plyOf(f)), w = m && m.wdl ? m.wdl.split(" ").map(x => x / 1000) : []; return w.length === 3 && !w.some(isNaN) ? w : null; });
    const spreads = chances.map(w => w && spread(w[0], w[2])), known = spreads.find(x => x);
    for (let i = 0; i < spreads.length; i++) spreads[i] = spreads[i] || spreads[i - 1] || known || .35;
    for (const o of series) {
      const said = o.values;
      o.values = said.map((v, i) => v == null ? null : Math.abs(v) === 99 ? Math.sign(v) : o === series[0] && chances[i] ? chances[i][0] - chances[i][2] : fromPawns(v, spreads[i]));
      o.more = i => said[i + start] == null ? "" : ` (${text(said[i + start])}${Math.abs(said[i + start]) === 99 ? "" : " pawns"})`;
      o.text = v => v ? signed(v) : "0.00";
    }
    const start = Math.max(0, xs.findIndex(i => series.some(o => o.values[i] != null)));   // without the book
    const cut = list => list.slice(start), shownXs = cut(xs), span = Math.max(n - start, 1);
    for (const o of series) o.values = cut(o.values);
    box.head = i => { const m = game.moves[shownXs[i] - 1]; return m ? moveNumber(shownXs[i] - 1) + m.m : "Start"; };
    legend($("gameKey"), series);
    const step = Math.max(1, Math.ceil(span / 2 / 8)), ticks = [];
    for (let i = start; i <= n; i++) if (fens[i].split(" ")[1] === "w" && +fens[i].split(" ")[5] % step === 0) ticks.push([i, fens[i].split(" ")[5]]);
    chart(box, { height: 190, xs: shownXs, series, x: v => (v - start) / span, y: v => (1 + v) / 2, yTicks: [1, .5, 0, -.5, -1].map(v => [v, v ? signed(v, 1) : "0"]),
      xTicks: ticks, cursor: ahead() && follow ? null : at >= start ? at : null, onclick: i => go(shownXs[i]), label: "Evaluations of the four engines during the game" });
  }
  const moveNumber = i => fens[i].split(" ")[5] + (byWhite(i) ? ". " : "… ");

  function drawStatus() {
    const now = performance.now(), quiet = live ? live.age + (now - live.at) / 1000 : null;
    $("fresh").textContent = data() ? (follow ? (quiet > 30 ? `no news for ${clock(quiet * 1000)}` : "live") : "her last numbers for this position") : "";
    $("status").textContent = failed > 2 ? "Connection to the server lost, trying again…"
      : !live && !game ? "No game and no search yet" : !live ? "Leela's search is not arriving"
      : follow && quiet > 30 && running() ? "No news from Leela: the kibitzers may be off" : silent > 60 ? "TCEC's site does not answer: the game may be behind" : "";
  }
  let silent = 0;
  function draw() {
    const fen = shown();
    if (data()) setColours();
    if (line && !(data() && search.moves.some(m => m.move === line.move && line.ply <= (m.pv || [0]).length))) line = null;   // the line has changed
    drawBoard(fen); drawPlayers(); drawSearch(); drawBefore(); drawEngines(); drawShare(); drawGame(); drawStatus();
    $("leave").hidden = !line;
    $("live").classList.toggle("on", follow);
    $("live").textContent = !game || running() ? "Live" : "Last move";
  }
  function go(i) {
    at = Math.min(Math.max(i, 0), fens.length - 1);
    follow = i >= fens.length - 1; line = null;
    draw(); poll();
  }
  function setGame(g) {
    const other = !game || g.headers.GameStartTime !== game.headers.GameStartTime || g.headers.White !== game.headers.White;
    game = g;
    fens = [g.headers.FEN || START, ...g.moves.map(m => m.fen)];
    if (other) { follow = true; for (const seen of lately) seen.clear(); }
    if (follow || at >= fens.length) at = fens.length - 1;
    const h = g.headers;
    $("title").textContent = h.Event || "What Leela sees";
    $("info").textContent = [h.Round && "Round " + h.Round, h.TimeControl, h.Opening && h.Opening + (h.Variation ? ", " + h.Variation : ""), running() ? "" : h.Result].filter(Boolean).join(" · ");
    document.title = "Leela on " + (h.White || "?") + " – " + (h.Black || "?");
  }
  // ---- Where the numbers come from ----
  // The private server answers with what is new since the last question
  async function fromServer(wanted, have) {
    const r = await fetch(`leela-data?key=${encodeURIComponent(wanted)}&seq=${have}&have=${version}`);
    if (!r.ok) throw new Error(r.status);
    return r.json();
  }
  // On a web server with files only (made by publish.py), the page puts together the same answer.
  // <body data-site="../"> says where the files of TCEC are
  const SITE = document.body.dataset.site;
  const files = {}, kept = new Map();
  let now = null, before = null, seen = 0, past = { positions: {} }, moved = performance.now(), good = performance.now(), count = 0;
  // The file if it is time to look (pause in seconds) and it has changed, else null
  async function get(address, pause) {
    const f = files[address] ??= { due: 0, stamp: "" }, t = performance.now();
    if (t < f.due) return null;
    f.due = t + 1000 * pause * (document.hidden ? 8 : 1);
    const r = await fetch(address, { cache: "no-cache" });      // the web server only sends it again if it is new
    if (!r.ok) throw new Error(r.status);
    const stamp = r.headers.get("ETag") || r.headers.get("Last-Modified");
    if (stamp && stamp === f.stamp) return null;
    const data = await r.json();
    f.stamp = stamp;
    f.age = Math.max(0, new Date(r.headers.get("Date")) - new Date(r.headers.get("Last-Modified"))) || 0;   // both from its clock
    return data;
  }
  async function fromFiles(wanted, have) {
    const tcec = { version: count, now: newest.slice() };
    let game = null, changed = false;
    const ask = (name, pause, use) => get(SITE + name, pause).then(d => { good = performance.now(); if (d) use(d); }, () => {});
    const look = () => Promise.all([
      ask("live.json", 10, d => { game = { headers: d.Headers || {}, moves: d.Moves || [] }; moved = performance.now() - files[SITE + "live.json"].age; changed = true; }),
      ask("data.json", 4, d => { tcec.now[0] = d; }), ask("data1.json", 4, d => { tcec.now[1] = d; }),
      ask("liveeval.json", 15, d => { fileEvals[0] = d; changed = true; }), ask("liveeval1.json", 15, d => { fileEvals[1] = d; changed = true; })]);
    const first = fileGame ? null : look();       // when the page opens: everything at the same time
    const n = await get("now.json", 2);
    if (n && (!now || n.seq !== now.seq)) { if (now && now.fen !== n.fen) before = now; now = n; seen = performance.now(); }
    if (now && !fileGame && !$("board").childElementCount) drawBoard(now.fen);      // don't wait for the game to show the position
    const behind = now && !fens.some(f => keyOf(f) === keyOf(now.fen));       // there is a new move
    if (behind && files[SITE + "live.json"]) files[SITE + "live.json"].due = Math.min(files[SITE + "live.json"].due, files[SITE + "live.json"].soon || 0);
    await (first || look());
    const l = files[SITE + "live.json"];
    if (l.due !== l.last) { l.last = l.due; l.soon = performance.now() + 2000 * (document.hidden ? 8 : 1); }
    if (game) fileGame = game;
    if (changed && fileGame) { count++; tcec.version = count; tcec.game = fileGame; tcec.evals = fileEvals.slice(); }
    tcec.age = (performance.now() - moved) / 1000;
    tcec.silent = (performance.now() - good) / 1000;
    const answer = { tcec, live: now && { fen: now.fen, age: (performance.now() - seen) / 1000 } };
    let entry = !wanted || (now && wanted === keyOf(now.fen)) ? now : null;
    if (!entry && follow && before && wanted === keyOf(before.fen)) entry = before;   // until the game file has the new move
    if (!entry) {
      if (!past.positions[wanted] || !now || past.game !== now.game) past = await get("past.json", 4).catch(() => null) || past;
      const name = past.positions[wanted];
      if (name && !kept.has(name)) { const d = await get(name, 10).catch(() => null); if (d) kept.set(name, d); }
      entry = kept.get(name);
    }
    if (entry) {
      answer.seq = entry.seq;
      if (String(entry.seq) !== have) answer.search = structuredClone(entry);    // the page changes it
    }
    return answer;
  }
  let fileGame = null, fileEvals = [null, null];

  let busy = false, again = false;
  async function poll() {
    if (busy) { again = true; return; }
    busy = true;
    try {
      const wanted = follow && (!game || ahead()) ? "" : keyOf(fens[at]);
      const a = await (SITE == null ? fromServer : fromFiles)(wanted, wanted === searchKey || !wanted ? seq : ""), t = a.tcec;
      failed = 0;
      live = a.live && { ...a.live, at: performance.now() };
      let changed = false;
      if (a.search) { search = prepare(a.search); searchKey = keyOf(search.fen); seq = String(a.seq); changed = true; }
      silent = t.silent || 0; age = t.age; received = performance.now();
      if (JSON.stringify(t.now) !== JSON.stringify(newest)) { newest = t.now; changed = true; }
      if (t.game) { version = t.version; evals = t.evals; setGame(t.game); changed = true; again = true; }
      if (ahead() && follow && searchKey !== keyOf(live.fen)) again = true;
      if (changed) draw(); else drawStatus();
    } catch (e) { failed++; drawStatus(); if (!(e instanceof TypeError) && isNaN(e.message)) console.error(e); }
    busy = false;
    if (again) { again = false; setTimeout(poll, 60); }
  }

  $("first").onclick = () => go(0);
  $("prev").onclick = () => line && line.ply > 1 ? enter(line.move, line.ply - 1) : line ? $("leave").click() : go(at - 1);
  $("next").onclick = () => { if (!line) return go(at + 1); const m = search.moves.find(m => m.move === line.move); if (line.ply < (m.pv || []).length) enter(line.move, line.ply + 1); };
  $("live").onclick = () => go(Infinity);
  $("leave").onclick = () => { line = null; draw(); };
  $("flip").onclick = () => { flip = !flip; draw(); };
  $("more").onclick = () => { all = !all; draw(); };
  document.addEventListener("keydown", e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const f = { ArrowLeft: "prev", ArrowRight: "next", Home: "first", End: "live", Escape: "leave", f: "flip" }[e.key];
    if (f) { e.preventDefault(); $(f).click(); }
  });
  addEventListener("resize", () => { drawShare(); drawGame(); });
  // How many are watching: the web server writes it, if it can
  async function countViewers() {
    const d = await get("viewers.json", 10).catch(() => null);
    if (d && d.viewers > 0) $("viewers").textContent = d.viewers === 1 ? "1 viewer" : `${d.viewers.toLocaleString("en")} viewers`;
  }
  if (SITE != null) { countViewers(); setInterval(countViewers, 2000); }
  setInterval(poll, 500);                     // get() decides which files are looked at
  addEventListener("visibilitychange", () => { if (!document.hidden) { for (const k in files) files[k].due = 0; poll(); } });
  setInterval(() => { if (running()) drawPlayers(); }, 500);
  poll();
})();
