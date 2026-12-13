// Advanced path, part 1: fine-tuning, agents, evals, managing context, then
// prompt caching and prompting agents. Claude API specifics come from the
// claude-api reference (see CLAUDE.md "Accuracy").
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { var c = root.FluentContent = root.FluentContent || {}; c.lessons = (c.lessons || []).concat(factory()); }
}(typeof self !== 'undefined' ? self : this, function () {
  return [
    {
      id: 'a-finetune', path: 'advanced', section: 'basics',
      title: 'Fine-tuning versus prompting',
      summary: 'What changing a model’s weights is good for, and why it is rarely the first move.',
      body: `
There are three broad ways to make a model do what you need: write a better prompt, give it better information, or change the model itself. [[fine-tuning|Fine-tuning]] is the third. It is the most involved of the three, and it is frequently reached for too early.

## What fine-tuning is

Fine-tuning continues a model's [[training]] on examples you supply - typically hundreds to thousands of input and output pairs. The model's [[weights]] shift so that it produces outputs like yours by default. The result is a new, private version of the model.

Compare the three approaches by what they change:

- **Prompting** changes the instructions. Nothing about the model changes.
- **Retrieval** changes the information in the [[context]]. See the lesson on [[rag|RAG]].
- **Fine-tuning** changes the model's behaviour at the level of its weights.

## What it is good at

- **A consistent style or format** that is hard to describe and easy to demonstrate: a brand voice, a house structure for reports, a specialised notation.
- **A narrow, repetitive task at high volume,** where a small fine-tuned model can match a large general model at lower cost and with less delay.
- **Shorter prompts.** Behaviour that would take pages of instructions and examples on every request is built in.
- **[[distillation|Distillation]].** Using a large model's outputs to train a small one to do one job.

## What it is bad at

**Adding knowledge.** This is the common misunderstanding. Fine-tuning on your documents does not load them into the model the way a database stores records. The model picks up the flavour of the text and may reproduce fragments, unreliably, with no way to cite a source. For facts, put the facts in the prompt.

**Keeping up with change.** A fine-tuned model is frozen at the moment of training. If your policies change monthly, you retrain monthly. A retrieval index is updated by editing a document.

**Fixing an unclear task.** If you cannot write a prompt that gets good results from a capable model, the task is probably underspecified. Fine-tuning on examples of an underspecified task bakes the confusion in.

## The costs people underestimate

- **Data.** You need a clean, representative set of examples. Assembling and checking it is most of the work.
- **Evaluation.** You need an [[eval]] to know whether the tuned model is better. If you do not have one, you are not ready to fine-tune.
- **Maintenance.** The tuned model is tied to a specific base model. When a better base model is released, your tuned version does not improve; you tune again or stay behind.
- **Availability.** Not every provider offers fine-tuning for every model, and newly released models often do not support it at first. Check before you plan around it.
- **Regression.** Tuning for one behaviour can degrade others.

## The order to try things

1. **Prompt well.** Clear instructions, context, examples. This is quick to change and often sufficient.
2. **Add retrieval** if the model lacks information.
3. **Add structure and tools** if the task needs exact output or actions.
4. **Break the task into steps** if one prompt is doing too much.
5. **Consider fine-tuning** when the above has been done properly, you have an eval and good data, and a specific gap remains - usually style, latency or cost at scale.

Each step up is slower to iterate on. A prompt can be changed in a minute; a fine-tune takes hours and a dataset.

## A fair test before you commit

Before tuning, try the strongest prompt you can write, with twenty good examples in it, on the largest model available. If that achieves the quality you need, you have learned the task is solvable, and the remaining question is only cost and speed. If it does not, more examples in a fine-tune are unlikely to rescue it.

Note, too, that with [[prompt-caching|prompt caching]] a long prompt full of examples is far cheaper to repeat than it used to be. That has removed one of the classic reasons to fine-tune.

> Use the prompt for instructions, retrieval for knowledge, and fine-tuning for ingrained behaviour - in that order of preference.
`,
      check: [
        { type: 'choice', q: 'Your assistant must answer from product documentation that changes every week. What is the best approach?', options: ['Fine-tune the model on the documentation weekly', 'Retrieve the relevant documentation and put it in the prompt', 'Ask the model to remember the documentation', 'Raise the temperature'], answer: 1, why: 'Retrieval keeps answers current and citable by editing documents. Fine-tuning is a poor way to add facts and would need repeating every week.' },
        { type: 'tf', q: 'Fine-tuning on your company’s documents reliably stores their facts in the model.', answer: false, why: 'Fine-tuning shifts behaviour and style. Facts are absorbed unreliably and cannot be cited. Put knowledge in the context instead.' },
      ],
    },
    {
      id: 'a-agents', path: 'advanced', section: 'basics',
      title: 'Agents and the loop',
      summary: 'What makes something an agent, how the loop runs, and when you should not build one.',
      body: `
An [[agent]] is a model using tools in a loop, deciding for itself what to do next. That short description hides most of what makes agents useful and most of what makes them hard.

## Workflow or agent

There are two ways to get multi-step work out of a model.

In a **workflow**, your code decides the steps. Summarise the document, then extract the dates, then draft the email. The model does each step; the order is fixed in advance.

In an **agent**, the model decides the steps. You give it a goal and some tools. It chooses an action, sees what happened, and chooses again, until it judges the goal met.

Workflows are predictable, cheap and easy to test. Agents handle tasks where you cannot know the steps beforehand: debugging, research, anything where the next move depends on what the last one turned up. Use a workflow when you can write the steps down. Use an agent when you cannot.

## The loop

Every agent, however elaborate, runs the same [[agent-loop|loop]].

1. Send the model the conversation so far and the available tools.
2. If the reply asks for tools, run them.
3. Add the results to the conversation.
4. Go to 1.
5. When the reply contains no tool request, the model considers itself finished. Stop.

The [[stop-reason|stop reason]] on each reply tells your code which branch it is on. That is the entire mechanism. An agent is a while-loop around a model call.

The interesting engineering is in what surrounds the loop.

## What the loop needs around it

**Good tools.** An agent is limited by what it can do and by how clearly its tools are described. A few well-designed tools beat many overlapping ones.

**A way to see its own results.** Agents work because they get feedback: the test failed, the file is not there, the search returned nothing. Give tools informative outputs and informative errors. An agent that can check its work - run the tests, re-read the file - corrects many of its own mistakes.

**Limits.** A maximum number of steps, a budget, a timeout. Without them a confused agent loops until something external stops it.

**Context management.** Every tool result is added to the conversation, and long tasks fill the [[context-window|context window]]. Old results must be cleared or summarised. A later lesson covers this.

**Permissions.** Decide which actions run freely and which need a person's approval. Reading is usually free. Changing things that cannot be undone is not.

## Why agents fail

- **Compounding error.** If each step is right 95% of the time, a 20-step task finishes cleanly about a third of the time. Verification steps and the ability to recover matter more than raw accuracy per step.
- **Losing the thread.** Over a long run the original goal is thousands of tokens back. Agents drift, or declare success early.
- **Tool confusion.** Similar tools, vague descriptions, or results too large to digest.
- **Injected instructions.** An agent reading web pages or email will meet text written to redirect it. The more an agent can do, the more this matters.

## Splitting the work

One agent with one context does not scale to very large tasks. A common design uses an [[orchestrator]] that plans and delegates to [[sub-agent|sub-agents]], each working in its own fresh context on one piece and returning a short result. The lead's context stays small, and pieces can run at the same time. The cost is more tokens overall and the need to brief each sub-agent well, since it knows only what it is told.

## Should you build one?

Check four things before choosing an agent.

- **Is the task complex enough?** If the steps are known, a workflow is better.
- **Is it valuable enough** to justify the higher cost and longer run time?
- **Can the model actually do the steps?** Try them by hand in a chat first.
- **Can mistakes be caught and undone?** Tests, review and rollback make agents safe to use. Without them, autonomy is a liability.

If any answer is no, use something simpler.

## Building versus hosting

You can write the loop yourself in a few dozen lines, use an SDK helper that runs it for you, or use a hosted agent service where the provider runs the loop and a sandbox for the tools. Writing it yourself gives the most control. Hosted services remove the infrastructure. The loop is the same in all three.

> An agent is a loop: the model picks an action, your code runs it, the result goes back in. Everything else is what makes that loop dependable.
`,
      check: [
        { type: 'choice', q: 'Each step of an agent succeeds 95% of the time. Roughly how often does a 20-step task finish with no error?', options: ['About 95% of the time', 'About 75% of the time', 'About a third of the time', 'Almost never'], answer: 2, why: '0.95 multiplied by itself 20 times is about 0.36. Errors compound over a long run, which is why verification and recovery matter so much.' },
        { type: 'choice', q: 'You need to process invoices: extract fields, validate totals, post to the ledger - the same three steps every time. What should you build?', options: ['An autonomous agent with many tools', 'A workflow with the three steps fixed in code', 'A team of sub-agents', 'A fine-tuned model'], answer: 1, why: 'When the steps are known in advance, a workflow is cheaper, more predictable and easier to test. Agents are for tasks whose steps cannot be written down beforehand.' },
        { type: 'tf', q: 'An agent loop ends when the model replies without asking for any tool.', answer: true, why: 'A reply with no tool request means the model considers the task finished. Your code should also enforce its own limits on steps, time and spend.' },
      ],
    },
    {
      id: 'a-evals', path: 'advanced', section: 'basics',
      title: 'Evals',
      summary: 'A repeatable test for a prompt or model, so that "better" is something you can measure.',
      body: `
You change a prompt and the three examples you tried look better. Is the prompt better? You do not know. Three examples is an impression. An [[eval]] turns the impression into a measurement: a fixed set of inputs, a way of scoring the outputs, and a number you can compare before and after.

Teams that build dependable AI features are, almost without exception, teams with evals.

## The three parts

**A dataset.** Inputs that represent the real task. The best source is real usage: actual questions, actual documents, with anything private removed. Include the easy cases, the hard ones, and the ones that have gone wrong before. Start with twenty to fifty. A small set you run is worth more than a large one you are still planning.

**A [[grader]].** Something that decides how good each output is.

**A harness.** A script that runs every input through the system, grades the outputs, and reports a score - and lets you look at the individual failures.

## Three kinds of grader

**Code.** Exact match, a regular expression, "is it valid JSON", "does the total equal the sum", "does the code pass the tests". Fast, free, perfectly consistent. Use code wherever the answer can be checked mechanically.

**A model.** An [[llm-judge|LLM as judge]] reads the output and scores it against a [[rubric]]. This handles what code cannot: is the summary faithful to the source, is the tone right, did the reply answer the question. It scales, and it has its own errors.

**People.** The most trustworthy and the most expensive. Use human grading to establish what good looks like and to check the other two.

Most real evals combine them: code for what can be checked exactly, a model judge for the rest, and people auditing a sample.

## Making a model judge trustworthy

- **Write a specific rubric.** "Is the answer good?" produces noise. "Does the answer state the refund deadline, and is it the one in the policy?" produces a signal.
- **Ask for a verdict in a fixed form,** such as pass or fail with a one-line reason. Fine-grained scales from 1 to 10 are less consistent.
- **Have it reason before it rules.**
- **Check it against people.** Grade fifty outputs by hand, run the judge on the same fifty, and compare. If they disagree often, fix the rubric before trusting any score.
- **Judge one thing at a time.** Separate checks for accuracy, completeness and tone are more reliable than one overall mark.

## What to measure

Start from the ways the feature can fail. For a support assistant: wrong facts, missed questions, the wrong tone, breaking policy, failing to escalate. Each becomes a check. For a [[rag|RAG]] system, measure retrieval separately - did the right passage come back - from the final answer. For an agent, measure whether the task was completed, and also how many steps and tokens it took.

## How evals are used

- **Before a change:** run the eval to get a baseline.
- **After a change:** run it again. Did the score move? Which cases flipped?
- **On a new model:** the eval tells you in an hour whether to switch.
- **To catch [[regression|regressions]]:** every fix for a bug in production becomes a new test case, so the bug cannot return unnoticed.

Read the failures, not only the score. The number tells you whether something changed. The individual cases tell you why.

## Pitfalls

- **Testing on what you tuned on.** If you adjust the prompt until every case in the set passes, the set no longer tells you how new inputs will fare. Keep a held-out portion you look at rarely.
- **A set that is too easy.** If everything scores 98%, the eval cannot distinguish a good change from a bad one. Add harder cases.
- **Ignoring variation.** Model output varies between runs. A two-point change on fifty cases may be noise. Run more than once.
- **Mistaking a [[benchmark]] for an eval.** Public benchmarks rank models in general. Only your own eval says how a model does on your task.
- **A stale set.** As usage changes, add new cases from real traffic.

> Without an eval, a prompt change rests on impressions. With one, you can show what improved and what broke.
`,
      check: [
        { type: 'choice', q: 'Which grader should check that an extraction returns valid JSON with all required fields?', options: ['A panel of human reviewers', 'A model judge with a rubric', 'Code', 'No grader is needed'], answer: 2, why: 'Anything that can be checked mechanically should be checked by code: it is fast, free and perfectly consistent. Save model judges for qualities code cannot assess.' },
        { type: 'choice', q: 'You tweak a prompt until all 30 cases in your eval pass. What does the 100% score tell you?', options: ['The prompt will work on all future inputs', 'Little about new inputs - the prompt has been fitted to those 30 cases', 'The model has improved', 'The eval is now complete'], answer: 1, why: 'Tuning against the test set makes the score optimistic. Keep a held-out portion that you do not tune on, and add fresh cases from real usage.' },
        { type: 'order', q: 'Put the steps for evaluating a prompt change in order.', steps: ['Run the eval on the current prompt to get a baseline', 'Make one change to the prompt', 'Run the eval again', 'Read the cases that flipped, not only the score'], why: 'Baseline first, one change at a time, re-run, then look at which individual cases changed and why.' },
      ],
    },
    {
      id: 'a-context', path: 'advanced', section: 'basics',
      title: 'Managing context over long tasks',
      summary: 'What to keep, clear, summarise and store when work outgrows a single window.',
      body: `
A short exchange never tests the [[context-window|context window]]. A long agent run does: every file read, every search result and every tool output is appended, and a few hours of work can produce far more text than fits. Even when it fits, quality suffers. Managing [[context]] is the craft of deciding what the model should be looking at right now.

## Why a full window is a problem before it is full

**Cost.** Each turn resends the whole conversation. A 200,000-token history is 200,000 input tokens on every step - cheaper when cached, never free.

**Speed.** More input takes longer to process.

**Attention.** Models attend less sharply to details in a very long context, and stale material competes with what matters. A tool result from forty steps ago that is no longer true can mislead. Some practitioners call this decay "context rot".

So the aim is not to fill the window efficiently. It is to keep the context small and relevant.

## Four techniques

**Clear what is no longer needed.** Old tool results are the bulk of most long transcripts, and most are useless once acted on: the directory listing, the page that turned out to be irrelevant. Removing them, while keeping the record that the call happened, frees a great deal of room. Some APIs can do this for you; the Claude API calls it context editing.

**Summarise the past.** When the conversation nears a threshold, replace the older part with a summary: what the goal is, what has been done, what was decided, what remains. This is [[compaction]]. It keeps a long task going indefinitely. It also loses detail, so the summary must preserve what later steps will need - file names, decisions and their reasons, open questions.

**Store notes outside the context.** Give the agent somewhere to write: a notes file, a task list, a small database. It records progress and findings there and reads them back when needed. This is what [[memory]] means in practice. Notes survive compaction and even a fresh session, and they let you inspect what the agent thinks it is doing.

**Fetch on demand.** Do not preload everything the agent might need. Give it tools to search and read, and let it pull in what the current step requires. A file path costs a few tokens; the file's contents cost thousands.

## Isolate work in sub-agents

A research step may read fifty pages to produce a five-line answer. If that happens in the main context, all fifty pages stay there. Hand the step to a [[sub-agent]] with its own context, and only the five lines come back. Used well, delegation is as much a context technique as a parallelism one.

## Structure helps the model find things

Within the window, order matters.

- Put stable material - instructions, tool definitions, reference documents - at the start. It is also what [[prompt-caching|prompt caching]] can reuse.
- Put what changes at the end.
- Label documents and results clearly, so the model can tell a current file from an old search result.

## Designing for a restart

The most robust long-running agents assume they will lose their context and plan for it. They keep the state of the work in files: a progress log, a list of what is left, tests that show what passes. A new session reads those and carries on. This is often more dependable than an ever-growing summary, because the files are the truth and a summary is a recollection.

Practical habits that follow:

- at the start of a long task, write the plan down somewhere durable
- record progress after each meaningful step
- keep work in a state that can be checked - commit code, save results
- make the first instruction of a fresh session "read the notes and the log, then continue"

## Tool design is context design

Much context bloat begins in tools that return too much. A search tool that returns ten full documents fills the window in three calls. Return short results with identifiers, let the model ask for more, and offer filters and limits. Trimming a tool's output is one of the cheapest improvements you can make to an agent.

## Choosing among them

- Many bulky tool results: clear old ones.
- A very long conversation that must continue: compaction.
- Work that spans sessions: external notes.
- A step that reads a lot to conclude a little: a sub-agent.

They combine well, and long-running systems usually use all four.

> A large window is room to work in. It should not become a place to keep everything.
`,
      check: [
        { type: 'choice', q: 'An agent’s context is filling with old search results it has already acted on. What is the most direct fix?', options: ['Switch to a model with a bigger window', 'Clear old tool results from the context', 'Raise the output token limit', 'Add more tools'], answer: 1, why: 'Spent tool results are the bulk of long transcripts. Clearing them frees room and removes stale material, at no cost to the work.' },
        { type: 'choice', q: 'A step must read 40 documents to produce one short finding. How do you keep the main context small?', options: ['Paste all 40 documents into the main conversation', 'Give the step to a sub-agent and take back only its finding', 'Ask the model to read faster', 'Disable tools for that step'], answer: 1, why: 'A sub-agent reads in its own context. Only the short result returns, so the main conversation never holds the 40 documents.' },
      ],
    },
    {
      id: 'a-caching', path: 'advanced', section: 'practice',
      title: 'Prompt caching',
      summary: 'Pay full price for a long prefix once, then a fraction - if the prefix stays identical.',
      body: `
Many applications send the same long opening on every request: a detailed system prompt, a set of tool definitions, a reference document. [[prompt-caching|Prompt caching]] lets the provider keep the processed form of that opening for a short time, so that later requests which begin the same way are cheaper and start faster.

This lesson uses the Claude API's design. Other providers differ in detail - some cache automatically - but the central idea is common to all.

## The one rule: it is a prefix match

A cache entry is keyed by the exact content from the very start of the request up to a marked point. A later request gets a [[cache-hit|cache hit]] only if its beginning is byte-for-byte identical up to that point.

Change one character anywhere in the [[prefix]] and everything after that character is processed again at full price. Nearly every caching problem comes back to this.

The request is assembled in a fixed order: tool definitions first, then the system prompt, then the messages. So a change to a tool definition invalidates the cached system prompt and messages as well.

## How you switch it on

You mark where a cacheable section ends by adding a {{cache_control}} field to a content block:

~~~
"system": [
  {
    "type": "text",
    "text": "<long, stable instructions and reference material>",
    "cache_control": { "type": "ephemeral" }
  }
]
~~~

Everything up to and including that block is cached. You may place up to four such markers in a request. There is also a simpler form: a single {{cache_control}} at the top level of the request, which caches up to the last cacheable block automatically.

## Price and lifetime

- **Writing** to the cache costs somewhat more than normal input.
- **Reading** from the cache costs a small fraction of normal input - on the order of a tenth.
- An entry lasts **five minutes** by default and is refreshed each time it is read. A one-hour lifetime is available at a higher write price.

Exact rates differ by model, so check the current pricing page. The shape is what matters: one slightly dearer request, then many much cheaper ones. Caching pays as soon as a prefix is reused even once within its lifetime.

There is a minimum size. Prefixes shorter than a model-specific threshold - from several hundred to a few thousand tokens depending on the model - are not cached at all, and no error is raised.

## Designing for hits

**Stable first, variable last.** Order the request: tools, then fixed instructions, then reference documents, then the conversation, with the newest user message at the end. Anything that varies per request belongs after the last marker.

**Hunt down silent invalidators.** These quietly change the prefix every time:

- the current date or time written into the system prompt
- a request id or user name near the top
- JSON built from a dictionary whose key order is not fixed
- a tool list assembled in a different order on each request
- tools added or removed during a session

Move such values to the end, or into the user message.

**In a conversation, move the marker forward.** Mark the end of the latest turn, so that each request reuses everything before it and adds only the new exchange.

**Do not change models mid-session** without a reason. Caches are per model.

## Check that it works

Every reply reports usage, including two fields: {{cache_creation_input_tokens}}, the tokens written to the cache, and {{cache_read_input_tokens}}, the tokens read from it. On the second identical-prefix request, the read figure should be large.

If it stays at zero, something in the prefix is changing or the prefix is below the minimum size. Compare two consecutive requests byte for byte and find the first difference.

## When it is worth it

- A long system prompt or many tool definitions, used across requests.
- Questions about the same large document.
- Agent loops and multi-turn chats, where each step resends a growing history.
- A set of examples included in every request.

It does little for short prompts, for prefixes that differ on every request, or for traffic so sparse that entries expire between uses.

## Two side effects worth knowing

Caching also reduces the time to the first token, since the cached part is not reprocessed. And cached content is matched exactly, so a cache cannot return a stale answer: it stores processed input, never the model's output.

> Put what never changes at the front, mark where it ends, keep it byte-identical, and confirm the hits in the usage figures.
`,
      check: [
        { type: 'spot', q: 'This system prompt is cached, yet every request shows zero cache reads. What is the cause?', prompt: 'system: "You are the support assistant for Acme. Current time: 2026-12-13T09:41:07Z. <4,000 tokens of policies>" (with cache_control on this block)', options: ['The policies are too long to cache', 'The timestamp near the start changes on every request, so the prefix never matches', 'Caching does not work on system prompts', 'The model name is missing'], answer: 1, why: 'Caching is an exact prefix match. A value that changes each request invalidates everything after it. Move the time to the end of the prompt or into the user message.' },
        { type: 'choice', q: 'How do you confirm that prompt caching is working on the Claude API?', options: ['The reply arrives in capital letters', 'The usage block shows cache_read_input_tokens greater than zero on repeat requests', 'The model says "cached" in its answer', 'There is no way to tell'], answer: 1, why: 'Usage reports tokens written to and read from the cache. If the read figure stays at zero across identical-prefix requests, the prefix is changing or is too short.' },
        { type: 'order', q: 'Order the parts of a request so that caching works best.', steps: ['Tool definitions', 'Fixed system instructions', 'Large reference documents', 'The conversation so far', 'The newest user message'], why: 'Most stable first, most variable last. The prefix up to your marker must be identical between requests.' },
      ],
    },
    {
      id: 'a-agent-prompts', path: 'advanced', section: 'practice',
      title: 'Prompting agents',
      summary: 'Writing system prompts and briefs for models that act over many steps.',
      body: `
Prompting for a single answer and prompting an [[agent]] are different jobs. An agent's prompt is read once and then governs dozens or hundreds of decisions you will not see. Small ambiguities repeat at every step.

## Describe the situation, not only the rules

A list of rules covers the cases you thought of. An agent meets cases you did not. What lets it handle them is understanding the situation: who it is working for, what they are trying to achieve, what good looks like, and where the difficulty is.

Compare: "Never modify files outside src." with "You are working in a shared repository. Other teams own everything outside src and are not expecting changes there. If the task seems to need one, stop and say so."

The second gives the reason, so the agent can act sensibly when a file sits in a grey area. Explain what you are worried about and let the model apply judgement.

## Say what done means

Agents stop when they believe the task is complete. If you have not defined complete, they will pick a definition - often an early one. State the finish line in terms that can be checked: "Done means the test suite passes and the change is described in the changelog." For work with no natural end, say when to stop and report.

## Be explicit about autonomy

The model cannot guess how much freedom you intend. Tell it.

- What may it do without asking? Read files, run tests, search.
- What needs confirmation? Deleting, sending, spending, anything irreversible.
- When it hits something unexpected, should it stop and ask, or use its judgement and note what it did?
- Is anyone watching? An agent working unattended should make reasonable choices and record them, since a question will sit unanswered.

Without this, cautious models ask too often and bold ones do too much.

## Do not over-prompt

Advice written for earlier, less attentive models - instructions in capitals, "CRITICAL", the same rule repeated three times - backfires on current ones. They follow instructions closely, and shouted instructions get applied too broadly and too rigidly. State things once, plainly. Reserve emphasis for the one rule that testing shows is being missed.

Likewise, if you want action, ask for action. "Could you suggest a fix?" gets a suggestion. "Fix it" gets a fix.

## Tool descriptions are part of the prompt

The model chooses a [[tool]] by its description. For each one, say what it does, when to use it, when to prefer something else, and what it returns. If two tools overlap, say which is for what. Many "the agent used the wrong tool" problems are description problems.

## Ask it to verify

Models tend to report success. Counter this by making verification part of the task: "Before reporting, run the tests and include the output", "Re-read the file after editing to confirm the change is there". Ask for reports that separate what was verified from what was assumed.

## Briefing a sub-agent

When one agent hands work to another, the brief is everything the recipient knows. The delegating model has the whole picture and tends to write a short, underspecified note. A good brief contains:

- the goal, and what it is in service of
- what has already been tried or ruled out
- the constraints
- what to return, and in what form
- what makes the task difficult, so the recipient does not solve an easier version of it

If you are designing a multi-agent system, put guidance like this in the orchestrator's prompt.

## Give long tasks a place to keep state

For work that will outlast one [[context-window|context window]], tell the agent to keep notes: a progress file, a list of what remains. Tell it to read them at the start of each session. See the lesson on managing context.

## Test the prompt the way it will run

Reading a prompt is not testing it. Run the agent on real tasks and read the transcripts. Look for where it hesitated, went in circles, or did something surprising, and ask what in the prompt led there. Often the fix is a missing piece of context, not another rule. Add failures to an [[eval]] so that the next edit does not bring them back.

> An agent prompt should read like a briefing to a capable colleague who will work alone: the goal, the reasons, the limits, and how to know when it is finished.
`,
      check: [
        { type: 'spot', q: 'What is the main weakness of this agent system prompt?', prompt: 'You are a coding agent. CRITICAL: NEVER break anything!!! ALWAYS be careful. Fix the bug.', options: ['It is not long enough', 'It shouts vague rules, gives no context, and does not say which bug or what "done" means', 'It should forbid all tool use', 'It needs more exclamation marks'], answer: 1, why: 'Emphasis without content adds anxiety, not guidance. The agent needs the situation, the specific task, the limits with reasons, and a checkable definition of done.' },
        { type: 'choice', q: 'An agent keeps reporting "all done" when tests are still failing. Which prompt change addresses this most directly?', options: ['Tell it to be more confident', 'Define done as "the test suite passes" and require the test output in the report', 'Remove the test tool', 'Ask it to work faster'], answer: 1, why: 'A checkable finish line plus required evidence turns "I think it is done" into something verified.' },
      ],
    },
  ];
}));
