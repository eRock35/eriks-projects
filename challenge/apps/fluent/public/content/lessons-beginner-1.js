// Beginner path, part 1: AI basics, and the first best-practice lessons.
// Shape (see fluent-core.js `validate`): {id, path, section, title, summary,
// body, check: [1-3 questions]}. Body markup: blank-line blocks, ## headings,
// - lists, > notes, {{inline code}}, [[glossary-id|words shown]].
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { var c = root.FluentContent = root.FluentContent || {}; c.lessons = (c.lessons || []).concat(factory()); }
}(typeof self !== 'undefined' ? self : this, function () {
  return [
    {
      id: 'b-llm', path: 'beginner', section: 'basics',
      title: 'What a language model is',
      summary: 'A program that predicts the next piece of text - and why that one skill goes so far.',
      body: `
A [[llm|large language model]] is a program that has learned one skill: given some text, predict what comes next. Everything else it appears to do - answering, summarising, translating, writing code - is that skill applied over and over.

## How it gets that skill

Before anyone uses it, the model goes through [[training]]. It is shown an enormous amount of text with the next piece hidden, guesses the missing piece, and is nudged whenever the guess is wrong. Repeat this billions of times and the numbers inside the model - its [[weights]] - settle into a state that predicts text well.

To predict text well you have to pick up a great deal along the way. Finishing the sentence "The capital of France is" takes a fact. Finishing a proof takes logic. Finishing a function takes knowing the programming language. Nobody wrote those abilities in. They emerged because they made the predictions better.

## What happens when you ask it something

When you send a message, the model does not look anything up. It reads your text and produces the most fitting continuation, one small piece at a time, each piece chosen in light of everything before it. Using a trained model this way is called [[inference]].

Three things follow from this, and they explain most of the behaviour you will see.

- **It is fluent before it is right.** The model produces text that fits. Fitting and true are usually the same thing, and sometimes they are not. Lesson four is about that gap.
- **It knows what it read, up to a date.** Training stops at a [[knowledge-cutoff|knowledge cutoff]]. Anything after that - yesterday's news, your company's documents, this morning's email - is unknown to it unless you supply it.
- **It does not learn from talking to you.** The weights are fixed after training. A conversation feels like the model is learning, but it is only re-reading the conversation so far each time it replies. Start a new conversation and it starts from nothing.

## What it is not

It is not a database: there is no table of facts inside to query, only a tendency to produce the right words. It is not a search engine, though it can be connected to one. And it is not a person: it has no stake in the answer and no memory of you, even though it writes in the first person.

It is also not a simple autocomplete, despite the shared idea. The phone keyboard predicts from the last few words. A large model predicts from tens of thousands of words at once and from patterns learned across a large part of what people have written. That difference in scale is a difference in kind.

## A working picture

A useful way to think about a model: a very well-read new colleague with no knowledge of your situation. They have read more than any person could, they write quickly and well, and they will take on almost anything. They also know nothing about your project, your customers or what you meant but did not say - and they would sooner give a confident answer than admit a gap.

Most of the skill in using AI is managing that colleague well: telling them what they need to know, being clear about what you want, and checking the work that matters. The rest of this path is those three things.

> You do not need the mathematics to use a model well. You do need the picture: it predicts text, from what it read and from what you give it.
`,
      check: [
        { type: 'choice', q: 'What is a language model doing when it answers your question?', options: ['Looking the answer up in a database of facts', 'Predicting a fitting continuation of the text, piece by piece', 'Searching the web and summarising the results', 'Running a set of rules written by its programmers'], answer: 1, why: 'A model generates the most fitting next piece of text, again and again. There is no lookup step unless the application adds a search tool.' },
        { type: 'tf', q: 'A model gets a little smarter each time you correct it in a conversation.', answer: false, why: 'Its weights are fixed after training. Within one conversation it re-reads your correction each turn, which looks like learning, but a new conversation starts from nothing.' },
      ],
    },
    {
      id: 'b-tokens', path: 'beginner', section: 'basics',
      title: 'Tokens and the context window',
      summary: 'The unit models count in, and the limit on how much they can see at once.',
      body: `
Models do not read letters or words. They read [[token|tokens]]: chunks of text that are often a short word, sometimes part of a longer word, sometimes a single punctuation mark. "Cat" is likely one token. "Unbelievably" may be three or four.

A [[tokenizer]] does the cutting, and each model family has its own. As a rough guide for English, a token is about three-quarters of a word, so a thousand tokens is around 750 words. Other languages, code and unusual names take more tokens for the same amount of text. The guide is only a guide: the same paragraph can come to different counts on different models.

## Why you should care about a unit this small

Two things are measured in tokens, and both matter to you.

**Price.** Providers charge per token, and they charge separately for what you send (input) and what the model writes (output). Output tokens normally cost several times more than input tokens.

**Limits.** Every model has a [[context-window|context window]]: the most tokens it can handle in one request. Current models have large windows - hundreds of thousands of tokens, a million on some - but the limit is real, and it covers everything at once.

## What counts toward the window

People tend to think only the latest question counts. In fact the model sees, and you pay for, all of this on every turn:

- the instructions the application gives the model behind the scenes
- the whole conversation so far, both sides
- any documents, images or search results that were added
- the definitions of any tools the model can use
- the reply it is writing now

This is the model's [[context]]. The model has no memory outside it. When a chat seems to "remember" what you said twenty minutes ago, that is because the application sends the entire conversation again with each new message.

Two practical consequences follow. A long conversation gets more expensive with every turn, because each turn resends everything before it. And when the window fills, something has to give: the application must drop or summarise older material, or the request fails.

## Bigger is not automatically better

A window of a million tokens can hold several long books. It is tempting to paste everything in and let the model sort it out. Sometimes that works well. But models attend less reliably to details buried in a very long context, and you pay for every token whether it helped or not. Ten relevant pages usually beat a thousand loosely related ones.

There is also a separate ceiling on the reply. A setting usually called [[max-tokens|max tokens]] caps how much the model may write in one go. If the answer stops in the middle of a sentence, it hit that cap; it did not run out of ideas.

## What to do with this

- If a conversation has drifted across several topics, start a new one for the new topic. It is cheaper and the model is less distracted.
- When you paste a document, paste the part that matters if you know which part that is.
- If a reply is cut off, ask the model to continue, or raise the output limit if you control it.
- If you are estimating cost, count input and output separately, and remember that a chat resends its history.

> If you need an exact count, use the provider's own token counter for the model you are using. Counting tools built for a different model will be off.
`,
      check: [
        { type: 'choice', q: 'You are 40 messages into a chat. What does the model receive when you send message 41?', options: ['Only message 41', 'Message 41 and a short memory the model keeps internally', 'The whole conversation so far, plus message 41', 'Message 41 and the last reply only'], answer: 2, why: 'The model keeps no memory between requests. The application resends the full conversation every turn, which is why long chats cost more per message.' },
        { type: 'tf', q: 'The context window limits only what you send, not what the model writes back.', answer: false, why: 'The window covers input and output together. There is also a separate cap on the length of a single reply.' },
        { type: 'choice', q: 'A reply stops in the middle of a sentence. The most likely cause is:', options: ['The model lost interest in the topic', 'The reply hit the maximum output length', 'The question was too hard', 'The context window was empty'], answer: 1, why: 'A reply that ends mid-sentence has almost always reached the cap on output tokens. Ask it to continue or raise the limit.' },
      ],
    },
    {
      id: 'b-prompts', path: 'beginner', section: 'basics',
      title: 'What a prompt really is',
      summary: 'The system prompt, the conversation, and why the question at the end is the smallest part.',
      body: `
The word [[prompt]] makes people think of the sentence they type into a box. To the model, the prompt is everything it is given: instructions, background, documents, examples and the conversation so far. The question at the end is often the smallest part.

## The parts of a conversation

Most models take input in the same basic shape: a list of messages, each with a [[role]].

- **User** messages are what the person says.
- **Assistant** messages are what the model said earlier in the conversation.
- The **[[system-prompt|system prompt]]** sits apart from the conversation and applies to all of it.

The system prompt is written by whoever built the application, and users normally never see it. It sets who the model is acting as, what it should and should not do, the tone, the format, and any standing background. When a company's support assistant stays on topic and signs off the same way every time, that is the system prompt at work.

If you only ever use a chat application, you still benefit from knowing this. The application has already told the model a great deal before you type anything. That is one reason the same underlying model behaves differently in different products.

## Why the split matters

Models are trained to give the system prompt more weight than a user message, and to treat user messages as requests made within the rules the system prompt set. This gives a rough order of authority: the model's own training first, then the system prompt, then the user.

It also gives you a rule of thumb for where to put things when you build something:

- stable instructions, the role and reference material go in the system prompt
- the thing that changes each time - this customer's question, this document - goes in the user message

## The model reads all of it, literally

A model has only the text. It cannot see your screen, your tone of voice or what you were thinking. Three habits follow.

**Say what you want done with the material.** Pasting a contract and writing "thoughts?" leaves the model to guess whether you want a summary, a risk review or a rewrite. It will pick one, and it may not be yours.

**Separate material from instructions.** When a prompt mixes your request with a pasted document, mark where the document starts and stops. Simple labelled tags work well, for example {{<contract>}} before it and {{</contract>}} after. The model then knows which words are yours and which are the thing to work on.

**Put long material first and the question last.** With a long document, a question placed after it tends to be answered better than one placed before.

## A conversation is one growing prompt

Each time you reply, the application sends the whole conversation again with your new message on the end. So everything you said earlier is still shaping the answer - including the instruction you gave ten turns ago and forgot about. If a chat starts behaving oddly, an early message is often the reason, and a fresh conversation is often the fix.

> Next time an answer misses, look at what the model was actually given before deciding the model is the problem. Usually something you knew never made it onto the page.
`,
      check: [
        { type: 'choice', q: 'Where do standing rules such as "always answer in formal English" belong when you build an assistant?', options: ['In every user message', 'In the system prompt', 'In the last assistant message', 'Nowhere - the model works them out'], answer: 1, why: 'The system prompt applies to the whole conversation and carries more weight than a user message, so it is the place for stable rules, the role and background.' },
        { type: 'spot', q: 'What is the main problem with this prompt?', prompt: 'Here is our returns policy and a customer email. Returns accepted within 30 days with receipt. Hi, I bought a kettle six weeks ago and it stopped working, what can you do? Sort this out.', options: ['It is too polite', 'The policy, the email and the request run together, and the task is not stated', 'It is too short to work', 'It should be written in capital letters'], answer: 1, why: 'The model cannot tell where the policy ends and the email begins, and "sort this out" does not say whether to draft a reply, decide the case or summarise it. Mark each part and state the task.' },
      ],
    },
    {
      id: 'b-hallucination', path: 'beginner', section: 'basics',
      title: 'Hallucination, and how to check',
      summary: 'Why models state false things with confidence, where it happens most, and what to verify.',
      body: `
A [[hallucination]] is a statement from a model that is false or unsupported and delivered exactly as if it were true: a court case that does not exist, a quotation nobody said, a statistic with a decimal point and no source.

It is the most important limitation to understand, because the output gives you no warning. A wrong answer is as fluent and as confident as a right one.

## Why it happens

Recall how a model works: it produces the text that best fits. When it has seen a fact many times in training, the fitting text is the true text. When it has not - a detail that was rare, recent, private or never written down - the model still produces something that fits the shape of an answer. A citation-shaped gap gets filled with a citation-shaped invention.

The model is not lying. It has no separate record of what it knows to check against. Newer models are much better at saying "I am not sure" or "I could not find that", and they hallucinate far less than earlier ones did. The rate is lower. It is not zero.

## Where the risk is highest

- **Specific details:** names, dates, figures, quotations, page numbers, web addresses, case citations.
- **Anything after the [[knowledge-cutoff|knowledge cutoff]],** or about recent events.
- **Niche subjects** with little written about them.
- **Your own world:** your company's policies, your codebase, your customers. The model has never seen them and will guess from what is typical.
- **Leading questions.** Ask "which study showed X?" and a model may supply a study, even if X is false.
- **Long outputs.** In a twenty-item list, items fifteen to twenty deserve a harder look.

Risk is lower when the model is working on text you gave it - summarising, rewriting, extracting - than when it is recalling facts from memory. That observation is the basis of the best defence.

## How to reduce it

**Give it the source.** Paste the document, or use an application that searches and reads sources for you. Then ask the model to answer from that material only. This is called [[grounding]].

**Ask for the evidence.** Request the exact passage that supports each claim. A [[citation]] you can click or a quotation you can find in the source turns "trust me" into something you can check in seconds.

**Give it a way out.** Add a line such as: "If the document does not say, say so. Do not guess." Models follow this well, and it removes the pressure to produce an answer at any cost.

**Ask neutral questions.** "What does the research say about X?" is safer than "Why is X true?".

## How to check

Match the checking to the stakes. For a birthday poem, none. For anything you will act on, publish or send to a client:

1. Verify every specific - numbers, names, dates, quotations - against a source you trust.
2. Open the links. Confirm the page exists and says what the model claims it says.
3. For code, run it. For calculations, redo them or have the model show its working with a tool.
4. Ask a fresh conversation to review the answer and list what it cannot verify. It is not proof, but it catches a good share of slips.

> Treat a model's answer the way you would treat a draft from a capable assistant you hired last week: probably good, and yours to check before your name goes on it.
`,
      check: [
        { type: 'choice', q: 'Which request carries the highest risk of a hallucinated answer?', options: ['Summarise the report I pasted below', 'Rewrite this paragraph in a friendlier tone', 'Give me three court cases, with citations, that support this argument', 'Turn these meeting notes into a list of actions'], answer: 2, why: 'Recalling specific citations from memory is where invention is most likely. The other three work on text you supplied, which is much safer.' },
        { type: 'tf', q: 'If a model sounds confident and gives precise figures, the answer is probably accurate.', answer: false, why: 'Confidence and precision are features of the writing, not evidence. A hallucinated figure reads exactly like a real one, so specifics need checking against a source.' },
        { type: 'order', q: 'Put these steps for a fact you plan to publish in a sensible order.', steps: ['Give the model the source document and ask it to answer only from it', 'Ask for the exact passage that supports each claim', 'Open the source and confirm the passage is there and says that', 'Publish'], why: 'Ground the answer in a source, ask for the supporting passage, verify it yourself, and only then use it.' },
      ],
    },
    {
      id: 'b-clear', path: 'beginner', section: 'practice',
      title: 'Clear instructions',
      summary: 'Say what you want, for whom, in what form, and what done looks like.',
      body: `
The largest improvement most people can make costs nothing: say what you actually want. Vague requests get generic answers, and the fault is rarely the model's.

## The new-colleague test

Imagine handing your prompt to a capable person who started today and knows nothing about your work. Could they do the task well from the prompt alone? If they would need to ask five questions first, the model needed those answers too. The difference is that the model will not ask. It will guess and carry on.

## What a clear request contains

You do not need a template, but good prompts tend to cover the same ground.

- **The task.** One sentence, with a verb: summarise, compare, draft, extract, review.
- **The purpose.** What the result is for. "So a customer can decide whether to renew" changes what a good summary looks like.
- **The audience.** A board member, a new starter and a regulator need three different documents.
- **The form.** Length, structure, tone, language. "Three bullet points, each under twenty words" is clear. "Keep it brief" is not.
- **What done looks like.** If there is a standard the result must meet, say it.

Compare two prompts for the same job.

Weak: "Write something about our new pricing."

Clear: "Write an email to existing customers announcing our new pricing, which starts on 1 March. They are small business owners who are busy and may be annoyed. Lead with what changes for them, give the new prices in a short table, and explain the one thing they must do before March. Under 200 words, plain and direct, no marketing language."

The second is longer, and every extra sentence removes a guess.

## Explain why, not only what

A rule with a reason works better than a bare rule. "Never use abbreviations" will be followed. "Do not use abbreviations, because this will be read aloud by a screen reader" will be followed and also applied sensibly to cases you did not think of, such as symbols and odd formatting. Models generalise from reasons.

## Say what to do, not only what to avoid

"Do not be too formal" leaves a wide space. "Write the way you would explain it to a friend over coffee" points at a target. Positive instructions are easier to hit. When you do need a prohibition, pair it with the alternative you want.

## Ask for more than you think you need to

Current models tend to do exactly what was asked. If you want suggestions as well as edits, ask for them. If you want the model to go ahead and make the change, say "change it" - "can you suggest some changes?" will get you suggestions.

## One task at a time, or numbered steps

A prompt with four jobs tangled together gets four half-done jobs. Either split them into separate requests, or number them so that nothing is skipped and the answer comes back in the same order.

## Before you send

Read the prompt back and ask:

1. Is the task stated in one sentence?
2. Does it say who the result is for and why?
3. Does it say what form the result should take?
4. Is there anything I know that the model would need, and is not on the page?

> The fastest way to write a good prompt is to notice what you would say out loud to a person, and type that.
`,
      check: [
        { type: 'spot', q: 'What is the biggest weakness in this prompt?', prompt: 'Make this report better.', options: ['It does not say what "better" means, who it is for, or what to change', 'It should say please', 'It is missing an example of a bad report', 'It needs to be longer than one line to be read at all'], answer: 0, why: '"Better" could mean shorter, clearer, more formal or more persuasive. Without the goal, audience and form, the model has to guess.' },
        { type: 'choice', q: 'Which instruction is most likely to be applied sensibly to cases you did not foresee?', options: ['NEVER use jargon.', 'Avoid jargon.', 'Avoid jargon, because the readers are new customers who do not know our product terms.', 'Jargon is bad.'], answer: 2, why: 'A reason lets the model generalise: it will also explain acronyms and product names, not just drop a fixed list of words.' },
      ],
    },
    {
      id: 'b-context', path: 'beginner', section: 'practice',
      title: 'Giving context',
      summary: 'The model knows nothing about your situation. What to supply, and how to lay it out.',
      body: `
A model knows a great deal about the world in general and nothing about your world in particular. It has not read your contract, met your customer or sat in your meeting. The gap between a generic answer and a useful one is usually [[context]] you had and did not give.

## What counts as context

- **The material.** The document, data, email thread or code the task is about. If the answer depends on it, paste it. Describing a document from memory invites a guess.
- **The situation.** Who you are, who the other party is, what has already happened, what is at stake.
- **The constraints.** Budget, deadline, house style, legal limits, the thing your manager will not accept.
- **What you already tried.** It saves the model from proposing what failed.
- **What good looks like.** A past example you were happy with is worth a paragraph of description.

A question such as "How should I reply to this complaint?" produces a polite template. Add the complaint, the customer's history, what your policy allows and the outcome you want, and the reply is one you could send.

## How to lay it out

When a prompt holds several kinds of content, label them. Tags are the simplest way:

~~~
<policy>
Refunds within 30 days with proof of purchase...
</policy>

<customer_email>
I ordered a kettle on 2 January and...
</customer_email>

Using the policy above, draft a reply to the customer...
~~~

There is nothing magic about the tag names. They only need to be clear and used consistently. They stop the model confusing your instructions with the material, and they let you refer to things by name ("using the policy above").

For long material, put the documents first and your question at the end. With several documents, wrap each in its own tag with its title or source, so the model can say which one an answer came from.

## Relevant beats complete

More context is better only up to the point where it is still about the task. A model handed your whole shared drive will find it harder to notice the one clause that matters, and you pay for every [[token]] it reads. Aim to give everything the task needs and little that it does not.

A quick way to decide: would a human expert doing this job want to see it? If yes, include it. If they would skim past it, leave it out.

## Context you should not give

Some things should stay out of a prompt however useful they would be: passwords and [[api-key|API keys]], and personal or confidential information you are not allowed to share with the service you are using. The privacy lesson later in this path covers that properly.

## When you do not know what is missing

Ask. A good closing line for an important prompt is: "Before you start, tell me what else you would need to know to do this well." The model will often name the gap you had not noticed. Then answer, and let it proceed.

> When an answer is generic, do not rephrase the question. Add what you know.
`,
      check: [
        { type: 'choice', q: 'A model gives you a bland, generic answer about handling a supplier dispute. What is the best next step?', options: ['Ask the same question again in capital letters', 'Switch to a different model', 'Add the contract terms, what has happened so far and the outcome you want', 'Tell it to be more creative'], answer: 2, why: 'Generic answers almost always mean missing context. The model can only work from what is on the page.' },
        { type: 'tf', q: 'It is always best to paste in every document you have, so the model has the full picture.', answer: false, why: 'Irrelevant material makes the important detail harder to notice and costs tokens. Give what the task needs; leave out what an expert would skim past.' },
      ],
    },
  ];
}));
