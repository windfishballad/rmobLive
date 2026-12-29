# rmobLive

Shows cutechess games running on this server in a web browser: board, clocks, moves, evaluations, tablebase hits and the reset mobility accrual.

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

The tablebases, their explanations and the public site are another project: [rmobView](https://github.com/windfishballad/rmobView).

`pieces.svg` comes from cutechess (C. Burnett and others, CC BY-SA 3.0).
