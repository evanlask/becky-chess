# Becky Chess: Wiener Takes All™

A 3D, extremely silly hot-dog chess game that fits in one HTML file. It plays offline, needs no install and runs in any up-to-date browser with WebGL2.

<!-- TRAILER: GitHub only shows an inline video player for videos uploaded through its web editor. To get one,
     edit this README on github.com and drag docs/trailer.mp4 onto this line. -->

**Play it:** https://evanlask.github.io/becky-chess/

**Watch the trailer:** [trailer.mp4](https://evanlask.github.io/becky-chess/trailer.mp4) (55 s)

## The game

It's real chess, played in the back kitchen of Becky's Famous Franks. **Team Mustard** moves first and **Team Ketchup** answers.

![The title screen in the kitchen, a capture, the promotion picker and a checkmate](docs/images/screenshots.jpg)

| Chess piece | Who plays it |
|---|---|
| King | **King Frank the Foot-Long**, with an onion-ring crown |
| Queen | **Queen Chicago Dog**, with a relish beehive |
| Bishop | **Bishop Bratwurst**, head chef |
| Knight | **Sir Wiener Dog**, a dachshund in a bun |
| Rook | **Castle Squeezy**, a condiment bottle with battlements |
| Pawn | **Pig in a Blanket**, in sneakers |

- **Grill the Computer:** play the computer at five spice levels, from **Lil' Smokie** ("Just a little guy. Mostly guessing. Be gentle.") up to **The Wurst-Case Scenario** ("Final boss. Has never been eaten.").
- **Pass the Plate:** two players share one screen, and the camera swings to whoever's turn it is (Condiments can turn the swing off).
- **Meet the Dogs** has a bio for every piece. **Rules of the Grill** teaches chess from scratch. **Condiments** holds the settings.
- The full rulebook is in: castling, en passant, promotion ("Graduation Day"), and every kind of draw.
- There are undo ("Take-backsies"), hints ("Sniff a Hint"), a receipt of every move that copies the game as PGN, and a Doggy Bag for captured pieces.
- The kitchen hides a few secrets. Poke around.

### Controls

- **Move:** pick a dog, then the square to send it to, or drag it there. Relish dollops mark the legal moves, and bite rings mark captures.
- **Camera:** drag the table to spin it (a two-finger drag works too). Pinch or scroll to zoom.
- **Keys:** U or Ctrl/Cmd+Z undo · H hint · F flip the board · R recenter the camera · M mute · N new game · Esc close a dialog, go back or deselect the dog.

## Building it

You need [Node.js](https://nodejs.org/) 26 or newer.

```sh
npm ci            # install the exact dependency versions
npm run build     # writes dist/becky-chess.html
npm test          # chess engine, rules and packaging tests
npm run verify    # checks the build is one offline file with no outside requests
npm run clean     # removes node_modules, builds, test logs and renders (npm ci reinstalls the packages)
```

Open `dist/becky-chess.html` straight from disk; no server is needed. The file is about 3.4 MB.

### Browser tests

```sh
npm run e2e        # every suite except acceptance, with the phone checks at 4 screen sizes
npm run e2e:full   # the same suites, with the phone checks at all 10 phone and tablet sizes
```

The browser tests need a Chrome or Chromium install. It's found automatically in the usual places; otherwise point `CHROME_PATH` at the binary.

`npm run e2e` builds the release and debug pages (`dist/becky-chess.debug.html` carries the test hook), then runs those suites in parallel headless Chromes on ports 9380 and up. It takes about 2 minutes. `npm run e2e:full` adds the other 6 phone and tablet sizes and is meant for before a release. Run a few suites with `npm run e2e -- --only screens,phone`. Each job's log goes to `.e2e-logs/`, and the comment at the top of `tools/e2e/run.mjs` lists the other options.

The acceptance suite (offline load, every computer level playing a game to the end, recovery from a lost graphics context) runs on its own, against any copy of the debug page:

```sh
npm run build:debug
CDP_PORT=9350 CDP_HEADLESS=1 node tools/cdp.mjs launch
CDP_PORT=9350 node tools/cdp.mjs open "file:///full/path/to/becky-chess.debug.html"
CDP_PORT=9350 ACCEPT_FILE=/full/path/to/becky-chess.debug.html node tools/cdp.mjs run tools/e2e/acceptance.mjs --tab becky-chess
```

It prints one `ok` line per check; the only console lines expected are three.js's own "context lost" and "context restored". `CDP_PORT=9350 node tools/cdp.mjs quit` stops that Chrome again.

The trailer is rendered from the debug page: `npm run build:debug && node trailer/render.mjs --cut full` writes `trailer/out/full.mp4`. Without `--cut full` you get a short test cut, and `--web` also writes a smaller copy for the web; the other options are at the top of `trailer/render.mjs`. It needs Chrome and [ffmpeg](https://ffmpeg.org/) with ffprobe, either on the `PATH` or set with `FFMPEG=/path/to/ffmpeg` (ffprobe must sit next to it).

### Art

The pieces, board and kitchen are built by Python scripts in [Blender](https://www.blender.org/) (made with version 5.3), and the results are committed in `assets/`. You only need Blender to change the models:

```sh
npm run art           # rebuild all three models in assets/ and check them against the budgets
                      # (or one at a time: art:pieces, art:board, art:kitchen)
npm run art:preview   # render turnaround sheets into art/previews/
```

## How it's made

- **Rendering:** [three.js](https://threejs.org/) on WebGL2, with depth of field, bloom, soft shadows and baked ambient occlusion. The graphics level adapts to the device.
- **Chess engine:** a JavaScript engine with search, transposition table and opening variety. It runs in a web worker, so the table stays smooth while the computer thinks.
- **Models:** compressed into the page at build time and unpacked on load.
- **Sound:** every sound effect and the polka soundtrack are synthesized live with the Web Audio API. There are no audio files.
- **Packaging:** [esbuild](https://esbuild.github.io/) bundles everything, fonts included, into one HTML file.

## Credits and license

The game is released under the [MIT License](LICENSE).

It's built with:

- [three.js](https://github.com/mrdoob/three.js) (MIT)
- the [meshoptimizer](https://github.com/zeux/meshoptimizer) decoder (MIT)
- [fzstd](https://github.com/101arrowz/fzstd) (MIT)
- the fonts [Fredoka](https://fonts.google.com/specimen/Fredoka) and [Pacifico](https://fonts.google.com/specimen/Pacifico) (SIL Open Font License 1.1) and [Luckiest Guy](https://fonts.google.com/specimen/Luckiest+Guy) (Apache 2.0)

The built HTML carries a short notice for each of them (name, license and copyright), with links to the full license texts.
