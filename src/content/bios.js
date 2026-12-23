// Meet the Dogs: one entry per chess piece type. Keep it cheeky (PG-13) and hot-dog adjacent.
// `worth` uses the classic piece values, told in Pigs in Blankets (pawns).

export const BIO_ORDER = ['K', 'Q', 'B', 'N', 'R', 'P'];

export const BIOS = {
  K: {
    name: 'King Frank the Foot-Long',
    role: 'The King',
    worth: 'Priceless. Lose him and the cookout is over.',
    moves: 'One square in any direction. Once a game he can castle: he scoots two squares toward a Castle Squeezy, who hops over to guard him.',
    bio: 'Twelve glorious inches of royalty, crowned with a genuine onion ring. Moves one square at a time because, frankly, that’s a lot of sausage to haul.',
    likes: 'Onion rings, bodyguards, a firm bun',
    dislikes: 'Being in check, drafts, anyone eyeing his crown',
    team: {
      mustard: 'Grill-marked, dignified, and the mustache is 100% real.',
      ketchup: 'Glossy, pink and absolutely sure he’s the main character.',
    },
    stats: [['Royalty', 5], ['Hustle', 1], ['Mustache', 5]],
  },
  Q: {
    name: 'Queen Chicago Dog',
    role: 'The Queen · “Her Royal Relish”',
    worth: 'Worth about 9 Pigs in Blankets.',
    moves: 'Any distance in a straight line: up, down, sideways or diagonally. The most powerful dog on the grill.',
    bio: 'Her beehive is 100% neon relish, crowned with tomato, pickle and sport peppers. Goes anywhere, any distance, in heels. Team Ketchup’s queen wears ketchup, which is a crime in Chicago.',
    likes: 'Poppy seeds, dramatic entrances, being dragged through the garden',
    dislikes: 'Flat hair days, ketchup (allegedly)',
    team: {
      mustard: 'Classic Chicago. Yellow mustard only, as the law intended.',
      ketchup: 'Wears ketchup on purpose. Chicago has issued a warrant.',
    },
    stats: [['Range', 5], ['Sass', 5], ['Relish', 5]],
  },
  B: {
    name: 'Bishop Bratwurst',
    role: 'The Bishop · Head Chef',
    worth: 'Worth about 3 Pigs in Blankets.',
    moves: 'Any distance diagonally. He starts on one square color and stays on it forever. Chef’s rules.',
    bio: 'Head chef of Becky’s Famous Franks. Cuts everything on the bias, which is why he only moves diagonally. The toque adds four inches and zero humility.',
    likes: 'Sharp spatulas, perfect grill marks, a good diagonal',
    dislikes: 'Straight lines, raw buns, people who boil brats',
    team: {
      mustard: 'Insists on stone-ground mustard. Will tell you about it.',
      ketchup: 'Secretly loves ketchup. Do not tell the other chefs.',
    },
    stats: [['Knife Skills', 5], ['Humility', 1], ['Hat Height', 4]],
  },
  N: {
    name: 'Sir Wiener Dog',
    role: 'The Knight',
    worth: 'Worth about 3 Pigs in Blankets.',
    moves: 'In an L: two squares one way, then one square sideways. He’s the only dog who can hop over others.',
    bio: 'A dachshund in a bun, which is a hot dog in a hot dog. Moves in an L because he’s chasing his tail. The tail is a spring. Nobody knows why.',
    likes: 'Belly rubs, hopping over things, the word “walk”',
    dislikes: 'Mail carriers, straight lines, baths',
    team: {
      mustard: 'Very good boy. Sometimes chases his own zigzag.',
      ketchup: 'Also a very good boy. Has ketchup on his nose. Always.',
    },
    stats: [['Boing', 5], ['Loyalty', 5], ['Leg Length', 1]],
  },
  R: {
    name: 'Castle Squeezy',
    role: 'The Rook',
    worth: 'Worth about 5 Pigs in Blankets.',
    moves: 'Any distance in a straight line: up, down or sideways. Helps the King castle.',
    bio: 'A squeeze bottle built like a fortress. Charges in straight lines and castles with the King, squeezing in together. Do not stand in front of the nozzle.',
    likes: 'Open files, a good squeeze, standing guard',
    dislikes: 'Diagonals, clogged nozzles, that crusty bit on the cap',
    team: {
      mustard: 'Castle Mustard: tangy, sturdy, fully stocked.',
      ketchup: 'Castle Ketchup: sweet, fearless, makes that noise when nearly empty.',
    },
    stats: [['Squeeze', 5], ['Armor', 4], ['Subtlety', 1]],
  },
  P: {
    name: 'Pig in a Blanket',
    role: 'The Pawn',
    worth: 'Worth 1 Pig in a Blanket (it’s a whole thing).',
    moves: 'One square forward (two on its very first move). Captures one square diagonally forward. Reach the far side and it graduates into anything but a King.',
    bio: 'Wears sneakers for the long march. Small, brave, and wrapped up tight. Reach the far side and it graduates. They grow up so fast.',
    likes: 'Marching, cozy blankets, dreaming big',
    dislikes: 'Going backwards (literally can’t), en passant',
    team: {
      mustard: 'Tucked in with a mustard stripe. Ready to march.',
      ketchup: 'Tucked in with a ketchup stripe. Even readier.',
    },
    stats: [['Bravery', 5], ['Coziness', 5], ['Range', 1]],
  },
};

/** The secret menu: shown in Meet the Dogs only once Corn Dog Mode has been found. */
export const SECRET_BIOS = {
  C: {
    name: 'Corny the Corn Dog',
    role: 'Secret Menu',
    worth: 'Two bucks at the county fair. Priceless to the right person.',
    moves: 'However the badge says. Under the batter it’s still a King, Queen, Rook, Bishop, Knight or Pig, and it plays like one.',
    bio: 'Deep-fried, on a stick and never invited to the formal events. Shows up when someone enters a certain famous code.',
    likes: 'County fairs, a squiggle of mustard, being held by the stick',
    dislikes: 'Forks, formal events, anyone who calls it a “battered frank”',
    team: {
      mustard: 'Dipped in mustard, as nature intended.',
      ketchup: 'Dipped in ketchup. Some fair food judges have fainted.',
    },
    stats: [['Crunch', 5], ['Batter', 5], ['Dignity', 1]],
  },
};

/** Which piece portrait stands in for each AI opponent on the ladder (1-based level). */
export const AI_PORTRAITS = { 1: 'P', 2: 'N', 3: 'B', 4: 'Q', 5: 'K' };
