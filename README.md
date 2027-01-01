# rmobLive

Shows cutechess games running on this server in a web browser: board, clocks, moves, evaluations, tablebase hits and the reset mobility accrual.

Reset mobility was invented by Aloril of the TCEC, the Top Chess Engine Championship: see [R-Mobility](https://wiki.chessdom.org/R-Mobility) on the TCEC wiki. The generated tablebases can be browsed and downloaded at [rmob.ai](https://rmob.ai).

Start it (it goes on if the SSH connection is lost):

    tmux new-session -d -s rmoblive 'cd ~/rmobLive && python3 server.py'

Then open http://localhost:8000. VS Code forwards the port. Without it, connect with `ssh -L 8000:localhost:8000 user@server`.

- It shows all the `*live*.json` files of the home folder, so give each match its own `-livepgnout` name containing `live`. Another folder: `python3 server.py FOLDER`. Another port: `-p PORT`.
- Keys: left and right arrows, Home, End, and `f` to flip the board.
- The accrual is written from White's side, like the `RmobScore` tag.
- "With best play" is the result given by the tablebases of cutechess, taking the accrual into account. It needs a cutechess which writes `rmob=` in the comments of the moves, and it is hidden outside the tablebases.
- If the game has a `Komi` tag, the komi is shown, and its winner at the end.
- To browse the completed games, give their PGN files (`-pgnout`): `--pgn FILE`, or a pattern between quotes such as `--pgn '~/Matches/rmob*/*.pgn'`. They are listed under the moves of the live game.
- Stop it with `tmux kill-session -t rmoblive`.

## What Leela sees

`http://localhost:8000/leela` follows the live game of TCEC with the search of the kibitzing Leela: visits, policy, value, win/draw/loss and line of each move, where the visits go during the search, and the evaluations of the four engines.

- Her search is read from `~/leela-feed/lc0-bt6.json` (another file: `--leela FILE`), which must be rewritten at every update. The searches are remembered while the server runs, so you can go back to them; before that only the public numbers of TCEC are shown.
- The game and the evaluations come from the public files of tcec-chess.com, downloaded only while the page is open.
- The value is White's expected score, from 0 to 1. The evaluations in pawns are from White's side too. Click a move of a line to see it on the board, Escape to leave the line.

### On a web server

`python3 publish.py FEED FOLDER` makes this page for a web server which only hands out files: the page itself, `now.json`, and one file for each past position of the game. Keep it running and copy FOLDER to the web server at every change, `now.json` last. The browser gets `live.json`, `data.json` and the other files of TCEC from `../`, another place is given with `--site`. The cutechess games are not part of it.

The tablebases, their explanations and the public site are another project: [rmobView](https://github.com/windfishballad/rmobView).

`pieces.svg` comes from cutechess (C. Burnett and others, CC BY-SA 3.0).
