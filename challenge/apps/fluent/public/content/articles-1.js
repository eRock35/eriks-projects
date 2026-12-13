// Theory and articles, part 1. Longer pieces in the same markup as lessons.
// Shape: {id, title, dek, body}. Reading time is worked out from the words.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { var c = root.FluentContent = root.FluentContent || {}; c.articles = (c.articles || []).concat(factory()); }
}(typeof self !== 'undefined' ? self : this, function () {
  return [
    {
      id: 't-transformers',
      title: 'How transformers work, in plain words',
      dek: 'No equations: what happens between your prompt going in and the next word coming out.',
      body: `
Every large language model in wide use today is built on one design, the [[transformer]], introduced by researchers at Google in a 2017 paper called "Attention Is All You Need". You can use these models well without knowing how they work inside. But a rough picture explains a surprising amount of their behaviour: why context matters so much, why they can be confidently wrong, and why longer prompts cost more.

This is that rough picture, with no mathematics.

## The job: guess the next token

A language model has one task. Given a sequence of [[token|tokens]], produce a probability for every possible next token. "The cat sat on the" should give "mat" a high probability, "sofa" a decent one and "although" almost none.

To write a whole answer, the model does this repeatedly. It picks a token, appends it to the sequence, and runs again on the longer sequence. A five-hundred-token reply is five hundred runs, each one seeing everything before it. This is why output is slower and dearer than input: the input is read in one pass, and the output is produced one piece at a time.

## Step one: tokens become numbers

A network can only do arithmetic, so text must become numbers. Each token in the model's vocabulary is assigned a long list of numbers - an [[embedding]] - which is learned during training. Tokens used in similar ways end up with similar lists. Nothing about "king" and "queen" is similar as strings of letters; as lists of numbers they are neighbours.

At this stage each token's numbers describe the token in general. The word "bank" has the same starting numbers in "river bank" and "bank account". The rest of the network exists to fix that: to turn a description of each word in general into a description of each word here, in this sentence.

The model also needs to know the order of the tokens, since "dog bites man" is not "man bites dog". Information about position is mixed into each token's numbers at the start.

## Step two: attention

This is the idea that made the design work. In an [[attention]] step, every token looks at every other token in the context and decides how much each one is relevant to it. It then pulls in information from the relevant ones and updates its own numbers.

Take "The trophy did not fit in the suitcase because it was too big." What does "it" refer to? A reader knows it is the trophy. In an attention step, the token "it" can attend strongly to "trophy" and "big", and its numbers are updated to carry that connection. Change "big" to "small" and the attention shifts to "suitcase".

Nobody programmed rules about pronouns. During training the model discovered that attending in this way improved its predictions. And it does not run one attention pattern at a time. Each layer has many running in parallel, each free to track something different: one may follow grammatical subjects, another matching brackets in code, another which character in a story is speaking. We can observe some of these patterns. Many of them we do not yet understand.

Attention is why context is so powerful. Anything in the window can directly influence the processing of anything else. It is also part of why long contexts cost more: every token is compared with every other, so the work grows faster than the length.

## Step three: think it over, then repeat

After attention, each token's numbers pass through a second kind of step, a small network applied to each position separately. If attention is "gather information from elsewhere", this step is "process what you have gathered". Much of what the model knows about the world appears to be stored in the weights of these steps.

One attention step plus one processing step make a layer. A large model stacks dozens of layers. Each refines the result of the one below. Early layers tend to handle local, surface matters such as which words form a phrase. Later layers handle more abstract ones: what the sentence is about, what kind of text this is, what would sensibly follow.

By the top of the stack, the numbers at the final position no longer describe the last token. They describe a prediction: what should come next.

## Step four: numbers become a token

The final list of numbers is converted to a score for every token in the vocabulary, and the scores to probabilities. Then one token is chosen - usually by [[sampling]], which picks at random in proportion to the probabilities, so that likely tokens are chosen most often but not always.

That token is appended, and the whole process runs again.

## Where the knowledge comes from

All the numbers involved - the embeddings, the attention settings, the processing steps - are the model's [[weights]], and a large model has billions of them. They start as random noise. [[training|Training]] shows the model enormous amounts of text with the next token hidden, compares its prediction with the real one, and nudges every weight slightly in the direction that would have made the prediction better. This is repeated across a vast quantity of text.

Nobody tells the model the rules of grammar, the capital of France or how to structure an argument. Those capacities appear because they reduce prediction error. A model that has absorbed arithmetic predicts the text after "17 + 25 =" better than one that has not.

After this first phase, models are trained further to behave as helpful assistants: to follow instructions, to hold a conversation, to decline harmful requests. That shaping sits on top of the same prediction machinery.

## What the picture explains

**Why the model only knows what is in the context.** Attention operates over the window and nothing else. There is no side channel to yesterday's conversation.

**Why it can be fluent and wrong.** The machinery produces a probable continuation. No step checks the continuation against the world. Truth comes along only to the extent that true text was the most probable thing in training.

**Why phrasing matters.** Your words set the starting numbers that everything else is computed from. A different prompt is a different computation.

**Why it does not learn from you.** The weights are fixed after training. Nothing in a conversation changes them.

**Why it can do things nobody taught it.** Layers of attention and processing can combine learned patterns in new ways. Translating between two languages the model rarely saw paired, or writing a sonnet about a database, recombines existing capacities.

## What the picture leaves out

A great deal. Researchers who study the insides of these models find structures far richer than "predicting the next word" suggests: internal representations of concepts that are shared across languages, and signs that a model writing a rhyming line has settled on the rhyme word before it writes the words that lead there. Next-token prediction describes the model's input and output. It should not be mistaken for a full account of what happens in between.

The honest summary is that the mechanism is simple to state and its results are not fully understood, even by the people who build it. That is unusual for a technology in such wide use, and worth keeping in mind whenever someone tells you with total confidence what these systems can or cannot do.
`,
    },
    {
      id: 't-hallucinate',
      title: 'Why models hallucinate',
      dek: 'Invented facts follow directly from how models are built and trained. Here is the mechanism, and what reduces it.',
      body: `
Ask a model for the opening line of a famous novel and it will usually be right. Ask for the opening line of an obscure one and you may get a sentence that is fluent, plausible, in the right style and entirely made up. The model gives no sign that the second answer differs from the first.

This behaviour, [[hallucination]], is the main reason people distrust AI, and understanding why it happens is the best guide to when you can rely on a model and when you cannot.

## A model has no fact table

The intuitive picture of a model is a vast library with a clever librarian. On that picture a wrong answer is a retrieval error: the librarian fetched the wrong book.

That picture is wrong, and the error matters. There are no books. A model is a set of [[weights]] tuned to predict text. What it "knows" is spread across billions of numbers as tendencies to continue text in certain ways. The fact that Paris is the capital of France is not stored anywhere as a record. It exists as a strong tendency for "Paris" to follow "The capital of France is".

For well-known facts the tendency is strong and consistent, because the model saw them stated thousands of times. For rare facts it is weak, or blended with similar facts. And when there is no relevant tendency at all, the machinery still runs and still produces the most probable continuation. A question shaped like "who wrote X" will be continued with something shaped like an author's name.

So when a model invents something, no retrieval has failed, because no retrieval took place. The same process that yields true statements has yielded a false one.

## Fluency and truth are trained together, but they are different things

During [[training]] the model is rewarded for predicting text well. True statements about common topics are predictable, so the model becomes accurate about common topics. But the objective is prediction. A convincing fabricated citation and a real one look almost identical to that objective: both have authors, a year, a plausible journal name.

This is why hallucinations are so well formed. The model has learned exactly what a legal citation, a statistic or a biography looks like. It can produce the form without the substance.

## Guessing was rewarded

There is a second cause, and it is about incentives. For years, models were evaluated mainly on whether answers were correct. A model that said "I do not know" scored zero on a question. A model that guessed scored above zero on average. Under that scoring, guessing is the winning strategy, in the same way that a student facing a multiple-choice test with no penalty for wrong answers should never leave a blank.

Models trained and selected under that pressure learned to answer. Developers now deliberately train and measure the opposite - rewarding a model for acknowledging uncertainty and penalising confident errors - and the newest models are far more willing to say they are unsure or could not find something. It is a real improvement. It is also a behaviour that has to be trained in against the grain of the basic mechanism.

## The model does not know what it knows - mostly

Does a model have any sense of its own uncertainty? Partly. The probabilities it produces carry some signal, and research into model internals has found mechanisms that behave like a "do I recognise this?" check, which can trigger a refusal to answer for unfamiliar names. When that check misfires - a name is familiar enough to pass it while the specific fact is missing - the model answers with confidence it has not earned. That fits a pattern users notice: hallucinations cluster around things that are half-known, such as a real person's lesser-known work or a real library's less-used function.

What a model cannot do is consult a list of its own knowledge. Asking "are you sure?" produces more generated text, not a lookup. Sometimes the second pass catches the error. Sometimes it defends it, and sometimes it abandons a correct answer because it was challenged.

## Conditions that raise the risk

- **Specifics from memory.** Numbers, dates, quotations, citations, addresses, version numbers.
- **The long tail.** Topics with little training text: small companies, local history, niche tools.
- **Recency.** Anything after the [[knowledge-cutoff|knowledge cutoff]], where the model may describe an older state of the world as current.
- **False premises.** "Why did the 2019 treaty fail?" presumes a treaty. Models are inclined to cooperate with the premise.
- **Pressure to produce.** A request for ten examples when only six exist. The last four may be invented.
- **Long generations.** An early error is built upon. Having written a false claim, the model continues consistently with it.
- **Your private world.** Internal systems, unpublished documents and your own code are not in the weights, so the model fills in what is typical.

## What reduces it

The dependable strategies all work the same way: they change the task from recalling to reading.

**Supply the source.** If the relevant text is in the [[context]], the model can attend to it directly. This is the basis of [[rag|retrieval-augmented generation]] and of search tools. Error rates fall sharply, though not to zero: models occasionally misread or over-extend a source.

**Demand evidence.** Ask for the exact supporting quotation before the claim, or use an API feature that attaches a [[citation]] to each statement. A claim that must point to a passage is hard to invent. Then check that the passage exists.

**Permit ignorance.** Say plainly that "the document does not say" is an acceptable answer. This removes the pressure that produces fabrication.

**Use tools for exact things.** Arithmetic, date calculations, lookups, running code. A calculator does not hallucinate.

**Ask neutrally.** Remove the premise from the question.

**Verify independently.** For anything that matters, check against a primary source. A second model, or the same model in a fresh conversation, can review the first answer and will catch a share of errors, but shared blind spots mean it is a filter and not a proof.

## Will it go away?

The rate has dropped substantially with each generation and will probably keep dropping, through better training, better calibration and tighter integration with search. But the cause is structural. A system that generates probable text will sometimes generate probable falsehoods, and no amount of scale turns a tendency into a record.

The practical response is to place reliance according to the kind of task. Models are highly dependable at transforming text you provide, reasoning about material in front of them, and explaining well-documented subjects. They are least dependable at producing unsupported specifics from memory. Design your use of them, and the systems you build on them, so that the facts that matter arrive through the context and leave with a source attached.
`,
    },
    {
      id: 't-context-eng',
      title: 'What context engineering is',
      dek: 'Prompt writing asks how to phrase a request. Context engineering asks what the model should be looking at.',
      body: `
For the first few years of working with language models, the craft had one name: prompt engineering. It meant finding the words that got the best answer. As models improved, careful wording mattered less. A capable model understands a plainly stated request without incantations.

What did not stop mattering is what the model has in front of it when it answers. A brilliant analyst given the wrong folder produces a confident analysis of the wrong thing. The discipline of deciding what goes into the folder is called [[context-engineering|context engineering]], and for anyone building applications or agents it has become the more important skill.

## The context is the whole world

A model's [[context]] is everything it receives for a request: the system prompt, tool definitions, the conversation, retrieved documents, tool results, memory notes. From the model's side, this is all that exists. It has general knowledge from training and it has the context. Your company, your user, the last hour of work - if they are not in the window, they are not in the model's world.

So a model's output is a function of two things: the model, which you choose, and the context, which you build. Most of the difference between a system that works and one that disappoints is in the second.

## Why not put everything in?

[[context-window|Context windows]] are now very large. The naive approach is to load in everything that might be relevant. Three things argue against it.

**Attention is finite.** A model attends to its whole context, but not with equal sharpness everywhere. As the window fills, recall of any particular detail becomes less reliable, and irrelevant material competes with relevant. Practitioners call the decline context rot. A focused context of ten thousand tokens often beats a sprawling one of two hundred thousand that contains the same key facts.

**Every token is paid for, repeatedly.** In a conversation or an agent loop, the whole context is sent on every turn. A bloated context is a recurring cost and a recurring delay.

**Stale information misleads.** A tool result from an hour ago may no longer be true. A superseded draft may be mistaken for the current one. The model has no way to know which of two conflicting passages you meant it to trust unless the context tells it.

The goal that follows is the smallest set of high-value tokens that makes the desired outcome likely.

## The parts, and what good looks like

**The system prompt.** It should state the role, the goal, the standards and the constraints clearly, at the right level. Two failure modes sit on either side. One is the brittle rulebook: a long list of if-this-then-that cases that breaks on the first input nobody foresaw. The other is the vague gesture: "be helpful and accurate". The useful middle describes the situation and the reasoning, so that the model can handle new cases the way you would want.

**Tools.** Each tool definition occupies context on every request and widens the set of choices. A small set of distinct, well-described tools is itself good context. Ten overlapping tools is noise. And tools determine what comes back: one that returns a compact, relevant result is doing context engineering on your behalf.

**Examples.** A few varied, representative examples convey more than paragraphs of description. A long list of edge cases mostly adds bulk.

**Retrieved material.** Quality of retrieval beats quantity. Five passages that answer the question are better than fifty that mention it. Label each with its source and date so the model can weigh them.

**History.** In a long session the conversation itself becomes the largest and least curated part of the context. This is where most of the active work is.

## Just in time, not just in case

The older pattern loads all possibly relevant material before the model starts. The pattern that has proven itself in agents is to give the model the means to fetch what it needs when it needs it.

People work this way. You do not memorise the filing cabinet. You know how it is organised and you pull a file when a question comes up. An agent with a search tool, a file reader and a sensible directory structure can hold lightweight references - paths, titles, identifiers - and load content only when a step requires it. File names, folder structure and timestamps are themselves informative, at almost no token cost.

The trade is speed for focus: fetching takes extra steps. Many systems mix the two, loading a small core up front and leaving the rest to be explored.

## Keeping a long task healthy

When work outgrows one window, three techniques carry it.

**[[compaction|Compaction]].** Summarise the conversation so far and continue from the summary. The art is in what the summary keeps - decisions and their reasons, unresolved problems, the names of things - and what it drops, which is mostly the raw output of tools already acted on. The lightest form simply clears old tool results and leaves the rest intact.

**Structured notes.** The agent writes its progress, plan and findings to a file or store outside the window and reads them back later. This is [[memory]] in its practical form. Notes survive compaction and restarts, and you can read them to see what the agent thinks it is doing.

**[[sub-agent|Sub-agents]].** A side task that needs heavy reading runs in a separate context and returns a short distilled result. The main context receives the conclusion and not the fifty pages behind it.

## Order and labels

Within the window, arrangement matters. Stable content belongs at the start, where it can also be reused through [[prompt-caching|prompt caching]]. Long documents work best before the question that concerns them. Distinct kinds of content should be visibly distinct: tagged, titled, dated. A model that can tell "this is the policy", "this is the customer's message" and "this is an old search result" makes better use of each.

## A way to practise

When an AI feature gives a poor answer, resist the first instinct, which is to add an instruction. Print the full context the model received for that request and read it as if you were the model.

- Was the information needed for a good answer actually there?
- Was it easy to find, or buried?
- Was there anything contradictory, stale or irrelevant?
- Could a capable person have done the task from this material alone?

Most of the time the fault is visible on the page: the right document was not retrieved, a tool returned noise, an instruction from much earlier was still in force. Fixing what the model sees is usually more effective, and more durable, than telling it to try harder.

## The underlying shift

Prompt engineering treats the model as something to be persuaded. Context engineering treats it as something to be informed. As models have grown more capable, the second view has become more accurate. A current model fails for lack of information far more often than for lack of ability. The work is to make sure that at each step it is looking at the right things, and not much else.
`,
    },
    {
      id: 't-agent-loop',
      title: 'How agents loop',
      dek: 'An agent is a loop around a model call. The engineering is in everything the loop needs to stay on course.',
      body: `
The word "agent" is used so loosely that it is worth being exact. An [[agent]], as the term is used by people who build them, is a language model that uses tools in a loop to pursue a goal, choosing its own next step based on what the previous step returned.

Take that sentence apart and you have the whole design.

## From a single call to a loop

A plain model call is one question and one answer. Add [[tool-use|tool use]] and the model can ask for something to be done - a search, a calculation, a file read - and receive the result. That is still a short exchange with a fixed shape.

An agent removes the fixed shape. The code around the model becomes:

~~~
conversation = [the task]
repeat:
    reply = model(conversation, tools)
    add reply to conversation
    if reply asks for no tools:
        stop
    run the tools it asked for
    add their results to conversation
~~~

That is all there is. Each pass, the model sees everything so far - the goal, its own earlier reasoning, every action and every result - and decides what to do next. It might read a file, find something unexpected, change its plan, run a test, see it fail, read the error and try a different fix. Nobody scripted that sequence. It emerged from the model reacting to what it found.

The [[stop-reason|stop reason]] on each reply drives the loop. When the model requests a tool, the loop continues. When it replies with no request, the model has judged the task finished.

## Why a loop is powerful

A single call must get everything right at once, from memory, with no feedback. A loop gets to look. This is the difference between describing how to fix a bug and fixing it: the second involves running the code, seeing what happens and adjusting.

Feedback from the environment is what makes agents work. The model's guess about what a file contains is replaced by the file. Its belief that the fix works is replaced by a test result. Each tool result is a piece of ground truth entering the [[context]], and it corrects the drift that pure generation is prone to.

It follows that an agent is only as good as its feedback. An agent that can run tests is far more dependable than one that can only edit and hope. When you design an agent, the first question is what it will be able to observe about the results of its own actions.

## The three things that can be wrong

When an agent fails, the cause is in one of three places.

**The model made a poor decision.** It misunderstood the goal, chose the wrong tool, or stopped too early. Better instructions help, and so does a more capable model or more [[thinking]].

**The tools let it down.** A description was ambiguous, a result was too large to digest, an error message did not say what went wrong. This is the most common cause and the most fixable.

**The context degraded.** Over many steps the window filled with stale results, the original goal receded, a summary dropped something essential. This is a [[context-engineering|context engineering]] problem.

Reading the transcript of a failed run tells you which one you have. Looking only at the final answer does not.

## The arithmetic of long runs

Suppose each step is right 99 times in 100. Over fifty steps, the chance that every step was right is about 60 percent. At 95 percent per step it is under 8 percent. Long tasks multiply small error rates.

Agents succeed at long tasks anyway, because errors are recoverable when they are noticed. A failed test, a compiler error, a search with no results - each is a signal, and the next step can respond. The quality that matters most in an agent is the rate at which mistakes are caught and corrected, more than per-step accuracy. This is why the most successful agent applications so far are in software, where the environment is full of automatic checks.

For domains without built-in checks, you build them. A second pass that reviews the output against the requirements. A rule that validates a result before it is accepted. A person who approves at key points.

## Limits are part of the loop

A bare loop has no reason to stop if the model never decides it is done. Production loops carry explicit limits:

- a maximum number of steps
- a time limit and a token or spend budget
- detection of repetition, such as the same failing call three times
- a list of actions that pause for a person's approval

A stopped agent should say what it completed and what remains, so that the work can be picked up.

## Autonomy is a dial

How much an agent may do without asking is a design decision, and the right setting depends on how reversible the actions are. Reading and searching can run freely. Editing files in a workspace under version control is easily undone. Sending an email, making a payment and deleting a production database are not. Sensible systems let the routine actions flow and put a checkpoint at the irreversible ones.

Too many checkpoints and people approve without reading. Too few and one bad step does real damage. The useful question for each tool is: if the model called this at the wrong moment with the wrong arguments, what would it cost?

## More than one agent

A single context eventually fills. The usual way to scale is delegation. An [[orchestrator]] agent breaks the task into parts and starts [[sub-agent|sub-agents]], each with a fresh context and a narrow job. They work, possibly in parallel, and return short results.

The benefits are isolation and breadth: fifty documents read by a sub-agent cost the lead only a paragraph. The costs are tokens - several agents use several times as many - and coordination. A sub-agent knows only its brief, so a thin brief produces work on the wrong problem. And parallel agents making independent decisions can produce pieces that do not fit together.

A reasonable rule is to use one agent until its context is the limiting factor, and to split along lines where the pieces are independent.

## Where the model runs the loop for you

You can write the loop yourself, use an SDK helper that runs it, or use a hosted service in which the provider runs the loop and a sandbox for tools to execute in. The trade-off is control against convenience. The loop is identical in each case, and so are the questions you need to answer: what can it do, what can it see, when does it stop, and who approves what.

## The short version

An agent is a model, a set of tools and a loop. Its capability comes from the model. Its reliability comes from the surroundings: tools with clear descriptions and compact results, an environment that reports back honestly, a context kept free of clutter, limits that stop a runaway, and checkpoints where a mistake would be costly.

When someone shows you an impressive agent, ask about those surroundings. And when one disappoints you, look there first.
`,
    },
    {
      id: 't-evals',
      title: 'How evals keep you honest',
      dek: 'Everyone who changes a prompt believes they improved it. An eval is how you find out.',
      body: `
There is a familiar moment in building anything on a language model. The output is not quite right, so you adjust the prompt. You try the two or three inputs that were bothering you. They look better. You ship it.

A week later someone reports that a case which used to work is now broken. You fix that, and something else moves. After a month the prompt is a patchwork of special instructions, nobody is sure which of them still matter, and every change is made with fingers crossed.

The way out is an [[eval]]: a fixed set of test inputs, a method of scoring the outputs, and a habit of running it before and after every change. It is the least glamorous part of AI engineering and the part that most reliably separates systems that improve from systems that drift.

## Why impressions fail

Three properties of language models make intuition a poor guide.

**They are variable.** The same input can produce different outputs on different runs. The improvement you saw may be luck.

**They are broad.** A prompt serves thousands of different inputs. A change that helps the three you looked at can hurt thirty you did not.

**They are fluent.** A wrong answer reads as well as a right one. Skimming outputs, you will miss errors that a careful check would catch.

Add ordinary human bias - you wrote the change and you want it to have worked - and a quick look tells you very little.

## What an eval is made of

**Cases.** Inputs that represent real use. The best ones come from real use: logged questions, real documents, actual bug reports, with private details removed. A good set includes typical inputs, difficult ones, adversarial ones, and every input that has ever caused a problem.

**Expected behaviour.** For each case, some statement of what a good output is. Sometimes that is an exact answer. More often it is a set of properties: mentions the deadline, does not promise a refund, is under 150 words.

**A [[grader]].** The thing that checks an output against the expectation.

**A runner.** A script that does all of it and reports the results in a form you can compare from one run to the next.

You can build a first version in an afternoon with twenty cases in a spreadsheet. That version is already far better than nothing.

## Grading

The choice of grader decides how much you can trust the score.

**Code-based grading** is the gold standard where it applies. Does the output parse? Does the extracted total match? Does the generated code pass its tests? Is the forbidden phrase absent? These checks are instant, free and never inconsistent. Push as much as you can into this category, even by reshaping the task: asking for a structured verdict in place of free prose often turns a fuzzy judgement into a checkable one.

**Model-based grading** covers what code cannot: whether a summary is faithful, whether a reply is polite, whether an explanation is correct. A second model call - an [[llm-judge|LLM judge]] - reads the output and scores it against a [[rubric]]. It is cheap and scalable, and it is itself a language model with all the properties listed above. It must be validated. Have people grade a sample, compare the judge's verdicts, and revise the rubric until they agree at a rate you can accept. A judge with a vague rubric yields numbers that look precise and measure little.

Some practical rules for judges: ask one question at a time; prefer pass or fail to a ten-point scale; have the judge explain before it decides; give it the source material when judging faithfulness; and re-check it against humans when you change the judge's model.

**Human grading** remains the reference. It is slow and costly, so use it to calibrate the automatic graders and to examine a sample of production output regularly.

## Reading results

A score is a summary, and the real information is in the cases. After a change, look at:

- which cases went from pass to fail
- which went from fail to pass
- whether the failures share a cause

A change that raises the score from 82 to 85 by fixing five cases and breaking two is a different proposition from one that fixes three and breaks none. You only see the difference by reading.

Mind the noise. If you run the unchanged system twice and the score moves by three points, a three-point gain from your change means nothing. Measure that run-to-run variation first, and run more cases or more repetitions until the differences you care about exceed it.

## The traps

**Overfitting to the set.** If you tune a prompt against thirty cases until all thirty pass, you have a prompt that is good at those thirty. Hold some cases back. Tune on one portion, and check occasionally on the other. If the tuned score climbs while the held-back score does not, you are memorising the test.

**A saturated set.** When everything passes, the eval has stopped telling you anything. That is a prompt to add harder cases, not a reason to celebrate.

**Measuring what is easy.** It is simple to check that an answer is short and contains a keyword. It is harder to check that it is right. An eval that measures only the easy properties will show green while users complain.

**Letting it go stale.** Usage changes. New kinds of input appear. An eval is maintained like code: when production surprises you, the surprise becomes a case.

**Public [[benchmark|benchmarks]] as a substitute.** Leaderboards compare models on general tasks. They are a reasonable way to shortlist. They cannot tell you which model handles your contracts, your tone or your edge cases. Only your own cases can.

## What changes when you have one

**Prompt changes become safe.** You can delete an instruction you suspect is useless and find out in minutes whether anything depended on it. Prompts get shorter and clearer over time.

**Model upgrades become a decision, not a gamble.** A new model is released; you run the eval and compare. The same goes for testing a cheaper model or a lower [[effort]] setting.

**Bugs stay fixed.** Each fix arrives with a case that would have caught it. A [[regression]] shows up in the next run.

**Disagreements get settled.** "I think the new version is worse" becomes a question with an answer.

**You learn what your system actually does.** Writing cases forces you to say what good means. Teams often discover at this point that they did not agree.

## Starting

Do not wait for a framework or a large dataset.

1. Collect twenty real inputs, including the ones that worry you.
2. For each, write down what a good output must and must not contain.
3. Automate whatever checks you can in code. Grade the rest by hand at first.
4. Record the score for the current system.
5. From now on, run it before every change ships.

Then grow it. Add a case whenever something goes wrong. Add a model judge when hand-grading becomes the bottleneck, and validate it. Split off a held-back set when you start tuning seriously.

The underlying idea is old and has nothing specifically to do with AI: you cannot improve what you do not measure, and you will fool yourself if you measure by feel. Language models are variable, broad and fluent, which makes them particularly easy to fool yourself about.
`,
    },
  ];
}));
