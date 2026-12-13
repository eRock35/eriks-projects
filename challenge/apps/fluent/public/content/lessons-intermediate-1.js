// Intermediate path, part 1: AI basics (sampling, embeddings, RAG, tool use)
// and the first best-practice lessons. Same shape as the beginner files.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { var c = root.FluentContent = root.FluentContent || {}; c.lessons = (c.lessons || []).concat(factory()); }
}(typeof self !== 'undefined' ? self : this, function () {
  return [
    {
      id: 'i-temperature', path: 'intermediate', section: 'basics',
      title: 'Temperature and sampling',
      summary: 'Why the same prompt can give different answers, and what the dial does - where there still is one.',
      body: `
Send the same prompt twice and you may get two different replies. That is by design, and the mechanism behind it is called [[sampling]].

## From probabilities to a word

At each step a model does not produce one next [[token]]. It produces a score for every token it knows, which works out to a probability for each: perhaps 62% for "Paris", 9% for "the", 3% for "France", and a long tail of unlikely options. Something then has to pick one.

Always picking the most likely token sounds sensible, and for short factual answers it is. Over longer text it tends to produce flat, repetitive writing. So by default the system samples: it picks at random, weighted by the probabilities. Likely tokens are chosen most of the time; less likely ones get a turn.

## What temperature does

[[temperature|Temperature]] reshapes those probabilities before the pick.

- **Low temperature** sharpens them. The favourite becomes even more likely, and the output is steady and repeatable. At zero, the model picks the top token almost every time.
- **High temperature** flattens them. Unlikely tokens get more chances, and the output is more varied and surprising - and, pushed far enough, incoherent.

Two related settings narrow the field of candidates. **Top-p** keeps only the smallest set of tokens whose probabilities add up to p. **Top-k** keeps only the k most likely. They trim the long tail so that a high temperature does not wander into nonsense.

The traditional advice follows directly: low temperature for extraction, classification and anything that should be consistent; higher for brainstorming and creative writing.

## Three things people get wrong

**Low temperature does not mean true.** It makes the model repeat its most likely answer. If the most likely answer is a [[hallucination]], you get the same hallucination every time, reliably. Temperature controls variety, not accuracy.

**Zero is not a guarantee of identical output.** Even at zero, small differences in how a request is processed can change a token, and after one token differs the rest can diverge. If you need the same answer every time, store the answer.

**Temperature is not the creativity control you want most.** Asking for "five ideas that differ sharply from each other, including one that seems wrong at first" does more for variety than any dial.

## The dial is disappearing

This is a recent change, and worth knowing. Several current [[reasoning-model|reasoning models]] no longer let you set sampling parameters. On the newest Claude models, sending {{temperature}}, {{top_p}} or {{top_k}} is rejected with an error; the model manages its own sampling, and you steer depth with an [[effort]] setting instead. Other providers' reasoning models have similar restrictions.

So treat temperature as a concept you should understand and a control you may not have. If you maintain code that sets it, check the current documentation for your model before you upgrade.

## What to do instead

Whether or not you have the dial, the dependable ways to control variation are in the prompt and in your code.

- **For consistency:** give precise instructions, add examples of the output you want, and ask for [[structured-output|structured output]] in a fixed schema. A tightly specified task varies little at any temperature.
- **For variety:** ask for it explicitly - several options, different angles, a stated range of tones - or run the request several times with a different angle named in each.
- **For repeatability in tests:** run each test case several times and look at the spread, instead of assuming one run is representative.

> Sampling is why answers vary. Temperature tunes how much - on models that still expose it. Instructions and examples do more than either.
`,
      check: [
        { type: 'choice', q: 'What does lowering the temperature do?', options: ['Makes answers more accurate', 'Makes the model favour its most likely tokens, so output is steadier', 'Makes the model think for longer', 'Reduces the number of tokens used'], answer: 1, why: 'Temperature only reshapes the probabilities used to pick each token. Lower means steadier and more repeatable; it does not make a wrong answer right.' },
        { type: 'tf', q: 'Every current model lets you set temperature on a request.', answer: false, why: 'Several recent reasoning models, including the newest Claude models, reject sampling parameters. Check the documentation for the model you use.' },
      ],
    },
    {
      id: 'i-embeddings', path: 'intermediate', section: 'basics',
      title: 'Embeddings',
      summary: 'Turning meaning into numbers, so software can search by what text means.',
      body: `
Keyword search finds documents that contain the words you typed. It fails when the document says the same thing in different words: a search for "cancel my plan" misses the page titled "Ending your subscription". [[embedding|Embeddings]] are the tool for closing that gap.

## What an embedding is

An embedding is a list of numbers - typically several hundred to a few thousand of them - that stands for the meaning of a piece of text. A specialised model, an embedding model, reads the text and produces the list.

The numbers are not readable one by one. What matters is how the lists relate to each other. The embedding model is trained so that texts with similar meanings get similar lists. "How do I reset my password?" and "I forgot my login details" land close together. "Our office is closed on Fridays" lands far away.

It helps to picture each list as a point on a map. On a real map, two numbers place a town, and towns that are near each other have similar coordinates. An embedding is the same idea with hundreds of dimensions in place of two, and with "near" meaning "similar in meaning".

## Measuring closeness

To compare two embeddings you compute a similarity score. The usual one is [[cosine-similarity|cosine similarity]]: it measures the angle between the two lists treated as arrows. A score near 1 means they point the same way, which means the texts are close in meaning. A score near 0 means they are unrelated.

You never do this by hand. A library or a database does it for you. What you need to know is that "find text similar to this" becomes "find the points nearest to this point", which computers do very quickly.

## What you can build with them

- **[[semantic-search|Semantic search]].** Embed every document once and store the results. At query time, embed the query and return the nearest documents. This finds matches by meaning.
- **Retrieval for a model.** The same search, used to fetch the right passages to place in a prompt. The next lesson covers this.
- **Clustering.** Group thousands of support tickets or survey answers by theme without reading them all.
- **Deduplication and matching.** Spot near-duplicate records, or match a free-text product description to a catalogue entry.
- **Recommendations.** "More like this", based on closeness.

## Where to keep them

A handful of embeddings can live in memory or a file. At scale you use a [[vector-database|vector database]], or the vector feature of a database you already run. It stores the lists and answers "nearest to this" quickly over millions of items.

## Practical points

**Embedding models are separate from chat models.** They are small, fast and cheap, and you call them through a separate endpoint. Some model providers offer their own; others point you to a partner. Check what your provider recommends.

**You cannot mix models.** Embeddings from one model are meaningless to another. If you change embedding model, you re-embed everything.

**What you embed matters.** Embedding a whole 50-page document gives one blurry point that is about everything and nothing. Splitting it into passages - [[chunking]] - gives sharper points. Sensible chunks follow the document's own structure: a section, a clause, a question with its answer.

**Similar is not the same as relevant.** "The refund was approved" and "The refund was not approved" are close in embedding space, because they are about the same thing. Closeness tells you the topic matches. It does not tell you the passage answers the question. That is why serious systems add a second check.

**Exact terms still matter.** Product codes, names and error numbers are found more reliably by keyword search. Many systems run both kinds of search and merge the results.

> An embedding places a text on a map of meaning. Search then becomes finding the nearest points.
`,
      check: [
        { type: 'choice', q: 'Why does semantic search find "Ending your subscription" for the query "cancel my plan"?', options: ['It matches the shared letters', 'Both texts get embeddings that are close together, because they mean similar things', 'It asks a chat model to read every page', 'It uses a hand-written list of synonyms'], answer: 1, why: 'The embedding model places texts with similar meaning near each other, so the nearest-neighbour search finds the page even though the words differ.' },
        { type: 'tf', q: 'You can compare an embedding made by one model with an embedding made by a different model.', answer: false, why: 'Each embedding model has its own space. Numbers from one are meaningless to another, so changing model means re-embedding everything.' },
      ],
    },
    {
      id: 'i-rag', path: 'intermediate', section: 'basics',
      title: 'Retrieval-augmented generation',
      summary: 'Look it up first, then answer: how RAG works and where it goes wrong.',
      body: `
A model does not know your documents, and it may be out of date on everything else. [[rag|Retrieval-augmented generation]], or RAG, is the standard fix: before the model answers, look up the relevant material and put it in the prompt.

## The idea in three steps

1. **Retrieve.** Take the user's question and search your own content for the passages most likely to contain the answer.
2. **Augment.** Add those passages to the prompt, along with the question and an instruction to answer from them.
3. **Generate.** The model writes an answer [[grounding|grounded]] in the passages, ideally pointing to which ones it used.

The model is now doing what it does best - reading supplied text and working with it - instead of what it does worst, which is recalling specifics from memory.

## Preparing the content

Retrieval needs an index, built ahead of time.

- **Collect** the documents: help pages, policies, manuals, past tickets.
- **Split** them into passages. This is [[chunking]]. A chunk should be big enough to make sense alone and small enough to be about one thing.
- **Embed** each chunk and store the [[embedding]] with the text and its source in a [[vector-database|vector database]].

At question time, the question is embedded the same way and the nearest chunks come back.

## Why it is popular

- **Current.** Update a document and the next answer reflects it. No retraining.
- **Checkable.** The answer can cite its sources, so a person can verify it.
- **Controlled.** You decide what the model may draw on, and you can filter by who is asking.
- **Cheaper than the alternatives.** It needs no model training, and it sends a few passages instead of the whole library.

## Where it goes wrong

When a RAG system gives a bad answer, the cause is almost always retrieval. If the right passage never reaches the prompt, no model can answer from it. Common failures:

- **Chunks cut in the wrong place,** so the answer is split across two and neither is retrieved whole, or a chunk says "as described above" with the "above" missing.
- **The question and the document use different words** in ways the embedding does not bridge - product codes, internal jargon.
- **Too many or too few chunks.** Too few and the answer is missing. Too many and the relevant one is buried.
- **Stale or duplicate content,** so an old policy is retrieved alongside the new one.
- **Questions that need the whole corpus.** "How many contracts mention arbitration?" cannot be answered from the five nearest chunks.

## Making it better

- **Chunk on structure,** and give each chunk a line of context such as the document title and section, so it makes sense alone.
- **Combine searches.** Run keyword search alongside embedding search and merge the results.
- **Rerank.** Retrieve generously, then use a [[reranking]] step to keep the best few.
- **Tell the model what to do when the answer is not there.** "If the passages do not contain the answer, say so" prevents a [[hallucination]] dressed up as a citation.
- **Ask for quotations.** Having the model quote the supporting sentence first, then answer, ties the answer to the text.
- **Measure retrieval separately.** For a set of test questions, check whether the right passage came back at all, before judging the final answers.

## Do you need it?

With [[context-window|context windows]] now holding hundreds of thousands of tokens, a small knowledge base - a handbook, a product manual - may simply fit in the prompt, with [[prompt-caching|prompt caching]] to keep the cost down. That is simpler and often more accurate, because nothing can be missed by a search. Retrieval earns its place when the content is too large to fit, changes often, or must be filtered per user.

A related approach gives the model a search tool and lets it decide what to look up, running several searches if needed. This is slower, and handles questions that a single lookup cannot.

> RAG is an open-book exam. The model's answer can only be as good as the pages you hand it.
`,
      check: [
        { type: 'order', q: 'Put the steps of answering a question with RAG in order.', steps: ['Embed the user’s question', 'Find the stored chunks nearest to it', 'Add those chunks to the prompt with the question', 'The model writes an answer from the chunks'], why: 'Retrieve (embed the question, find the nearest chunks), augment the prompt with them, then generate the answer.' },
        { type: 'choice', q: 'A RAG assistant gives a confident wrong answer about your refund policy. Where should you look first?', options: ['Whether the model is the newest one', 'Whether the correct policy passage was retrieved and put in the prompt', 'Whether the temperature was too low', 'Whether the user typed politely'], answer: 1, why: 'Most RAG failures are retrieval failures. If the right passage was not in the prompt, the model had nothing correct to answer from.' },
      ],
    },
    {
      id: 'i-tools', path: 'intermediate', section: 'basics',
      title: 'Tool use',
      summary: 'How a model that only writes text gets things done: it asks, your code acts.',
      body: `
A model produces text and nothing else. [[tool-use|Tool use]], also called [[function-calling|function calling]], is the arrangement that lets that text do things: the model writes a request for an action, and your code carries it out.

## The exchange, step by step

1. **You describe the tools.** With your request, you send a list of [[tool|tools]]. Each has a name, a description in plain language, and an [[input-schema|input schema]] saying what arguments it takes.
2. **The model decides.** It reads the user's message and the tool list. If a tool would help, its reply contains a structured request: the tool's name and the arguments, as JSON. The reply is marked with a [[stop-reason|stop reason]] that says, in effect, "I am waiting on a tool".
3. **Your code runs it.** You look at the request, call the real function - an API, a database query, a calculation - and collect the output.
4. **You send back the result.** The [[tool-result|tool result]] goes into the conversation, tagged with the id of the request it answers.
5. **The model continues.** It reads the result and either answers the user or asks for another tool.

The model never touches your systems. It cannot. It can only ask, and your code decides whether to do what was asked. That gap is where permissions, validation and logging live.

## What a tool definition looks like

Here is a minimal definition in the shape the Claude API uses:

~~~
{
  "name": "get_order_status",
  "description": "Look up the current status of a customer order by its order number. Use this when the customer asks where their order is.",
  "input_schema": {
    "type": "object",
    "properties": {
      "order_number": {
        "type": "string",
        "description": "The order number, for example A-10293"
      }
    },
    "required": ["order_number"]
  }
}
~~~

The schema is written in [[json-schema|JSON Schema]]. Other providers use slightly different field names for the same three parts.

## The description is a prompt

The model chooses tools by reading their descriptions. A vague description gets a tool ignored or misused. A good one says what the tool does, when to use it, when not to, and what each argument means, with an example of the format. If you have two similar tools, say how they differ. Writing tool descriptions is prompt writing, and deserves the same care.

## Several tools at once

Current models can ask for more than one tool in a single reply - checking the weather in three cities, say. Run them, ideally in parallel, and return all the results together in one message, each matched to its request id.

## When a tool fails

Tools fail: the order number does not exist, the service times out. Do not hide this. Send back a result marked as an error, with a useful message: "No order found with number A-10293. Order numbers have one letter and five digits." The model can then correct itself or tell the user. A good error message is written for the model to act on.

## Keeping it safe

- **Validate the arguments** in your code before running anything. The model's JSON usually matches the schema; with strict schema enforcement switched on, where your provider offers it, it always does. Matching the schema still does not mean the values are sensible.
- **Check permissions in the tool,** not in the prompt. If a user may see only their own orders, the function must enforce that. Never rely on telling the model "do not look up other people's orders".
- **Separate reading from acting.** Tools that change things - refunds, emails, deletions - warrant confirmation from a person.
- **Treat results as data.** Text returned by a tool may contain instructions planted by someone else. More on that in the security lessons.

## Tools provided for you

Besides tools you define and run, some providers offer tools that run on their side, such as web search or a code sandbox. You switch them on in the request and the results appear in the reply, with no code of yours in the loop.

> The model asks; your code acts. Everything that makes tool use safe happens in the space between those two.
`,
      check: [
        { type: 'order', q: 'Put one round of tool use in order.', steps: ['Your request includes the tool definitions', 'The model replies asking for a tool, with arguments', 'Your code runs the real function', 'You send the result back, matched to the request id', 'The model uses the result to answer'], why: 'Define, the model asks, your code runs it, you return the result, the model continues. The model never runs anything itself.' },
        { type: 'choice', q: 'A user must only see their own orders. Where should that rule be enforced?', options: ['In the system prompt: "never look up other users’ orders"', 'In the tool’s description', 'In the code of the tool, which checks who is asking', 'Nowhere; models respect privacy by default'], answer: 2, why: 'Instructions can be ignored or overridden by injected text. A check in the function itself cannot. Permissions belong in code.' },
      ],
    },
    {
      id: 'i-examples', path: 'intermediate', section: 'practice',
      title: 'Showing examples',
      summary: 'A few well-chosen examples often beat a page of description.',
      body: `
Some things are hard to describe and easy to show: a tone of voice, a labelling scheme, the exact layout of a report. Putting worked examples in the prompt is called [[few-shot|few-shot prompting]], and it is one of the most dependable techniques there is. Asking with no examples is [[zero-shot]].

## Why examples work

A model continues patterns. An example is a pattern made concrete. Three sample support replies in your house style communicate length, warmth, structure and sign-off at once, including details you would never think to write down.

## When to reach for them

- **Format.** You need output in a precise shape, and descriptions keep producing near-misses.
- **Style.** You want writing that sounds like a particular voice.
- **Classification.** You are sorting items into categories, and the boundaries are a matter of judgement.
- **Edge cases.** There are tricky inputs where the right handling is not obvious.

For a simple, well-specified task, try without examples first. Add them when the output is inconsistent.

## Choosing good ones

**Make them relevant.** They should look like the real inputs the model will see, not tidy textbook cases.

**Make them varied.** This is the point people miss. A model copies whatever the examples have in common. If all three of your sample complaints are about late delivery, the model may treat every complaint as a delivery problem. If all three sample answers are exactly two sentences, every answer will be two sentences. Vary the topic, the length and the difficulty so that only the thing you care about stays constant.

**Include the hard cases.** An example where the right answer is "none of the above" or "ask for more information" teaches more than three easy ones.

**Get them right.** A mistake in an example is a mistake the model will repeat with confidence.

Three to five good examples is a sensible starting point. Add more if the output still drifts.

## Laying them out

Mark examples clearly so the model can tell them from the instructions and from the real input. Tags work well:

~~~
<examples>
<example>
<ticket>My invoice shows the wrong company name.</ticket>
<category>billing</category>
</example>
<example>
<ticket>The app closes whenever I open settings.</ticket>
<category>bug</category>
</example>
<example>
<ticket>Do you have a student discount?</ticket>
<category>sales</category>
</example>
</examples>

Classify the ticket below into one of: billing, bug, sales, other.

<ticket>I was charged twice this month.</ticket>
~~~

Keep the format of your examples identical to the format you want back. The model will match it closely.

## The over-copying problem

Current models pay close attention to examples - sometimes too close. They may reuse a phrase from an example, mirror its length exactly, or treat an incidental detail as a rule. To limit this:

- say what the examples are for: "These show the tone and structure. Do not reuse their wording."
- vary the examples, as above
- if you want something the examples do not show, say so in the instructions

## Examples alongside instructions

Examples do not replace instructions. The strongest prompts have both: instructions that state the rule and the reason, and examples that show the rule applied. When the two disagree, models tend to follow the examples, so keep them consistent.

## Keeping them current

Examples go stale. If your categories change or your style guide is updated, the examples must change too. Treat them as part of the prompt's source, reviewed whenever the prompt is.

> Describe the rule, then show it applied to a few inputs that differ from each other in everything except the rule.
`,
      check: [
        { type: 'spot', q: 'What is wrong with this set of examples for a ticket classifier with four categories?', prompt: 'Example 1: "My card was charged twice" -> billing\nExample 2: "I need a copy of my invoice" -> billing\nExample 3: "Why did my bill go up?" -> billing\n\nClassify: "The app crashes on login"', options: ['There are too many examples', 'Every example has the same answer, so the model will lean towards "billing"', 'The examples are too short', 'Examples should never be used for classification'], answer: 1, why: 'Models copy what examples have in common. Three examples with one label teach "the answer is billing". Cover every category, including the awkward ones.' },
        { type: 'tf', q: 'If your examples and your written instructions disagree, the model will reliably follow the instructions.', answer: false, why: 'Models tend to follow the examples when the two conflict. Keep them consistent, and update the examples whenever the rules change.' },
      ],
    },
    {
      id: 'i-structured', path: 'intermediate', section: 'practice',
      title: 'Structured output',
      summary: 'Getting JSON your code can rely on, and the three ways to ask for it.',
      body: `
When a person reads the model's answer, prose is fine. When a program reads it, prose is a problem: your code needs the customer's name in one field and the amount in another, every time. [[structured-output|Structured output]] means getting a reply in a fixed, machine-readable shape, almost always JSON.

## Three ways to get it, weakest to strongest

**1. Ask in the prompt.** "Reply with JSON containing the fields name, email and amount, and nothing else." This works most of the time. Sometimes the model adds a sentence before the JSON, wraps it in a code block, or drops a field. If you take this route, your code must parse defensively and retry on failure.

**2. Use a tool definition.** Define a [[tool]] whose [[input-schema|input schema]] is the shape you want, and have the model call it. The arguments it produces are your structured data. This is more dependable than a plain request, because models are trained to fill in tool arguments.

**3. Use the provider's structured output feature.** Most major APIs now let you supply a [[json-schema|JSON Schema]] and guarantee that the reply conforms to it. On the Claude API this is the {{output_config}} parameter with a {{format}} of type {{json_schema}}; for tool arguments, setting {{strict}} to true on the tool gives the same guarantee. The model is constrained while it writes, so it cannot produce invalid JSON or omit a required field.

If your provider has the third option, use it. The parsing errors that the first option leaves you to handle simply stop happening.

## Designing the schema

The schema is part of your prompt. The model reads the field names and descriptions to decide what goes where.

- **Name fields plainly.** {{invoice_total}} tells the model more than {{val2}}.
- **Describe each field,** including units and format: "Total in pounds, as a number, without the currency symbol."
- **Use enums for fixed choices.** A field that must be one of {{billing}}, {{bug}}, {{sales}} or {{other}} should say so in the schema, so no fifth value can appear.
- **Decide what "missing" looks like.** If a value may be absent from the source, allow null and say so. Otherwise the model, required to fill the field, may invent something plausible.
- **Keep it flat where you can.** Deep nesting and very large schemas are harder to fill correctly.
- **Follow the provider's rules.** Guaranteed-schema modes support a subset of JSON Schema. On the Claude API, for example, objects need {{additionalProperties}} set to false and their fields listed as required. Check the documentation for what is supported.

## Valid is not the same as correct

A schema guarantees the shape. It says nothing about whether the content is right. A reply can be perfectly valid JSON with the wrong amount in the amount field. So:

- **Validate meaning in code.** Does the date exist? Do the line items add up to the total? Is the email plausible?
- **Give the model room to be unsure.** A {{confidence}} field, or a {{notes}} field for anything that did not fit, surfaces problems that would otherwise be hidden inside a clean-looking record.
- **Check a sample by hand** when you set the pipeline up and whenever you change the prompt.

## Reasoning and structure together

Forcing an answer straight into a rigid shape can cost quality on tasks that need thought. Two ways to keep both: use a model that thinks before it answers, so the reasoning happens before the JSON is written; or put a field for brief reasoning ahead of the answer fields in the schema, so the model works it through first.

## Edge cases to plan for

- **Cut-off output.** If the reply hits the [[max-tokens|token limit]], the JSON is incomplete. Check the [[stop-reason|stop reason]] before parsing, and allow enough output.
- **Refusals.** If the model declines the request, the reply will not match your schema. Check for that too.
- **Schema changes.** When you add a field, update the code that reads it at the same moment.

> Use the provider's schema guarantee for the shape. Use your own code to check the content.
`,
      check: [
        { type: 'choice', q: 'Your code needs invoice data as JSON, every time, with no parsing failures. Which approach is strongest?', options: ['Write "RETURN ONLY JSON" in capital letters', 'Give one example of the JSON and hope', 'Use the API’s structured output feature with a JSON Schema', 'Ask the model to double-check its brackets'], answer: 2, why: 'A schema-constrained mode guarantees valid JSON in the declared shape. Prompt-only requests work most of the time, which still leaves failures to handle.' },
        { type: 'tf', q: 'If the output matches your JSON Schema, the values in it are correct.', answer: false, why: 'The schema guarantees shape, not truth. A valid record can still hold the wrong amount, so check meaning in code and by sampling.' },
        { type: 'choice', q: 'A source document has no phone number, but your schema requires a phone field of type string. What is the likely result?', options: ['The model returns an error', 'The model leaves the field out', 'The model may invent a plausible-looking number', 'The API rejects the schema'], answer: 2, why: 'A required string must be filled with something. Allow null for values that can be absent, and say so in the field description.' },
      ],
    },
  ];
}));
