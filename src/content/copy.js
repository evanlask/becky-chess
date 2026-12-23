// Every user-facing string lives here, so inside jokes are easy to add.
// A value can be a string or an array of variants: t() picks one at random.
// {placeholders} are filled from the vars object.

export const COPY = {
  app: {
    title: 'BECKY CHESS',
    tagline: 'Wiener Takes All™',
    stand: 'Becky’s Famous Franks',
    neon: 'BECKY’S',
    loading: ['Preheating the grill…', 'Plumping the franks…', 'Tucking in the pigs…', 'Squeezing the bottles…', 'Polishing the onion ring…', 'Waking up the wiener dogs…'],
    fireUp: 'Fire up the grill!',
    loadingLabel: 'Loading',
    noWebGL: 'This grill can’t do 3D. Try an up-to-date browser with hardware acceleration switched on. The franks will wait.',
    contextLost: 'Relighting the grill…',
  },

  menu: {
    vsAI: 'Grill the Computer',
    twoPlayer: 'Pass the Plate (2 Players)',
    meet: 'Meet the Dogs',
    rules: 'Rules of the Grill',
    settings: 'Condiments',
    resume: 'Back to the Grill',
    mainMenu: 'Main menu',
    opening: 'Now serving at {stand}',
  },

  setup: {
    heading: 'Pick your opponent',
    teamHeading: 'Choose your condiment',
    mustard: 'Team Mustard',
    ketchup: 'Team Ketchup',
    random: 'Flip a Frank',
    mustardNote: 'Moves first. Tangy. Classy.',
    ketchupNote: 'Moves second. Sweet. Unhinged.',
    nameLabel: 'Your name',
    defaultName: 'Challenger',
    p1Label: 'Team Mustard player',
    p2Label: 'Team Ketchup player',
    p1Default: 'Challenger 1',
    p2Default: 'Challenger 2',
    start: 'Let’s Grill!',
    spice: 'Spice level',
    vsTab: 'Grill the Computer',
    twoTab: 'Pass the Plate',
    modeGroup: 'Game type',
    twoHeading: 'Who’s grilling?',
    twoNote: 'One screen, two very hungry people. The camera swings to whoever’s turn it is.',
    back: 'Back',
    yourTeam: 'You’re Team {team}',
    aiTeam: '{ai} plays {team}',
    randomNote: 'Let fate squeeze.',
    randomSummary: '{random}: a frank decides your team.',
    randomToast: 'The frank landed on… {team}!',
  },

  ai: [
    { name: 'Lil’ Smokie', blurb: 'Just a little guy. Mostly guessing. Be gentle.' },
    { name: 'Ballpark Frank', blurb: 'Knows the rules. Distracted by the kiss cam.' },
    { name: 'Brad Wurst', blurb: 'Gym-bro bratwurst. Protein-forward. Occasionally thinks.' },
    { name: 'Madame Chicago', blurb: 'Dragged through the garden. Will judge your ketchup.' },
    { name: 'The Wurst-Case Scenario', blurb: 'Final boss. Has never been eaten.' },
  ],

  status: {
    yourTurn: ['Your turn, {name}. Make it saucy.', 'Your move, {name}. The grill is hot.', 'Go on, {name}. Squeeze something out.'],
    turnMustard: ['Team Mustard’s turn: cut the mustard.', 'Team Mustard, you’re up. Be tangy.'],
    turnKetchup: ['Team Ketchup’s turn: squeeze something out.', 'Team Ketchup, you’re up. Be saucy.'],
    aiThinking: ['{ai} is marinating on it…', '{ai} is thinking with its meat…', '{ai} is consulting the condiments…', '{ai} is slow-roasting a plan…'],
    check: ['CHECK! Your King’s in a pickle!', 'CHECK! Hold onto your buns!', 'CHECK! The King is sweating mustard.'],
    hint: ['Sniff sniff… try {san}.', 'The nose knows: {san}.'],
    hintThinking: 'Sniffing around…',
    illegal: ['The health inspector says no.', 'That move violates the health code.', 'Nope. That’s a code violation.'],
    illegalCheck: 'Your King would get eaten! The health inspector says no.',
    undo: 'Take-backsies granted.',
    promoteAsk: 'Graduation Day! What does this pig want to be?',
    doze: ['Zzz… the franks are dozing off.', 'Zzz… somebody poke the grill.', 'Snoozing on the job. Make a move!'],
  },

  pop: {
    capture: ['CHOMP!', 'NOM!', 'SNARFED!', 'BUN VOYAGE!', 'GULP!', 'MUNCH!'],
    enPassant: 'EN PASSAUCISSE!',
    castle: 'BUN-KER DOWN!',
    promote: 'GRADUATION DAY!',
    check: 'CHECK!',
    mate: 'CHECKMATE!',
    poke: ['Hey!', 'Watch the bun!', 'Ticklish!', 'Rude.'],
    poked5: 'Hey! Buy me dinner first.',
  },

  eggs: {
    rain: 'IT’S RAINING WIENERS!',
    cornOn: 'CORN DOG MODE!',
    cornOff: 'Back to the franks.',
  },

  result: {
    winTitle: 'CHECKMATE!',
    win: ['{name} Takes All!', 'Wiener: {name}!'],
    winSub: ['That’s a whole lotta relish.', 'Hot dog! What a game.'],
    loseTitle: 'CHECKMATE',
    lose: ['You got served… on a bun.', 'Ouch. That’s the wurst.', 'You’ve been relished.'],
    loseSub: '{ai} is licking the plate.',
    twoPWin: '{name} Takes All!',
    stalemate: 'Nobody wins. Everybody’s soggy.',
    threefold: 'Leftovers for the third night in a row.',
    fiftyMove: 'The grill went cold.',
    insufficient: 'Not enough meat left to finish the job.',
    agreed: 'Split the Bun.',
    resigned: '{name} threw in the napkin.',
    drawTitle: 'DRAW',
    reasonLabel: {
      checkmate: 'Checkmate',
      stalemate: 'Stalemate',
      threefold: 'Threefold repetition',
      'fifty-move': '50-move rule',
      'insufficient-material': 'Insufficient material',
      agreed: 'Draw agreed',
      resign: 'Resignation',
    },
    rematch: 'Seconds?',
    newGame: 'Fresh Batch',
    admire: 'Admire the Carnage',
  },

  actions: {
    undo: 'Take-backsies',
    hint: 'Sniff a Hint',
    resign: 'Throw in the Napkin',
    draw: 'Split the Bun?',
    flip: 'Flip the Dog',
    recenter: 'Recenter the Wiener',
    newGame: 'Fresh Batch',
    settings: 'Condiments',
    menu: 'Menu',
    mute: 'Hush the Polka',
    unmute: 'Bring Back the Polka',
    more: 'More',
    moreTitle: 'Extra Toppings',
    close: 'Close',
    receipt: 'Receipt',
  },

  // the phone action bar: one or two short words under each icon
  actionsShort: {
    undo: 'Oops',
    hint: 'Sniff',
    flip: 'Flip',
    recenter: 'Center',
    more: 'More',
  },

  confirm: {
    resignTitle: 'Admit defeat to a sausage?',
    resignYes: 'I’m stuffed',
    resignNo: 'Still hungry',
    newTitle: 'Toss this batch and start fresh?',
    newYes: 'Fresh batch!',
    newNo: 'Keep grilling',
    drawOffer2P: '{name} wants to split the bun. Deal?',
    drawYes: 'Split it',
    drawNo: 'No way, I’m hungry',
    drawAIAccept: '{ai} agrees to split the bun.',
    drawAIDecline: ['{ai} refuses. It smells blood… and mustard.', '{ai} says: “Not while I’m winning.”'],
  },

  receipt: {
    header: 'BECKY’S FAMOUS FRANKS',
    order: 'ORDER #{order}',
    footer: 'NO REFUNDS ON BLUNDERS',
    print: 'Print Receipt',
    copied: 'Receipt copied to clipboard as PGN!',
    empty: 'Nothing ordered yet.',
  },

  bag: {
    title: 'Doggy Bag',
    up: ['+{n} (up a whole bratwurst)', '+{n} (extra relish)', '+{n} (meat sweats incoming)'],
    upSmall: '+{n} (a nibble ahead)',
  },

  promo: {
    title: 'Graduation Day!',
    subtitle: 'Pick a new career for this little pig.',
    cancel: 'Not yet',
    Q: 'Queen',
    R: 'Rook',
    B: 'Bishop',
    N: 'Knight',
  },

  settings: {
    title: 'Condiments',
    graphics: 'Grill Power',
    graphicsOptions: { lite: 'Lite Bite', regular: 'Regular', footlong: 'Footlong', auto: 'Auto' },
    animSpeed: 'Animation speed',
    animOptions: { slow: 'Leisurely Lunch', normal: 'Snack Speed', fast: 'Speed Eater' },
    dollops: 'Show legal-move dollops',
    coords: 'Show board coordinates',
    autoQueen: 'Auto-graduate to Queen',
    cameraSwing: 'Swing the camera in 2-player mode',
    swipeOrbit: 'Two-finger swipe orbits the camera',
    invertOrbit: 'Invert swipe direction',
    reducedMotion: 'Reduced motion',
    sound: 'Sound effects',
    music: 'Polka',
    master: 'Master volume',
    done: 'Done',
    groups: { play: 'Gameplay', motion: 'Motion & Camera', graphics: 'Graphics', sound: 'Sound' },
    reducedOptions: { system: 'Match my device', on: 'On', off: 'Off' },
    musicOn: 'Play the polka',
    muted: 'Mute everything',
    graphicsNote: 'Auto picks the best fit for this device and steps down if the grill starts to smoke. Lite Bite is the gentlest on batteries and older machines.',
  },

  rules: {
    title: 'Rules of the Grill',
    intro: 'It’s chess. With hot dogs. Team Mustard moves first, then you take turns. Trap the other team’s King and you win.',
    sections: [
      { h: 'The goal', p: [
        'Put the other King in <b>check</b> (attack him) so he has no way out. That’s <b>checkmate</b>, and you take all.',
        'You can never make a move that leaves your own King in check. The health inspector won’t allow it.',
      ] },
      { h: 'How the dogs move', pieces: true },
      { h: 'Special moves', p: [
        '<b>Castling (“BUN-KER DOWN!”):</b> once a game, if the King and a Castle Squeezy haven’t moved and the squares between them are empty, the King slides two squares toward the rook and the rook hops over him. You can’t castle out of, through or into check.',
        '<b>En passant (“EN PASSAUCISSE!”):</b> if a pawn rushes two squares and lands right beside your pawn, you may capture it as if it had moved only one square. Only on the very next move.',
        '<b>Graduation Day:</b> a Pig in a Blanket that reaches the far side becomes a Queen, Rook, Bishop or Knight. Your choice.',
      ] },
      { h: 'When nobody wins', p: [
        '<b>Stalemate:</b> the player to move has no legal moves but isn’t in check. Everybody’s soggy.',
        '<b>Threefold repetition:</b> the same position shows up three times. Leftovers again.',
        '<b>The 50-move rule:</b> 50 moves each with no capture and no pawn move. The grill went cold.',
        '<b>Not enough meat:</b> neither side has enough pieces left to checkmate.',
        '<b>Split the Bun:</b> both players agree to a draw.',
      ] },
      { h: 'Controls', p: [
        '<b>Move:</b> pick a dog, then pick the square where it should go. Or just drag it there. Relish dollops show the legal moves; bite rings show captures.',
        '<b>Camera:</b> drag the table to spin around, and pinch (or scroll) to zoom. Two fingers dragging together also spin it.',
      ], keys: [
        ['{mod}Z or U', 'Take-backsies'], ['H', 'Sniff a Hint'], ['F', 'Flip the Dog'], ['R', 'Recenter the Wiener'],
        ['M', 'Mute'], ['N', 'Fresh Batch'], ['Esc', 'Close / back'],
      ] },
    ],
    credits: 'Built with three.js (MIT), the meshoptimizer decoder (MIT) and fzstd (MIT). Fonts: Fredoka and Pacifico (SIL OFL 1.1), Luckiest Guy (Apache 2.0). All dogs were harmed only emotionally.',
    done: 'Got it, let’s grill',
  },

  meet: {
    title: 'Meet the Dogs',
    back: 'Back',
    howMoves: 'How it moves',
    likes: 'Likes',
    dislikes: 'Dislikes',
    spin: 'Drag to spin him · poke for a reaction',
    secretTab: 'Secret',
    teamGroup: 'Team',
  },

  a11y: {
    moved: '{piece} {from} to {to}',
    captured: '{piece} takes {victim} on {to}',
    check: ', check',
    mate: ', checkmate',
    castled: '{team} castled {side}',
    promoted: '{piece} promoted to {to}',
  },
};

function lookup(key) {
  let v = COPY;
  for (const part of key.split('.')) {
    v = v?.[part];
    if (v === undefined) return undefined;
  }
  return v;
}

function fill(s, vars) {
  return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m)) : s;
}

/** Get a string by dotted key. Arrays pick a random variant. Missing keys return the key itself. */
export function t(key, vars) {
  const v = lookup(key);
  if (v === undefined) return key;
  if (Array.isArray(v)) return fill(String(v[Math.floor(Math.random() * v.length)]), vars);
  return typeof v === 'string' ? fill(v, vars) : v;
}
