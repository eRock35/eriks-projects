// Every content file, put together for Node (the server and the tests). The
// page loads the same files as <script>s, each adding to FluentContent, and
// fetches feed.json. Keep the two lists in step: test/run.js compares them.
const FILES = {
  lessons: ['lessons-beginner-1', 'lessons-beginner-2', 'lessons-intermediate-1', 'lessons-intermediate-2', 'lessons-advanced-1', 'lessons-advanced-2'],
  articles: ['articles-1', 'articles-2'],
};
const many = (names) => names.reduce((all, n) => all.concat(require(`./${n}`)), []);

module.exports = {
  FILES,
  lessons: many(FILES.lessons),
  quiz: require('./quiz'),
  flashcards: require('./flashcards'),
  glossary: require('./glossary'),
  articles: many(FILES.articles),
  exercises: require('./exercises'),
  guides: require('./guides'),
  feed: require('./feed.json'),
};
