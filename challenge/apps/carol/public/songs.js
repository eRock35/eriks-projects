/* Carol - the songbook: twenty-four carols whose words are in the public
 * domain (every text here was in print before 1910), typed out by hand.
 * No model wrote or chose any of it, and nothing newer is here on purpose:
 * the words to "Rudolph" or "White Christmas" belong to somebody.
 *
 * A song: {id, title, by (who and when, for the small print), kind
 * ('festive' or 'sacred'), key (the key the starting note is given in),
 * minor, start (the first sung note, as a MIDI number: 60 is middle C),
 * pace (rough seconds a line, for "about 20 minutes" and nothing else),
 * parts: [['v' | 'c', [lines]]]}. A 'v' is a verse, numbered as it comes;
 * a 'c' is the chorus.
 *
 * THE STARTING NOTE is the first note of the tune in a key most mixed
 * groups can manage - the usual hymnal key, or a step or two under it. It
 * is a place to start, not a ruling: whoever leads can nudge it.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CarolSongs = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function v() { return ['v', Array.prototype.slice.call(arguments)]; }
  function c() { return ['c', Array.prototype.slice.call(arguments)]; }
  /** A verse and the same chorus after each. */
  function each(verses, chorus) {
    var out = [];
    verses.forEach(function (p) { out.push(p); if (chorus) out.push(chorus); });
    return out;
  }

  var JINGLE = c('Jingle bells, jingle bells,', 'Jingle all the way!', 'Oh, what fun it is to ride', 'In a one-horse open sleigh, hey!', 'Jingle bells, jingle bells,', 'Jingle all the way!', 'Oh, what fun it is to ride', 'In a one-horse open sleigh!');
  var FA = 'Fa la la la la, la la la la.';
  var FA3 = 'Fa la la, la la la, la la la.';
  function deck(a, b, d, e) { return v(a, FA, b, FA, d, FA3, e, FA); }
  var GIFTS = ['A partridge in a pear tree.', 'Two turtle doves,', 'Three French hens,', 'Four calling birds,', 'Five golden rings,', 'Six geese a-laying,', 'Seven swans a-swimming,', 'Eight maids a-milking,', 'Nine ladies dancing,', 'Ten lords a-leaping,', 'Eleven pipers piping,', 'Twelve drummers drumming,'];
  var NTH = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth'];
  function twelve() {
    return NTH.map(function (nth, i) {
      var lines = ['On the ' + nth + ' day of Christmas', 'My true love sent to me'];
      for (var g = i; g >= 1; g--) lines.push(GIFTS[g]);
      lines.push(i ? 'And a partridge in a pear tree.' : GIFTS[0]);
      return ['v', lines];
    });
  }
  function ships(firsts) {
    return firsts.map(function (f) { return v(f + ',', 'On Christmas Day, on Christmas Day;', f + ',', 'On Christmas Day in the morning.'); });
  }
  var WISH = c('Good tidings we bring', 'To you and your kin;', 'We wish you a merry Christmas', 'And a happy New Year.');
  function thrice(line, last) { return v(line + ',', line + ',', line + ',', last); }

  var SONGS = [
    { id: 'jingle', title: 'Jingle Bells', by: 'James Lord Pierpont, 1857', kind: 'festive', key: 'G', start: 62, pace: 2.6, parts: each([
      v('Dashing through the snow', 'In a one-horse open sleigh,', 'O’er the fields we go,', 'Laughing all the way.', 'Bells on bobtail ring,', 'Making spirits bright;', 'What fun it is to ride and sing', 'A sleighing song tonight!'),
      v('A day or two ago', 'I thought I’d take a ride,', 'And soon Miss Fanny Bright', 'Was seated by my side.', 'The horse was lean and lank,', 'Misfortune seemed his lot;', 'He got into a drifted bank,', 'And then we got upsot.'),
      v('Now the ground is white,', 'Go it while you’re young;', 'Take the girls tonight', 'And sing this sleighing song.', 'Just get a bobtailed bay,', 'Two-forty as his speed;', 'Hitch him to an open sleigh,', 'And crack! You’ll take the lead.'),
    ], JINGLE) },
    { id: 'silent', title: 'Silent Night', by: 'Joseph Mohr, 1818; English words by John Freeman Young, 1859', kind: 'sacred', key: 'A', start: 64, pace: 7, parts: [
      v('Silent night, holy night,', 'All is calm, all is bright', 'Round yon virgin mother and child.', 'Holy infant, so tender and mild,', 'Sleep in heavenly peace,', 'Sleep in heavenly peace.'),
      v('Silent night, holy night,', 'Shepherds quake at the sight;', 'Glories stream from heaven afar,', 'Heavenly hosts sing Alleluia!', 'Christ the Saviour is born,', 'Christ the Saviour is born!'),
      v('Silent night, holy night,', 'Son of God, love’s pure light', 'Radiant beams from thy holy face', 'With the dawn of redeeming grace,', 'Jesus, Lord, at thy birth,', 'Jesus, Lord, at thy birth.'),
    ] },
    { id: 'joy', title: 'Joy to the World', by: 'Isaac Watts, 1719', kind: 'sacred', key: 'C', start: 72, pace: 4.5, parts: [
      v('Joy to the world, the Lord is come!', 'Let earth receive her King;', 'Let every heart prepare him room,', 'And heaven and nature sing,', 'And heaven and nature sing,', 'And heaven, and heaven and nature sing.'),
      v('Joy to the earth, the Saviour reigns!', 'Let men their songs employ;', 'While fields and floods, rocks, hills and plains', 'Repeat the sounding joy,', 'Repeat the sounding joy,', 'Repeat, repeat the sounding joy.'),
      v('He rules the world with truth and grace,', 'And makes the nations prove', 'The glories of his righteousness', 'And wonders of his love,', 'And wonders of his love,', 'And wonders, wonders of his love.'),
    ] },
    { id: 'deck', title: 'Deck the Halls', by: 'Welsh tune; English words by Thomas Oliphant, 1862', kind: 'festive', key: 'C', start: 67, pace: 2.6, parts: [
      deck('Deck the halls with boughs of holly,', '’Tis the season to be jolly,', 'Don we now our gay apparel,', 'Troll the ancient Yuletide carol,'),
      deck('See the blazing Yule before us,', 'Strike the harp and join the chorus,', 'Follow me in merry measure,', 'While I tell of Yuletide treasure,'),
      deck('Fast away the old year passes,', 'Hail the new, ye lads and lasses,', 'Sing we joyous all together,', 'Heedless of the wind and weather,'),
    ] },
    { id: 'wewish', title: 'We Wish You a Merry Christmas', by: 'English, traditional', kind: 'festive', key: 'G', start: 62, pace: 2.6, parts: each([
      thrice('We wish you a merry Christmas', 'And a happy New Year.'),
      thrice('Oh, bring us some figgy pudding', 'And a cup of good cheer.'),
      thrice('We won’t go until we get some', 'So bring some out here.'),
    ], WISH) },
    { id: 'faithful', title: 'O Come, All Ye Faithful', by: 'John Francis Wade, about 1743; English words by Frederick Oakeley, 1841', kind: 'sacred', key: 'G', start: 67, pace: 6, parts: each([
      v('O come, all ye faithful, joyful and triumphant,', 'O come ye, O come ye to Bethlehem;', 'Come and behold him, born the King of angels;'),
      v('Sing, choirs of angels, sing in exultation,', 'Sing, all ye citizens of heaven above;', 'Glory to God, glory in the highest;'),
      v('Yea, Lord, we greet thee, born this happy morning;', 'Jesus, to thee be all glory given;', 'Word of the Father, now in flesh appearing;'),
    ], c('O come, let us adore him,', 'O come, let us adore him,', 'O come, let us adore him,', 'Christ the Lord.')) },
    { id: 'hark', title: 'Hark! The Herald Angels Sing', by: 'Charles Wesley, 1739; tune by Felix Mendelssohn, 1840', kind: 'sacred', key: 'F', start: 60, pace: 3.6, parts: each([
      v('Hark! The herald angels sing,', '“Glory to the newborn King;', 'Peace on earth, and mercy mild,', 'God and sinners reconciled!”', 'Joyful, all ye nations, rise,', 'Join the triumph of the skies;', 'With the angelic host proclaim,', '“Christ is born in Bethlehem!”'),
      v('Christ, by highest heaven adored;', 'Christ, the everlasting Lord;', 'Late in time behold him come,', 'Offspring of the Virgin’s womb.', 'Veiled in flesh the Godhead see;', 'Hail the incarnate Deity,', 'Pleased as man with man to dwell,', 'Jesus, our Emmanuel.'),
      v('Hail the heaven-born Prince of Peace!', 'Hail the Sun of Righteousness!', 'Light and life to all he brings,', 'Risen with healing in his wings.', 'Mild he lays his glory by,', 'Born that man no more may die,', 'Born to raise the sons of earth,', 'Born to give them second birth.'),
    ], c('Hark! The herald angels sing,', '“Glory to the newborn King!”')) },
    { id: 'noel', title: 'The First Noel', by: 'English, traditional; in print by 1823', kind: 'sacred', key: 'C', start: 64, pace: 6, parts: each([
      v('The first Noel the angel did say', 'Was to certain poor shepherds in fields as they lay;', 'In fields where they lay keeping their sheep,', 'On a cold winter’s night that was so deep.'),
      v('They looked up and saw a star', 'Shining in the east, beyond them far;', 'And to the earth it gave great light,', 'And so it continued both day and night.'),
      v('And by the light of that same star', 'Three wise men came from country far;', 'To seek for a king was their intent,', 'And to follow the star wherever it went.'),
    ], c('Noel, Noel, Noel, Noel,', 'Born is the King of Israel.')) },
    { id: 'manger', title: 'Away in a Manger', by: 'American, 1880s; tune by James R. Murray, 1887', kind: 'sacred', key: 'F', start: 72, pace: 6, parts: [
      v('Away in a manger, no crib for a bed,', 'The little Lord Jesus laid down his sweet head.', 'The stars in the bright sky looked down where he lay,', 'The little Lord Jesus, asleep on the hay.'),
      v('The cattle are lowing, the baby awakes,', 'But little Lord Jesus, no crying he makes.', 'I love thee, Lord Jesus; look down from the sky,', 'And stay by my cradle till morning is nigh.'),
      v('Be near me, Lord Jesus; I ask thee to stay', 'Close by me forever, and love me, I pray.', 'Bless all the dear children in thy tender care,', 'And fit us for heaven, to live with thee there.'),
    ] },
    { id: 'godrest', title: 'God Rest Ye Merry, Gentlemen', by: 'English, traditional; in print by 1760', kind: 'sacred', key: 'D', minor: true, start: 62, pace: 3.4, parts: each([
      v('God rest ye merry, gentlemen,', 'Let nothing you dismay;', 'Remember Christ our Saviour', 'Was born on Christmas Day,', 'To save us all from Satan’s power', 'When we were gone astray.'),
      v('From God our heavenly Father', 'A blessed angel came,', 'And unto certain shepherds', 'Brought tidings of the same:', 'How that in Bethlehem was born', 'The Son of God by name.'),
      v('Now to the Lord sing praises,', 'All you within this place,', 'And with true love and brotherhood', 'Each other now embrace;', 'This holy tide of Christmas', 'All others doth deface.'),
    ], c('O tidings of comfort and joy,', 'Comfort and joy,', 'O tidings of comfort and joy.')) },
    { id: 'tree', title: 'O Christmas Tree', by: 'German, traditional (O Tannenbaum, 1824); English words, 19th century', kind: 'festive', key: 'F', start: 60, pace: 4.2, parts: [
      v('O Christmas tree, O Christmas tree,', 'How lovely are thy branches!', 'O Christmas tree, O Christmas tree,', 'How lovely are thy branches!', 'Not only green when summer’s here,', 'But also when it’s cold and drear.', 'O Christmas tree, O Christmas tree,', 'How lovely are thy branches!'),
      v('O Christmas tree, O Christmas tree,', 'Much pleasure thou canst give me;', 'O Christmas tree, O Christmas tree,', 'Much pleasure thou canst give me.', 'How often has the Christmas tree', 'Afforded me the greatest glee!', 'O Christmas tree, O Christmas tree,', 'Much pleasure thou canst give me.'),
    ] },
    { id: 'twelve', title: 'The Twelve Days of Christmas', by: 'English, traditional; in print by 1780', kind: 'festive', key: 'F', start: 60, pace: 2.2, parts: twelve() },
    { id: 'angels', title: 'Angels We Have Heard on High', by: 'French, traditional; English words by James Chadwick, 1862', kind: 'sacred', key: 'F', start: 69, pace: 5, parts: each([
      v('Angels we have heard on high,', 'Sweetly singing o’er the plains,', 'And the mountains in reply', 'Echoing their joyous strains.'),
      v('Shepherds, why this jubilee?', 'Why your joyous strains prolong?', 'What the gladsome tidings be', 'Which inspire your heavenly song?'),
      v('Come to Bethlehem and see', 'Him whose birth the angels sing;', 'Come, adore on bended knee', 'Christ the Lord, the newborn King.'),
    ], c('Gloria in excelsis Deo,', 'Gloria in excelsis Deo.')) },
    { id: 'midnight', title: 'It Came Upon the Midnight Clear', by: 'Edmund Sears, 1849; tune by Richard Storrs Willis, 1850', kind: 'sacred', key: 'B flat', start: 65, pace: 5, parts: [
      v('It came upon the midnight clear,', 'That glorious song of old,', 'From angels bending near the earth', 'To touch their harps of gold:', '“Peace on the earth, good will to men,', 'From heaven’s all-gracious King.”', 'The world in solemn stillness lay', 'To hear the angels sing.'),
      v('Still through the cloven skies they come', 'With peaceful wings unfurled,', 'And still their heavenly music floats', 'O’er all the weary world;', 'Above its sad and lowly plains', 'They bend on hovering wing,', 'And ever o’er its Babel sounds', 'The blessed angels sing.'),
    ] },
    { id: 'town', title: 'O Little Town of Bethlehem', by: 'Phillips Brooks, 1868; tune by Lewis Redner', kind: 'sacred', key: 'F', start: 69, pace: 5, parts: [
      v('O little town of Bethlehem,', 'How still we see thee lie!', 'Above thy deep and dreamless sleep', 'The silent stars go by;', 'Yet in thy dark streets shineth', 'The everlasting Light;', 'The hopes and fears of all the years', 'Are met in thee tonight.'),
      v('For Christ is born of Mary,', 'And gathered all above,', 'While mortals sleep, the angels keep', 'Their watch of wondering love.', 'O morning stars, together', 'Proclaim the holy birth,', 'And praises sing to God the King,', 'And peace to men on earth.'),
      v('O holy Child of Bethlehem,', 'Descend to us, we pray;', 'Cast out our sin and enter in,', 'Be born in us today.', 'We hear the Christmas angels', 'The great glad tidings tell;', 'O come to us, abide with us,', 'Our Lord Emmanuel.'),
    ] },
    { id: 'wenceslas', title: 'Good King Wenceslas', by: 'John Mason Neale, 1853', kind: 'festive', key: 'G', start: 67, pace: 3.4, parts: [
      v('Good King Wenceslas looked out', 'On the Feast of Stephen,', 'When the snow lay round about,', 'Deep and crisp and even;', 'Brightly shone the moon that night,', 'Though the frost was cruel,', 'When a poor man came in sight,', 'Gathering winter fuel.'),
      v('“Hither, page, and stand by me,', 'If thou know’st it, telling,', 'Yonder peasant, who is he?', 'Where and what his dwelling?”', '“Sire, he lives a good league hence,', 'Underneath the mountain,', 'Right against the forest fence,', 'By Saint Agnes’ fountain.”'),
      v('“Bring me flesh and bring me wine,', 'Bring me pine logs hither;', 'Thou and I will see him dine', 'When we bear them thither.”', 'Page and monarch, forth they went,', 'Forth they went together,', 'Through the rude wind’s wild lament', 'And the bitter weather.'),
    ] },
    { id: 'jolly', title: 'Jolly Old Saint Nicholas', by: 'American, 1860s', kind: 'festive', key: 'G', start: 71, pace: 3, parts: [
      v('Jolly old Saint Nicholas,', 'Lean your ear this way!', 'Don’t you tell a single soul', 'What I’m going to say:', 'Christmas Eve is coming soon;', 'Now, you dear old man,', 'Whisper what you’ll bring to me;', 'Tell me if you can.'),
      v('When the clock is striking twelve,', 'When I’m fast asleep,', 'Down the chimney, broad and black,', 'With your pack you’ll creep;', 'All the stockings you will find', 'Hanging in a row;', 'Mine will be the shortest one,', 'You’ll be sure to know.'),
      v('Johnny wants a pair of skates,', 'Susy wants a sled;', 'Nellie wants a picture book,', 'Yellow, blue and red;', 'Now I think I’ll leave to you', 'What to give the rest;', 'Choose for me, dear Santa Claus,', 'What you think is best.'),
    ] },
    { id: 'housetop', title: 'Up on the Housetop', by: 'Benjamin Hanby, 1864', kind: 'festive', key: 'C', start: 67, pace: 3.2, parts: each([
      v('Up on the housetop reindeer pause,', 'Out jumps good old Santa Claus;', 'Down through the chimney with lots of toys,', 'All for the little ones, Christmas joys.'),
      v('First comes the stocking of little Nell;', 'Oh, dear Santa, fill it well;', 'Give her a dolly that laughs and cries,', 'One that will open and shut her eyes.'),
      v('Next comes the stocking of little Will;', 'Oh, just see what a glorious fill!', 'Here is a hammer and lots of tacks,', 'Also a ball and a whip that cracks.'),
    ], c('Ho, ho, ho! Who wouldn’t go?', 'Ho, ho, ho! Who wouldn’t go?', 'Up on the housetop, click, click, click,', 'Down through the chimney with good Saint Nick.')) },
    { id: 'auld', title: 'Auld Lang Syne', by: 'Robert Burns, 1788', kind: 'festive', key: 'F', start: 60, pace: 4.5, parts: each([
      v('Should auld acquaintance be forgot,', 'And never brought to mind?', 'Should auld acquaintance be forgot,', 'And auld lang syne?'),
      v('And here’s a hand, my trusty friend,', 'And give me a hand of thine;', 'We’ll take a cup of kindness yet,', 'For auld lang syne.'),
    ], c('For auld lang syne, my dear,', 'For auld lang syne,', 'We’ll take a cup of kindness yet,', 'For auld lang syne.')) },
    { id: 'kings', title: 'We Three Kings', by: 'John Henry Hopkins Jr., 1857', kind: 'sacred', key: 'D', minor: true, start: 69, pace: 4.5, parts: each([
      v('We three kings of Orient are;', 'Bearing gifts we traverse afar,', 'Field and fountain, moor and mountain,', 'Following yonder star.'),
      v('Born a King on Bethlehem’s plain,', 'Gold I bring to crown him again,', 'King forever, ceasing never,', 'Over us all to reign.'),
      v('Glorious now behold him arise;', 'King and God and sacrifice;', 'Alleluia, Alleluia,', 'Sounds through the earth and skies.'),
    ], c('O star of wonder, star of night,', 'Star with royal beauty bright,', 'Westward leading, still proceeding,', 'Guide us to thy perfect light.')) },
    { id: 'child', title: 'What Child Is This?', by: 'William Chatterton Dix, 1865; tune: Greensleeves', kind: 'sacred', key: 'D', minor: true, start: 62, pace: 5, parts: each([
      v('What child is this, who, laid to rest,', 'On Mary’s lap is sleeping?', 'Whom angels greet with anthems sweet,', 'While shepherds watch are keeping?'),
      v('Why lies he in such mean estate', 'Where ox and ass are feeding?', 'Good Christian, fear: for sinners here', 'The silent Word is pleading.'),
      v('So bring him incense, gold and myrrh;', 'Come, peasant, king, to own him.', 'The King of kings salvation brings;', 'Let loving hearts enthrone him.'),
    ], c('This, this is Christ the King,', 'Whom shepherds guard and angels sing;', 'Haste, haste to bring him laud,', 'The babe, the son of Mary.')) },
    { id: 'gotell', title: 'Go, Tell It on the Mountain', by: 'African American spiritual; verses by John Wesley Work Jr., 1907', kind: 'sacred', key: 'F', start: 69, pace: 4, parts: [c('Go, tell it on the mountain,', 'Over the hills and everywhere;', 'Go, tell it on the mountain', 'That Jesus Christ is born.')].concat(each([
      v('While shepherds kept their watching', 'O’er silent flocks by night,', 'Behold, throughout the heavens', 'There shone a holy light.'),
      v('The shepherds feared and trembled', 'When lo! above the earth', 'Rang out the angel chorus', 'That hailed our Saviour’s birth.'),
      v('Down in a lowly manger', 'The humble Christ was born,', 'And God sent us salvation', 'That blessed Christmas morn.'),
    ], c('Go, tell it on the mountain,', 'Over the hills and everywhere;', 'Go, tell it on the mountain', 'That Jesus Christ is born.'))) },
    { id: 'ships', title: 'I Saw Three Ships', by: 'English, traditional; in print by 1833', kind: 'festive', key: 'G', start: 62, pace: 3, parts: ships(['I saw three ships come sailing in', 'And what was in those ships all three', 'The Virgin Mary and Christ were there', 'And all the bells on earth shall ring', 'Then let us all rejoice amain']) },
    { id: 'emmanuel', title: 'O Come, O Come, Emmanuel', by: 'Latin, 12th century; English words by John Mason Neale, 1851', kind: 'sacred', key: 'D', minor: true, start: 62, pace: 5.5, parts: each([
      v('O come, O come, Emmanuel,', 'And ransom captive Israel,', 'That mourns in lonely exile here', 'Until the Son of God appear.'),
      v('O come, thou Dayspring, come and cheer', 'Our spirits by thine advent here;', 'Disperse the gloomy clouds of night,', 'And death’s dark shadows put to flight.'),
      v('O come, thou Key of David, come,', 'And open wide our heavenly home;', 'Make safe the way that leads on high,', 'And close the path to misery.'),
    ], c('Rejoice! Rejoice! Emmanuel', 'Shall come to thee, O Israel.')) },
  ];

  /* Two sets to start from. Every id is a song above (tested). */
  var PACKS = {
    known: ['jingle', 'deck', 'silent', 'joy', 'manger', 'noel', 'faithful', 'wewish'],
    festive: ['jingle', 'deck', 'housetop', 'jolly', 'tree', 'twelve', 'wewish', 'auld'],
  };

  return { SONGS: SONGS, PACKS: PACKS };
});
