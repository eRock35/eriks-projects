/* Perch - the rules, in one file, run three times: in the page
 * (window.PerchCore), on the server and in the tests (require).
 *
 * A HOUSE is one household's December with a toy elf that "moves" every
 * night: the grown-ups put it somewhere new after bedtime and the children
 * find it in the morning. Perch is for the grown-ups: an idea for every
 * night up to Christmas Eve from what is actually in the house, a tick when
 * it has been moved (so two grown-ups never both forget), and a way out on
 * the morning nobody did.
 *
 * What is decided here: what a house may hold; the IDEAS (authored, every
 * one); which idea suits which night (`deal`: quick on school nights,
 * bigger at the weekend, nothing twice, only what the house has); every
 * change (one door, `act`); what each side is shown (`view`); the words.
 *
 * NO CLOCK AND NO DICE: "now", tonight's date, every link key and the seed
 * of every shuffle are handed in (tested), so the same input gives the same
 * plan in the page and on the server.
 *
 * NOTHING ABOUT ANYONE BUT A FIRST NAME: every text field passes `refuse`
 * (no email address, no link, no phone number, no markup). No child is
 * ever named or counted.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PerchCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var LIMITS = {
    name: 20,        // your first name
    elf: 20,         // the elf's name: "Pip"
    title: 60,       // "Pip's December"
    own: 140,        // an idea of your own, in your words
    nights: 45,      // the most nights one plan may hold
    keepDays: 60,    // kept this long after its last change, then it deletes itself
  };

  /* ------------------------------------------------------------------ *
   * What is in the house
   *
   * An idea is only offered when everything it needs is ticked here.
   * A fridge, shoes, a mug, a coat and a sofa are taken as read.
   * ------------------------------------------------------------------ */

  var PROPS = [
    ['tp', 'Toilet roll'], ['tape', 'Tape'], ['paper', 'Paper and crayons'], ['books', 'Books'], ['toys', 'Soft toys or dolls'],
    ['cars', 'Toy cars'], ['bricks', 'Building bricks'], ['game', 'A board game or cards'], ['socks', 'Odd socks'], ['tooth', 'Toothbrushes'],
    ['tree', 'A Christmas tree'], ['stocking', 'Stockings'], ['wrap', 'Wrapping paper'], ['candy', 'Candy canes'], ['cookies', 'Cookies'],
    ['marsh', 'Marshmallows'], ['cereal', 'Cereal'], ['flour', 'Flour'], ['fruit', 'Bananas or oranges'], ['string', 'String or ribbon'],
    ['sticky', 'Sticky notes'], ['marker', 'A dry-wipe marker'], ['photos', 'Framed photos'],
  ];
  // What most houses have: ticked to begin with, unticked in a tap.
  var COMMON = ['tp', 'tape', 'paper', 'books', 'toys', 'socks', 'tooth'];

  var EFFORTS = [[1, '30 seconds'], [2, '5 minutes'], [3, 'Go big']];
  var PACES = [['easy', 'Keep it easy'], ['mix', 'A mix'], ['big', 'Go big']];
  var PACE_HINT = {
    easy: '30-second moves on school nights, five minutes at the weekend. Nothing to clean up before school.',
    mix: 'Mostly quick on school nights, something bigger on Fridays and Saturdays.',
    big: 'Five minutes most nights, a proper scene every weekend.',
  };
  // [weeknight, weekend] -> the weight of each effort (1, 2, 3).
  var PACE_W = {
    easy: [[1, 0, 0], [1, 2, 0]],
    mix: [[3, 1, 0], [1, 2, 2]],
    big: [[1, 2, 0], [0, 1, 8]],
  };
  var HOST_ONLY = ['details', 'relink'];

  /* ------------------------------------------------------------------ *
   * The ideas
   *
   * Every one written by hand. {elf} becomes the elf's name.
   *   k     its key (stored on a night)
   *   t     what it is called
   *   how   how to set it up, in a sentence or two
   *   n     what it needs from PROPS ([] = nothing but the house)
   *   e     effort: 1 (30 seconds), 2 (5 minutes), 3 (go big)
   *   m     1 = there is something to clear up in the morning
   *   r     the room: k(itchen) l(iving) b(ath) h(all) d (bedroom) a(ny)
   *   note  what the elf "wrote" - to copy out by hand, if you like
   *   bye   1 = a goodbye, for the last night only
   * ------------------------------------------------------------------ */

  var IDEAS = [
    // Nothing needed.
    { k: 'fridge', t: 'Chilling in the fridge', how: 'Sit {elf} on a fridge shelf with a tea towel for a scarf, between the milk and the butter.', n: [], e: 1, r: 'k', note: 'Just like home. Brr!' },
    { k: 'shoes', t: 'The shoe train', how: 'Line up everyone’s shoes down the hall, nose to heel, with {elf} driving the front one.', n: [], e: 2, r: 'h', note: 'All aboard!' },
    { k: 'mug', t: 'Mug hot tub', how: 'Sit {elf} in a mug on the counter, arms over the rim, a folded napkin for a towel.', n: [], e: 1, r: 'k' },
    { k: 'plant', t: 'Jungle explorer', how: 'Tuck {elf} into a houseplant so only the face shows through the leaves.', n: [], e: 1, r: 'l' },
    { k: 'curtain', t: 'Curtain climber', how: 'Wedge {elf} halfway up the curtains, as if caught mid-climb.', n: [], e: 1, r: 'l' },
    { k: 'lamp', t: 'Lookout post', how: 'Perch {elf} on the highest shelf in the room, looking down at everyone.', n: [], e: 1, r: 'l', note: 'I can see everything from up here.' },
    { k: 'tv', t: 'Movie night', how: 'Sit {elf} on the sofa facing the TV with the remote in its lap and a cushion behind.', n: [], e: 1, r: 'l', note: 'I picked the film.' },
    { k: 'cupboard', t: 'Snack raid', how: 'Leave a kitchen cupboard open a crack with {elf} sitting inside among the snacks.', n: [], e: 1, r: 'k' },
    { k: 'coat', t: 'Coat pocket stowaway', how: 'Tuck {elf} into the pocket of a coat hanging by the door, head poking out.', n: [], e: 1, r: 'h' },
    { k: 'bath', t: 'Dry bath', how: 'Lay {elf} in the empty bath or sink with a flannel for a blanket.', n: [], e: 1, r: 'b' },
    { k: 'handle', t: 'Hanging about', how: 'Hang {elf} by the arms from a door handle the children use every morning.', n: [], e: 1, r: 'h' },
    { k: 'sofa', t: 'Tucked in', how: 'Lay {elf} on the sofa under a tea towel with a cushion for a pillow.', n: [], e: 1, r: 'l', note: 'Shh. Long night.' },
    { k: 'stairs', t: 'Ready to slide', how: 'Sit {elf} at the top of the bannister, or the edge of a shelf, as if about to slide down.', n: [], e: 1, r: 'h' },
    { k: 'mirror', t: 'Admiring the view', how: 'Sit {elf} facing the bathroom mirror, nose almost touching the glass.', n: [], e: 1, r: 'b' },
    { k: 'laundry', t: 'Laundry day', how: 'Have {elf} peek out of the washing basket, or from inside the washing machine door.', n: [], e: 1, r: 'b' },
    { k: 'cutlery', t: 'Cutlery drawer nap', how: 'Lay {elf} in the cutlery drawer under a napkin, between the forks and the spoons.', n: [], e: 1, r: 'k' },
    { k: 'breakfast', t: 'Breakfast is served', how: 'Set the table for breakfast - bowls, spoons, the cereal box - with {elf} sitting at the head.', n: [], e: 2, r: 'k', note: 'Breakfast is on me.' },
    { k: 'window', t: 'Watching for snow', how: 'Sit {elf} on the windowsill looking out, chin on the glass.', n: [], e: 1, r: 'l', note: 'Any snow yet?' },
    { k: 'hat', t: 'Hat thief', how: 'Sit {elf} inside a woolly hat by the front door, or wearing it.', n: [], e: 1, r: 'h' },
    { k: 'glasses', t: 'Borrowed glasses', how: 'Balance a grown-up’s glasses or sunglasses on {elf} and prop it on the arm of the sofa.', n: [], e: 1, r: 'l' },
    { k: 'bag', t: 'Ready for school', how: 'Zip {elf} into a school bag by the door with just the head out.', n: [], e: 1, r: 'h', note: 'Can I come too? (I know, I know. I have to stay.)' },
    { k: 'pans', t: 'Pan drummer', how: 'Turn three pans upside down on the floor and give {elf} two wooden spoons.', n: [], e: 2, r: 'k' },
    { k: 'fort', t: 'Cushion fort', how: 'Build a small fort from sofa cushions and a blanket, with {elf} keeping guard at the door.', n: [], e: 3, r: 'l', note: 'Password?' },
    { k: 'upside', t: 'Upside-down day', how: 'Turn things upside down - cushions, cups on the table, a picture or two - and hang {elf} upside down from a chair.', n: [], e: 3, m: 1, r: 'l' },
    { k: 'tissue', t: 'Tissue box bed', how: 'Make a bed in a tissue box: {elf} inside, one tissue pulled up as a blanket.', n: [], e: 1, r: 'd' },
    { k: 'hide', t: 'Hide and seek', how: 'Hide {elf} somewhere tricky - behind a cushion, in a boot - with one foot showing.', n: [], e: 1, r: 'a', note: 'Bet you can’t find me.' },
    { k: 'glove', t: 'Oven glove sleeping bag', how: 'Slide {elf} into an oven glove on the kitchen counter, head on the cuff.', n: [], e: 1, r: 'k' },
    // Needs something.
    { k: 'tpslide', t: 'Toilet-roll slide', how: 'Unroll a toilet roll down the stairs or off the sofa, with {elf} riding the roll at the top.', n: ['tp'], e: 2, m: 1, r: 'h' },
    { k: 'tptree', t: 'Decorated the tree', how: 'Wind toilet roll round and round the Christmas tree like tinsel, and sit {elf} underneath holding the end.', n: ['tp', 'tree'], e: 3, m: 1, r: 'l', note: 'I helped decorate.' },
    { k: 'angel', t: 'Snow angel', how: 'Shake flour onto a baking tray, lay {elf} in it and sweep the arms and legs to make a snow angel.', n: ['flour'], e: 2, m: 1, r: 'k' },
    { k: 'marshbath', t: 'Marshmallow bath', how: 'Fill a bowl with marshmallows and sink {elf} in up to the shoulders.', n: ['marsh'], e: 1, r: 'k' },
    { k: 'snowball', t: 'Snowball fight', how: 'Two walls of books or bricks, {elf} behind one and the soft toys behind the other, marshmallows scattered in between.', n: ['marsh', 'toys'], e: 3, m: 1, r: 'l' },
    { k: 'cereal', t: 'Spelled it out', how: 'Write HI - or an initial - on the table in cereal, with {elf} sitting by the open box.', n: ['cereal'], e: 2, m: 1, r: 'k' },
    { k: 'traffic', t: 'Traffic jam', how: 'Line the toy cars up bumper to bumper across the floor with {elf} riding the one at the front.', n: ['cars'], e: 1, r: 'l' },
    { k: 'builder', t: 'Master builder', how: 'Build a small tower or an initial out of bricks and sit {elf} beside it holding the last one.', n: ['bricks'], e: 2, r: 'l' },
    { k: 'story', t: 'Story time', how: 'Sit the soft toys in a half circle with {elf} in the middle and a picture book open in its lap.', n: ['toys', 'books'], e: 2, r: 'd' },
    { k: 'sleepover', t: 'Sleepover', how: 'Lay the soft toys in a row under a tea towel with {elf} in the middle.', n: ['toys'], e: 1, r: 'd' },
    { k: 'snowflake', t: 'Paper snowflakes', how: 'Cut two paper snowflakes, tape them to a window, and sit {elf} below with the offcuts.', n: ['paper', 'tape'], e: 3, r: 'l' },
    { k: 'artist', t: 'Portrait artist', how: 'Draw a quick stick-figure family on paper and prop {elf} beside it with a crayon.', n: ['paper'], e: 2, r: 'k', note: 'I drew you!' },
    { k: 'letter', t: 'Post for the North Pole', how: 'Lay out paper and crayons with {elf} sitting on top, ready to carry a letter.', n: ['paper'], e: 1, r: 'k', note: 'Write to the boss - I will deliver it tonight.' },
    { k: 'taped', t: 'Caught!', how: 'Tape {elf} to a wall or a door at child height, as if the toys had caught it.', n: ['tape'], e: 1, r: 'a', note: 'Help!' },
    { k: 'zip', t: 'Zip line', how: 'Run string from a curtain rail to a chair and hang {elf} from it by a loop of tape, halfway down.', n: ['string', 'tape'], e: 3, r: 'l' },
    { k: 'stickies', t: 'Sticky-note takeover', how: 'Cover a door or the bathroom mirror in sticky notes, a smiley on each, and stick {elf} in the middle.', n: ['sticky'], e: 3, m: 1, r: 'b' },
    { k: 'tower', t: 'Book mountain', how: 'Stack five or six books into a wobbly mountain and sit {elf} on the summit.', n: ['books'], e: 1, r: 'l' },
    { k: 'bookworm', t: 'Fell asleep reading', how: 'Lay {elf} face down in the middle of an open picture book.', n: ['books'], e: 1, r: 'd' },
    { k: 'garden', t: 'Candy cane garden', how: 'Push candy canes into the soil of a plant pot, or line them along a windowsill, with {elf} sitting beside them.', n: ['candy'], e: 2, r: 'l', note: 'I planted magic seeds. Look what grew.' },
    { k: 'hook', t: 'Candy cane swing', how: 'Hook a candy cane over a branch of the tree and hang {elf} from it.', n: ['candy', 'tree'], e: 1, r: 'l' },
    { k: 'crumbs', t: 'Cookie thief', how: 'Leave one cookie with a bite out of it on a plate, crumbs around, and {elf} lying beside it.', n: ['cookies'], e: 1, m: 1, r: 'k', note: 'It wasn’t me.' },
    { k: 'intree', t: 'Hiding in the tree', how: 'Push {elf} deep into the branches of the tree so only the hat shows.', n: ['tree'], e: 1, r: 'l' },
    { k: 'stocking', t: 'Stocking sleeping bag', how: 'Slide {elf} into a stocking, head out, and hang it back where it was.', n: ['stocking'], e: 1, r: 'l' },
    { k: 'wrapped', t: 'Wrapped the remote', how: 'Wrap something ordinary - the TV remote, a shoe, the cereal box - and leave {elf} sitting on it with the tape.', n: ['wrap', 'tape'], e: 2, r: 'l', note: 'An early present.' },
    { k: 'sockbag', t: 'Sock sleeping bag', how: 'Tuck {elf} into an odd sock on a child’s pillow or the arm of a chair.', n: ['socks'], e: 1, r: 'd' },
    { k: 'sockline', t: 'Washing line', how: 'Tie string between two chairs and hang odd socks over it, with {elf} hanging on at the end.', n: ['socks', 'string'], e: 2, r: 'l' },
    { k: 'brush', t: 'Brushing up', how: 'Stand the toothbrushes in a row by the sink with {elf} holding the smallest.', n: ['tooth'], e: 1, r: 'b', note: 'Two minutes. I am timing you.' },
    { k: 'gamenight', t: 'Game night', how: 'Set out a board game or a hand of cards mid-game: {elf} against a toy, {elf} winning.', n: ['game'], e: 2, r: 'l' },
    { k: 'faces', t: 'Fruit with faces', how: 'Draw a face on every banana or orange in the bowl and sit {elf} among them with the pen.', n: ['fruit'], e: 2, r: 'k', note: 'They looked bored.' },
    { k: 'message', t: 'Mirror message', how: 'Write a short hello on the bathroom mirror in dry-wipe marker and sit {elf} below it.', n: ['marker'], e: 1, r: 'b' },
    { k: 'moustache', t: 'Moustaches all round', how: 'Draw moustaches on the glass of the family photos in dry-wipe marker, and leave {elf} holding the pen.', n: ['marker', 'photos'], e: 2, r: 'l' },
    { k: 'photobomb', t: 'Photobomb', how: 'Stand {elf} among the framed family photos as if it had always been in the family.', n: ['photos'], e: 1, r: 'l' },
    { k: 'fishing', t: 'Gone fishing', how: 'Tie string to a spoon for a rod and sit {elf} on the edge of the sink, fishing.', n: ['string'], e: 2, r: 'b' },
    // The last night only.
    { k: 'byedoor', t: 'Packed for home', how: 'Sit {elf} by the front door with a sock for a suitcase and a goodbye note.', n: [], e: 1, r: 'h', bye: 1, note: 'Back to the North Pole tonight. You were wonderful. See you next year.' },
    { k: 'byeplate', t: 'One last breakfast', how: 'Sit {elf} on a breakfast plate with a goodbye note folded under one arm.', n: [], e: 1, r: 'k', bye: 1, note: 'Tonight I ride home on the sleigh. Be kind to each other. Until next year.' },
    { k: 'byetree', t: 'Under the tree', how: 'Sit {elf} under the tree facing the room, a goodbye note propped against the nearest present.', n: ['tree'], e: 2, r: 'l', bye: 1, note: 'My work here is done. Merry Christmas - I will be back next December.' },
  ];
  var BY_KEY = {};
  IDEAS.forEach(function (i) { BY_KEY[i.k] = i; });

  // The morning nobody moved it: something true-sounding to say, and never
  // a fib that blames a child.
  var EXCUSES = [
    '{elf} must love that spot - it has the best view of the whole room.',
    'Elves stay put when someone gets up in the night. Somebody was awake!',
    'It was too foggy to fly to the North Pole last night, so {elf} stayed right here.',
    '{elf} is testing whether anyone notices. You noticed. Well spotted.',
    'Even elves need a night off. {elf} was resting up for the big day.',
    'The report to the North Pole was so good it took all night to write.',
    '{elf} did move - there and back again, very carefully, to see if you could tell.',
    'Elves freeze when they hear a noise. It must have been a noisy night.',
    'That is the warmest spot in the house. Would you move?',
    'Santa asked every elf to stay at their post last night. Extra watching.',
    '{elf} was waiting for you to find something first. Look again after breakfast.',
    'Too much magic was used on the last move. It needed a night to recharge.',
  ];
  // The decoy: what the screen turns into when small feet are on the stairs.
  var DECOY = ['Milk', 'Eggs', 'Bread', 'Butter', 'Bananas', 'Pasta', 'Tinned tomatoes', 'Onions', 'Cheese', 'Washing-up liquid', 'Kitchen roll', 'Bin bags'];

  function fail(status, message, extra) {
    var e = new Error(message);
    e.status = status; e.expose = true;
    if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) e[k] = extra[k];
    return e;
  }
  function own(o, k) { return Boolean(o) && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k); }
  function isObj(v) { return Boolean(v) && typeof v === 'object' && !Array.isArray(v); }
  function clone(v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); }
  function ideaOf(k) { return typeof k === 'string' && own(BY_KEY, k) ? BY_KEY[k] : null; }
  function propOf(k) { for (var i = 0; i < PROPS.length; i++) if (PROPS[i][0] === k) return PROPS[i]; return null; }
  function paceOf(k) { for (var i = 0; i < PACES.length; i++) if (PACES[i][0] === k) return PACES[i]; return null; }
  function effortLabel(e) { return (EFFORTS[(Number(e) || 1) - 1] || EFFORTS[0])[1]; }

  /* ------------------------------------------------------------------ *
   * Text
   * ------------------------------------------------------------------ */

  // Control characters, zero-width and bidirectional marks.
  var INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F­؜ᅟᅠ឴឵᠎​-‏‪-‮⁠-⁯ㅤ︀-️﻿ﾠ]/g;
  function str(v) { return typeof v === 'string' ? v : (typeof v === 'number' && isFinite(v) ? String(v) : ''); }
  function line(v, max) {
    var s = str(v).slice(0, (max || 200) * 8).replace(/<[^>]*>?/g, ' ').replace(/[<>]/g, ' ').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
    var cps = Array.from(s);
    return cps.length > max ? cps.slice(0, max).join('').trim() : s;
  }
  function esc(v) { return str(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
  /** Why a piece of free text is not kept - or ''. */
  function refuse(v) {
    var s = str(v);
    if (/[@＠﹫]/.test(s)) return 'No email addresses, please - Perch keeps first names and ideas, nothing else.';
    if (/[a-z][a-z0-9+.-]*:\/\/|\bwww\./i.test(s)) return 'No links, please.';
    if (/\p{Nd}(?:[\s.\-()]*\p{Nd}){6}/u.test(s)) return 'No phone numbers or long numbers, please.';
    if (/[<>]/.test(s)) return 'No markup, please.';
    return '';
  }
  /** A text field: refused with a reason, or cleaned to `max`. */
  function field(v, max, label) {
    var why = refuse(v);
    if (why) throw fail(400, (label ? label + ': ' : '') + why);
    return line(v, max);
  }
  function nameLike(v, max) {
    var s = line(v, max * 2).replace(/[^\p{L}\p{M}\p{Nd}' ’.&-]/gu, ' ').replace(/\s+/g, ' ').replace(/^[ '.’&-]+|[ '’&-]+$/g, '').trim();
    s = Array.from(s).slice(0, max).join('').trim();
    return /\p{L}/u.test(s) ? s : '';
  }
  /** Your own first name - or ''. */
  function cleanName(v) { return refuse(v) ? '' : nameLike(str(v).replace(/\p{Nd}/gu, ' '), LIMITS.name); }
  /** The elf's name: refused with a reason, or cleaned ('' = "the elf"). */
  function cleanElf(v) {
    var why = refuse(v);
    if (why) throw fail(400, 'The elf’s name: ' + why);
    return nameLike(v, LIMITS.elf);
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function listOf(a, max) {
    a = a.slice(); max = max || 6;
    if (a.length > max) { var more = a.length - (max - 1); a = a.slice(0, max - 1); a.push(more + ' more'); }
    return a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
  }
  /** An idea's words with the elf's name in them. At the start of a
   *  sentence a nameless elf is "The elf". */
  function fill(text, elf) {
    var name = str(elf);
    return str(text).replace(/(^|[.!?]\s+)\{elf\}/g, function (_m, lead) { return lead + (name || 'The elf'); }).replace(/\{elf\}/g, name || 'the elf');
  }

  /* ------------------------------------------------------------------ *
   * Ids, days and the link
   * ------------------------------------------------------------------ */

  function isHouseId(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{16}$/.test(v); }
  function isKey(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{22}$/.test(v); }
  var KEY_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
  function newKey(rand) { var s = ''; for (var i = 0; i < 22; i++) s += KEY_CHARS[rand(KEY_CHARS.length)]; return s; }
  /** The link for the other grown-up. Everything after the # stays in the
   *  browser. */
  function joinLink(here, id, k) { return here + '#join=' + id + '.' + k; }
  function parseJoin(hash) {
    var m = /^#?join=([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(str(hash));
    return m ? { id: m[1], k: m[2] } : null;
  }
  function ymd(day) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(day)); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; }
  function utc(day) { var p = ymd(day); return p ? Date.UTC(p[0], p[1] - 1, p[2]) : NaN; }
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function dayFrom(ms) { var d = new Date(ms); return d.getUTCFullYear() + '-' + two(d.getUTCMonth() + 1) + '-' + two(d.getUTCDate()); }
  /** A real calendar day, 'YYYY-MM-DD' - or ''. */
  function cleanDay(v) {
    var p = ymd(v);
    return p && p[0] >= 2020 && p[0] <= 2100 && dayFrom(utc(v)) === v ? v : '';
  }
  function addDays(day, n) { return dayFrom(utc(day) + n * 86400000); }
  function daysBetween(a, b) { return Math.round((utc(b) - utc(a)) / 86400000); }
  function dow(day) { return new Date(utc(day)).getUTCDay(); }
  var DOWS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var DOWS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  /** "Mon, Dec 8" */
  function dayWords(day, long) { var p = ymd(day); return p ? (long ? DOWS_LONG : DOWS)[dow(day)] + ', ' + MONTHS[p[1] - 1] + ' ' + p[2] : ''; }
  /** Nobody has to be at school the morning after a Friday or a Saturday. */
  function isWeekend(day) { var d = dow(day); return d === 5 || d === 6; }
  /** The key of a night inside a house: 'd20261208'. */
  function nightKey(day) { return 'd' + str(day).replace(/-/g, ''); }
  function isNightKey(k) { return typeof k === 'string' && /^d\d{8}$/.test(k) && Boolean(cleanDay(k.slice(1, 5) + '-' + k.slice(5, 7) + '-' + k.slice(7, 9))); }
  function dayOfKey(k) { return k.slice(1, 5) + '-' + k.slice(5, 7) + '-' + k.slice(7, 9); }
  /** The elf's season: mid-November to Christmas Eve. -> {ok, year, end}. */
  function seasonOf(day) {
    var p = ymd(cleanDay(day));
    if (!p) return { ok: false, year: 0, end: '' };
    var ok = (p[1] === 11 && p[2] >= 15) || (p[1] === 12 && p[2] <= 24);
    return { ok: ok, year: p[0], end: p[0] + '-12-24' };
  }
  /** Which night a phone's clock means. Before 5am it is still last
   *  night; from 5am to noon it is the morning after (so the page asks
   *  whether the elf moved); after that, tonight.
   *  -> {night: 'YYYY-MM-DD', morning: bool} */
  function whenOf(localDay, hour) {
    var day = cleanDay(localDay), h = Number(hour);
    if (!day) return { night: '', morning: false };
    if (h >= 0 && h < 5) return { night: addDays(day, -1), morning: false };
    return { night: day, morning: h >= 5 && h < 12 };
  }
  function expired(doc, nowMs) {
    var at = Date.parse(doc && doc.updatedAt);
    return !isFinite(at) || nowMs - at > LIMITS.keepDays * 86400000;
  }

  /* ------------------------------------------------------------------ *
   * What a house may hold
   * ------------------------------------------------------------------ */

  function defaultTitle(elf) { return (elf ? elf + '’s' : 'The elf’s') + ' December'; }
  /** What is in the house: known keys only, each once, in PROPS' order. */
  function cleanHave(v) {
    var set = {};
    (Array.isArray(v) ? v : []).slice(0, 100).forEach(function (k) { if (propOf(k)) set[k] = 1; });
    return PROPS.map(function (p) { return p[0]; }).filter(function (k) { return set[k]; });
  }
  /** The details: {title, elf, pace}. */
  function cleanHouse(b) {
    b = isObj(b) ? b : {};
    var elf = cleanElf(b.elf);
    var title = field(b.title, LIMITS.title, 'The name') || defaultTitle(elf);
    return { title: title, elf: elf, pace: paceOf(str(b.pace)) ? str(b.pace) : 'mix' };
  }
  /** Every night of a plan, first to last. */
  function daysOf(start, end) {
    var out = [], a = cleanDay(start), b = cleanDay(end);
    if (!a || !b) return out;
    for (var d = a; d <= b && out.length < LIMITS.nights; d = addDays(d, 1)) out.push(d);
    return out;
  }
  function nightOf(doc, day) { var k = nightKey(day); return isObj(doc.nights) && own(doc.nights, k) && isObj(doc.nights[k]) ? doc.nights[k] : null; }

  /* ------------------------------------------------------------------ *
   * Dealing ideas to nights
   * ------------------------------------------------------------------ */

  /** A small seeded shuffle (mulberry32): the seed is handed in. */
  function rng(seed) {
    var a = (Number(seed) || 0) >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function usable(idea, have) { for (var i = 0; i < idea.n.length; i++) if (have.indexOf(idea.n[i]) < 0) return false; return true; }
  /** Which idea was last used on which day: {<key>: 'YYYY-MM-DD'}. */
  function usedIn(doc) {
    var out = {};
    Object.keys(isObj(doc.nights) ? doc.nights : {}).forEach(function (k) {
      var n = doc.nights[k];
      if (isNightKey(k) && isObj(n) && ideaOf(n.idea)) { var d = dayOfKey(k); if (!out[n.idea] || out[n.idea] < d) out[n.idea] = d; }
    });
    return out;
  }
  /** One idea for one night.
   *    used     {<key>: day} - never offered while anything else is left
   *    prevRoom the room of the night before (two nights running in one
   *             room is made unlikely)
   *    opts     {effort: only this effort, not: a key to avoid}
   *  The last night of the plan is always a goodbye. With nothing unused
   *  left, the idea used longest ago comes round again. */
  function pick(doc, day, rand, used, prevRoom, opts) {
    opts = opts || {};
    var have = cleanHave(doc.have), last = day === doc.end, pace = paceOf(doc.pace) ? doc.pace : 'mix';
    var w = PACE_W[pace][isWeekend(day) ? 1 : 0];
    var pool = IDEAS.filter(function (i) { return Boolean(i.bye) === last && usable(i, have) && i.k !== opts.not; });
    var fresh = pool.filter(function (i) { return !used[i.k]; });
    function weigh(list, byPace) {
      return list.map(function (i) {
        var x = byPace ? w[i.e - 1] : 1;
        if (opts.effort) x = i.e === opts.effort ? 1 : 0;
        // Nothing to clear up before school on an easy plan.
        if (byPace && i.m && pace === 'easy' && !isWeekend(day)) x = 0;
        if (x && prevRoom && i.r === prevRoom && i.r !== 'a') x *= 0.25;
        return [i, x];
      }).filter(function (p) { return p[1] > 0; });
    }
    var c = last ? weigh(fresh, false) : weigh(fresh, true);
    if (!c.length && !opts.effort) c = weigh(fresh, false);
    if (!c.length && opts.effort) return null;
    if (!c.length) {
      // Everything has been used: the one used longest ago.
      var old = pool.slice().sort(function (a, b) { return (used[a.k] || '') < (used[b.k] || '') ? -1 : (used[a.k] || '') > (used[b.k] || '') ? 1 : 0; });
      return old[0] || null;
    }
    var total = c.reduce(function (n, p) { return n + p[1]; }, 0), at = rand() * total;
    for (var j = 0; j < c.length; j++) { at -= c[j][1]; if (at < 0) return c[j][0]; }
    return c[c.length - 1][0];
  }
  /** An idea for each of `days` (in order), given what the rest of the
   *  plan already holds. -> {<day>: key} */
  function deal(doc, days, seed) {
    var rand = rng(seed), used = usedIn(doc), out = {};
    // What is being re-dealt is free to use again.
    days.forEach(function (d) { var n = nightOf(doc, d); if (n && ideaOf(n.idea) && used[n.idea] === d) delete used[n.idea]; });
    days.forEach(function (d) {
      var before = addDays(d, -1), pn = own(out, before) ? { idea: out[before] } : nightOf(doc, before);
      var prev = pn && ideaOf(pn.idea) ? ideaOf(pn.idea).r : '';
      var i = pick(doc, d, rand, used, prev);
      if (i) { out[d] = i.k; used[i.k] = d; }
    });
    return out;
  }

  /* ------------------------------------------------------------------ *
   * Where things stand
   *
   * Nothing derived is stored: which night is tonight, what was missed and
   * how many are left are worked out here on every read. `tonight` is the
   * night the reader's own clock means (whenOf) - or '' for no clock.
   * ------------------------------------------------------------------ */

  function nightRow(doc, day, tonight) {
    var n = nightOf(doc, day) || {}, idea = ideaOf(n.idea), elf = str(doc.elf);
    var row = {
      day: day, key: nightKey(day), idea: idea ? idea.k : '', own: idea ? '' : str(n.own),
      title: idea ? idea.t : (str(n.own) ? 'Your own idea' : ''), how: idea ? fill(idea.how, elf) : str(n.own), note: idea && idea.note ? fill(idea.note, elf) : '',
      needs: idea ? idea.n.map(function (k) { return propOf(k)[1]; }) : [], effort: idea ? idea.e : 0, mess: Boolean(idea && idea.m), bye: Boolean(idea && idea.bye),
      lock: Boolean(n.lock), done: Number(n.done) || 0, by: str(n.by), weekend: isWeekend(day), last: day === doc.end,
      past: Boolean(tonight) && day < tonight, tonight: Boolean(tonight) && day === tonight,
    };
    row.set = Boolean(row.idea || row.own);
    row.missed = row.past && !row.done;
    return row;
  }
  function state(doc, tonight) {
    tonight = cleanDay(tonight);
    var days = daysOf(doc.start, doc.end), nights = days.map(function (d) { return nightRow(doc, d, tonight); });
    var done = nights.filter(function (n) { return n.done; }).length;
    var at = tonight ? days.indexOf(tonight) : -1;
    return {
      nights: nights, n: nights.length, done: done,
      before: Boolean(tonight) && days.length > 0 && tonight < days[0], over: Boolean(tonight) && days.length > 0 && tonight > days[days.length - 1],
      now: at >= 0 ? nights[at] : null, last: at > 0 ? nights[at - 1] : null, next: at >= 0 && at + 1 < nights.length ? nights[at + 1] : null,
      left: at >= 0 ? nights.length - at : 0, unset: nights.filter(function (n) { return !n.set && !n.past; }).length,
      finished: nights.length > 0 && nights[nights.length - 1].done > 0,
    };
  }
  /** "17 nights to go, Christmas Eve included" - said plainly. */
  function leftText(s) {
    if (s.finished) return 'All done for this year';
    if (s.over) return 'Christmas Eve has passed';
    if (s.before) return 'Starts ' + dayWords(s.nights[0].day);
    if (s.left === 1) return 'The last night';
    return s.left + ' nights to go';
  }
  /** Something to say on the morning it did not move. `n` picks which. */
  function excuse(doc, n) { return fill(EXCUSES[((Number(n) || 0) % EXCUSES.length + EXCUSES.length) % EXCUSES.length], str(doc.elf)); }
  /** Every idea, as the house would see it: usable now, used on which day. */
  function library(doc) {
    var have = cleanHave(doc.have), used = usedIn(doc), elf = str(doc.elf);
    return IDEAS.map(function (i) {
      var missing = i.n.filter(function (k) { return have.indexOf(k) < 0; }).map(function (k) { return propOf(k)[1]; });
      return { k: i.k, title: i.t, how: fill(i.how, elf), note: i.note ? fill(i.note, elf) : '', needs: i.n.map(function (k) { return propOf(k)[1]; }), effort: i.e, mess: Boolean(i.m), bye: Boolean(i.bye), ok: !missing.length, missing: missing, used: used[i.k] || '' };
    });
  }
  /** The whole plan in words, to paste or print. Never the word a child
   *  could read over a shoulder in a notification: it starts with the
   *  house's own title. */
  function planText(doc) {
    var s = state(doc, ''), out = [str(doc.title)];
    s.nights.forEach(function (n) { out.push((n.done ? '[x] ' : '[ ] ') + dayWords(n.day) + ' - ' + (n.idea ? n.title : n.own || 'nothing yet')); });
    return out.join('\n');
  }

  /* ------------------------------------------------------------------ *
   * One door: every change to a house
   *
   * act(doc, action, ctx) -> {set: {<dotted key>: value}, del: [<dotted key>]}
   * ctx: {now, seed, keys: [...], who, role}. Nothing here reads a clock
   * or rolls a die. `who` is the first name of whoever is tapping (the
   * server decides it), `role` is 'host' or 'partner'.
   * ------------------------------------------------------------------ */

  function needDay(doc, v) {
    var day = cleanDay(v);
    if (!day || day < doc.start || day > doc.end) throw fail(404, 'That night is not in this plan.');
    return day;
  }
  function open(doc, day) {
    var n = nightOf(doc, day) || {};
    if (n.done) throw fail(409, 'That night is ticked as moved - untick it to change the idea.');
    return n;
  }
  function act(doc, a, ctx) {
    a = isObj(a) ? a : {};
    var t = str(a.t), set = {}, del = [], day, n, key, i;
    if (HOST_ONLY.indexOf(t) >= 0 && ctx.role !== 'host') throw fail(403, 'Only whoever started the plan can do that.');
    switch (t) {
      case 'details': {
        var d = cleanHouse(a);
        set.title = d.title; set.elf = d.elf; set.pace = d.pace;
        break;
      }
      case 'have': {
        if (!Array.isArray(a.have)) throw fail(400, 'Tick what is in the house.');
        set.have = cleanHave(a.have);
        break;
      }
      case 'plan': {
        // (Re)deal every night from `from` on that is not locked and not
        // already moved. Earlier nights are history and stay.
        var from = needDay(doc, a.from);
        var days = daysOf(from, doc.end).filter(function (dd) { var x = nightOf(doc, dd); return !(x && (x.lock || x.done)); });
        if (!days.length) throw fail(400, 'Every night left is locked or already moved.');
        var dealt = deal(doc, days, ctx.seed);
        days.forEach(function (dd) {
          var x = nightOf(doc, dd);
          if (!own(dealt, dd)) return;
          set['nights.' + nightKey(dd) + '.idea'] = dealt[dd];
          if (x && x.own !== undefined) del.push('nights.' + nightKey(dd) + '.own');
        });
        break;
      }
      case 'swap': {
        // Another idea for one night: not the one it has, not one used
        // elsewhere, and - if asked - of one effort only.
        day = needDay(doc, a.day); n = open(doc, day); key = 'nights.' + nightKey(day) + '.';
        var effort = a.effort === undefined || a.effort === null || a.effort === 0 ? 0 : a.effort;
        if (effort !== 0 && [1, 2, 3].indexOf(effort) < 0) throw fail(400, 'Pick 30 seconds, 5 minutes or go big.');
        var used = usedIn(doc), pn = nightOf(doc, addDays(day, -1));
        i = pick(doc, day, rng(ctx.seed), used, pn && ideaOf(pn.idea) ? ideaOf(pn.idea).r : '', { effort: effort, not: ideaOf(n.idea) ? n.idea : '' });
        if (!i) throw fail(400, effort ? 'No unused ' + effortLabel(effort).toLowerCase() + ' idea fits what is in the house. Try another, or tick more under Ideas.' : 'There is nothing else to offer - tick more of what is in the house under Ideas.');
        set[key + 'idea'] = i.k;
        if (n.own !== undefined) del.push(key + 'own');
        break;
      }
      case 'set': {
        // A particular idea, picked from the library.
        day = needDay(doc, a.day); n = open(doc, day); key = 'nights.' + nightKey(day) + '.';
        i = ideaOf(a.idea);
        if (!i) throw fail(400, 'Perch does not know that idea.');
        if (Boolean(i.bye) !== (day === doc.end)) throw fail(400, i.bye ? 'A goodbye is for the last night.' : 'The last night is for a goodbye.');
        set[key + 'idea'] = i.k;
        if (n.own !== undefined) del.push(key + 'own');
        // Already on another night that has not happened yet? The two
        // nights trade, so the plan never holds an idea twice by accident.
        // (A night already moved keeps its history: a repeat is your call.)
        daysOf(doc.start, doc.end).forEach(function (other) {
          var o = nightOf(doc, other), ok = 'nights.' + nightKey(other) + '.';
          if (other === day || !o || o.idea !== i.k || o.done) return;
          if (ideaOf(n.idea) && n.idea !== i.k) set[ok + 'idea'] = n.idea;
          else { del.push(ok + 'idea'); if (o.lock !== undefined) del.push(ok + 'lock'); }
        });
        break;
      }
      case 'own': {
        day = needDay(doc, a.day); n = open(doc, day); key = 'nights.' + nightKey(day) + '.';
        var text = field(a.text, LIMITS.own, 'Your idea');
        if (!text) throw fail(400, 'Type your idea.');
        set[key + 'own'] = text;
        if (n.idea !== undefined) del.push(key + 'idea');
        break;
      }
      case 'lock': {
        day = needDay(doc, a.day); n = nightOf(doc, day) || {}; key = 'nights.' + nightKey(day) + '.';
        if (a.on) { if (!ideaOf(n.idea) && !n.own) throw fail(400, 'Give that night an idea first.'); set[key + 'lock'] = 1; } else if (n.lock !== undefined) del.push(key + 'lock');
        break;
      }
      case 'done': {
        day = needDay(doc, a.day); n = nightOf(doc, day) || {}; key = 'nights.' + nightKey(day) + '.';
        if (a.on) {
          if (n.done) break;   // two phones tapped at once: the first stands
          set[key + 'done'] = ctx.now;
          set[key + 'by'] = cleanName(ctx.who) || 'Someone';
        } else if (n.done !== undefined || n.by !== undefined) { del.push(key + 'done'); del.push(key + 'by'); }
        break;
      }
      case 'relink': {
        if (!isKey(ctx.keys && ctx.keys[0])) throw fail(500, 'Try again.');
        set.share = ctx.keys[0];
        break;
      }
      default:
        throw fail(400, 'Perch does not know how to do that.');
    }
    return { set: set, del: del };
  }
  /** A change, applied: a copy of the house with it made. */
  function patch(doc, change) {
    var next = clone(doc);
    Object.keys(change.set || {}).forEach(function (k) { var p = k.split('.'), at = next; for (var i = 0; i < p.length - 1; i++) { if (!isObj(at[p[i]])) at[p[i]] = {}; at = at[p[i]]; } at[p[p.length - 1]] = clone(change.set[k]); });
    (change.del || []).forEach(function (k) { var p = k.split('.'), at = next; for (var i = 0; i < p.length - 1; i++) { if (!isObj(at[p[i]])) return; at = at[p[i]]; } delete at[p[p.length - 1]]; });
    return next;
  }

  /* ------------------------------------------------------------------ *
   * What each side is shown
   *
   * view(doc, role): whoever started the plan ('host') and whoever holds
   * the household's link ('partner') both get all of it - it is one
   * household's. Neither is ever sent a key hash or an account tag, and
   * only the host is sent the link key (to show the link again).
   * ------------------------------------------------------------------ */

  function view(doc, role) {
    var host = role === 'host';
    var v = {
      id: doc.id, role: host ? 'host' : 'partner', t: String(doc.v || 0), title: str(doc.title), elf: str(doc.elf), pace: paceOf(doc.pace) ? doc.pace : 'mix',
      year: Number(doc.year) || 0, start: cleanDay(doc.start), end: cleanDay(doc.end), have: cleanHave(doc.have),
      host: { name: str(doc.host && doc.host.name) }, nights: {},
    };
    daysOf(v.start, v.end).forEach(function (day) {
      var n = nightOf(doc, day); if (!n) return;
      var o = {};
      if (ideaOf(n.idea)) o.idea = n.idea; else if (n.own) o.own = str(n.own);
      if (n.lock) o.lock = 1;
      if (n.done) { o.done = Number(n.done) || 0; o.by = str(n.by); }
      v.nights[nightKey(day)] = o;
    });
    if (host) v.share = isKey(doc.share) ? doc.share : '';
    return v;
  }

  return {
    LIMITS: LIMITS, PROPS: PROPS, COMMON: COMMON, EFFORTS: EFFORTS, PACES: PACES, PACE_HINT: PACE_HINT, PACE_W: PACE_W, HOST_ONLY: HOST_ONLY, IDEAS: IDEAS, EXCUSES: EXCUSES, DECOY: DECOY,
    fail: fail, own: own, isObj: isObj, clone: clone, ideaOf: ideaOf, propOf: propOf, paceOf: paceOf, effortLabel: effortLabel,
    str: str, line: line, esc: esc, refuse: refuse, field: field, cleanName: cleanName, cleanElf: cleanElf, plural: plural, listOf: listOf, fill: fill,
    isHouseId: isHouseId, isKey: isKey, newKey: newKey, joinLink: joinLink, parseJoin: parseJoin,
    cleanDay: cleanDay, dayFrom: dayFrom, addDays: addDays, daysBetween: daysBetween, dow: dow, dayWords: dayWords, isWeekend: isWeekend, nightKey: nightKey, isNightKey: isNightKey, dayOfKey: dayOfKey,
    seasonOf: seasonOf, whenOf: whenOf, expired: expired,
    defaultTitle: defaultTitle, cleanHave: cleanHave, cleanHouse: cleanHouse, daysOf: daysOf, nightOf: nightOf,
    rng: rng, usable: usable, usedIn: usedIn, pick: pick, deal: deal,
    state: state, leftText: leftText, excuse: excuse, library: library, planText: planText,
    act: act, patch: patch, view: view,
  };
});
