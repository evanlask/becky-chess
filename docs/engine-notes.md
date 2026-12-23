# Engine notes (Becky Chess)

Notes for anyone using or changing the chess engine in `src/engine/`: the public API, the worker
protocol, and the less obvious choices behind them. The engine has no dependencies and runs in Node
(the unit tests) and in the browser.

## API
- **`new Game(fen?)`** holds a position and its history: `move(input)` (UCI `'e2e4'`, `{ from, to,
  promotion }` or SAN; returns the move or `null`), `undo()`, `legalMoves()`, `legalMovesFrom(sq)`,
  `status()` → `{ over, result, reason, winner, inCheck }` (reasons: `checkmate`, `stalemate`,
  `insufficient-material`, `fifty-move`, `threefold`), plus `fen()`, `turn()`, `history()`,
  `uciHistory()`, `pgn(headers)`, `material()`.
- **`search(request)`** → `{ uci, score, mate, depth, nodes, timeMs, pv }`. The request is
  `{ startFen?, moves?: uci[], level?: 1-5 | 'hint' | 'eval', timeMs?, maxDepth?, nodeLimit?, seed?,
  onInfo? }`. `score` is in centipawns from the side to move; `mate` is moves to mate (negative when
  being mated) or `null`.
- **`LEVEL_COUNT`** is 5. `levels.js` holds the level table: 1-3 are fixed-depth with noise and a
  random-move chance, 4 and 5 search by iterative deepening, `hint` and `eval` serve the UI.
- **`EngineClient`** (`client.js`) runs `search()` off the main thread: `init()`, `search(request)`
  (a promise), `cancel()`, `dispose()`.

## Files
| File | Purpose |
|---|---|
| `src/engine/index.js` | Public barrel: `Game`, `START_FEN`, `search`, `LEVEL_COUNT`. |
| `src/engine/constants.js` | Piece codes, move packing, castling masks, square helpers. |
| `src/engine/zobrist.js` | mulberry32 RNG and 32+32-bit Zobrist tables. |
| `src/engine/eval.js` | PeSTO tables (incremental sums live in Position), tapered eval + mop-up. |
| `src/engine/position.js` | 0x88 board, make/unmake with typed-array undo stack, attacks, repetition. |
| `src/engine/movegen.js` | Pseudo-legal generation into preallocated `Int32Array`s. |
| `src/engine/fen.js` | FEN parse (validate + sanitize) and serialize. |
| `src/engine/san.js` | SAN from a legal move list. |
| `src/engine/game.js` | `Game` rules API. |
| `src/engine/search.js` | `search()`: fixed-depth levels 1-3, iterative-deepening PVS for 4/5/hint/eval. |
| `src/engine/levels.js` | Level table, `ENGINE_VERSION`, `budgetFor()`. |
| `src/engine/perft.js` | Perft / divide (tests only). |
| `src/engine/worker.js` | Web Worker entry; exports `createWorkerHandler` / `installWorker` for tests. |
| `src/engine/client.js` | `EngineClient` (browser). |

## Worker
- Protocol: the client sends `{ type: 'ping' }` and gets `{ type: 'ready', version }`; it sends
  `{ type: 'search', id, ...request }` and gets `info` messages (`depth`, `score`, `mate`, `pv`) and one
  `bestmove` (the `search()` result), or `{ type: 'error', id, message }`.
- `worker.js` auto-installs only when `self instanceof WorkerGlobalScope`. Bundle it as an IIFE
  (verified: ~22 KB minified, contains no `</script` or `<!--`).
- `getWorkerSource()` must return that IIFE text. The client tries a Blob URL, then a
  `data:text/javascript` URL, then the main thread.
- The worker allocates a 2^21-entry transposition table (~20 MB) on its first search. The main-thread
  fallback allocates its own on first use.

## Behaviour details
- **No legal moves:** `search()` returns `uci: null` and `mate: 0` when checkmated (`null` when
  stalemated). Use `mate !== null`, not truthiness.
- **Single legal move:** returned at once with `depth: 0`, `nodes: 0` and the static eval as `score`.
- **Root noise** is uniform in ±noise cp. Levels 1-3 apply noise, then a random-move roll, then softmax.
  Levels 1-3 score a root move that mates as a mate, and one that stalemates as 0, even at depth 1.
- **Determinism:** with `nodeLimit` and no `timeMs`, no clock is used, so results are reproducible
  across machines. The transposition table is salted per search instead of being cleared, so earlier
  searches cannot influence later ones.
- **Position key inside the search:** the Zobrist hash includes the en passant file whenever an enemy
  pawn stands next to the double-pushed pawn (pseudo-legal), so a pinned-EP position can hash
  differently from its twin. This only means the search may miss a rare repetition. `Game` uses the
  exact rule (EP file only when a legal EP capture exists).
- **FEN output** keeps an EP square whenever a pawn could capture pseudo-legally, matching the loader's
  sanitizing rule.
- **`Game.move()`** also accepts SAN (`'Nf3'`, `'O-O'`), as a convenience. It does not refuse moves after
  the game is over: the controller should check `status()`. A promotion without a piece returns `null`.
- **FEN validation** throws on a wrong field count, a bad rank, a missing or extra king, a pawn on
  rank 1 or 8, or the side not to move being in check.
- **`pgn()`** defaults: Event "Becky Chess", Site "Becky's Famous Franks", Date "????.??.??",
  White "Team Mustard", Black "Team Ketchup". Pass headers to override. It adds SetUp/FEN for
  non-standard starts and a Termination tag for draws.
