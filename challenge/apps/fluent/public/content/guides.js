// Code guides: copy-ready setup steps. The code itself lives in
// content/snippets/<name>.txt as real files (the test compiles the Python,
// parses the JSON, syntax-checks the shell, and pins every model id, header
// and import to the allowed set), and the page fetches a snippet when its
// guide is opened.
//
// Shape: {id, title, intro, checked: 'YYYY-MM-DD' (the day it was checked
// against the docs), source (which docs), steps: [{text, file?, label?}],
// notes?: [sentences]}.
//
// ACCURACY: every model id, header, parameter and SDK call here was taken
// from the Claude API reference (the claude-api skill, cached 2026-11-03) or
// from modelcontextprotocol.io / code.claude.com as fetched on 2026-12-13.
// Do not edit a snippet from memory - see CLAUDE.md "Accuracy".
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { root.FluentContent = root.FluentContent || {}; root.FluentContent.guides = factory(); }
}(typeof self !== 'undefined' ? self : this, function () {
  var API = 'Claude API reference (Messages API, API version 2026-10-21)';
  var MCP = 'modelcontextprotocol.io quickstart and specification (revision 2026-07-28)';
  var CC = 'Claude Code documentation: Connect Claude Code to tools via MCP';
  var MODEL = 'The model id is claude-opus-5-5, the current default in the reference used. Model ids change: check the models page before you ship.';
  return [
    {
      id: 'g-api-first-call',
      title: 'Your first Claude API call',
      intro: 'Send one message and read the reply, three ways: curl, Python and TypeScript. You need an API key from the Claude Console.',
      checked: '2026-12-13', source: API,
      steps: [
        { text: 'With curl. Three headers are required: the content type, your key, and the API version.', file: 'api-curl.sh.txt', label: 'curl' },
        { text: 'The reply is JSON. Read fields from it with jq.', file: 'api-curl-parse.sh.txt', label: 'curl + jq' },
        { text: 'In Python, with the official SDK. The client reads your key from the environment.', file: 'api-python.py.txt', label: 'Python' },
        { text: 'In TypeScript (or JavaScript: the same SDK, without the types).', file: 'api-typescript.ts.txt', label: 'TypeScript' },
      ],
      notes: [
        MODEL,
        'max_tokens is a ceiling on the reply, not a target. If the reply stops mid-sentence, the stop reason will be max_tokens.',
        'The content of a reply is a list of blocks, not a string. Always look at each block’s type.',
        'For long replies, stream the response so the request does not time out. The SDKs have a stream helper for this.',
        'On this model a request can end with the stop reason "refusal". The API can re-run a declined request on another model if you opt in to its fallbacks feature (a beta): see the current documentation.',
      ],
    },
    {
      id: 'g-tool-use',
      title: 'Tool use: the loop',
      intro: 'Define one tool, let the model ask for it, run it in your own code and send the result back. This is the whole agent loop in about sixty lines.',
      checked: '2026-12-13', source: API,
      steps: [
        { text: 'Python. Note three things: the full assistant turn is kept in the conversation, every tool result goes back in one user message, and the loop has a step limit.', file: 'tools-python.py.txt', label: 'Python' },
        { text: 'The same loop in TypeScript, using the SDK’s own types for messages and tools.', file: 'tools-typescript.ts.txt', label: 'TypeScript' },
      ],
      notes: [
        MODEL,
        'The model never runs your function. It returns a tool_use block; your code decides whether to run it.',
        'A failed tool returns a tool_result with is_error set to true and a message the model can act on. Do not drop the result.',
        'Both SDKs also have a tool runner helper (in beta) that drives this loop for you. Writing it by hand once is the best way to understand it.',
        'Check permissions inside the tool function. A rule written in the prompt is not a control.',
      ],
    },
    {
      id: 'g-structured',
      title: 'Structured output',
      intro: 'Get JSON that is guaranteed to match a schema, so your code can read the reply without defensive parsing.',
      checked: '2026-12-13', source: API,
      steps: [
        { text: 'Python, with a raw JSON Schema in output_config.format. Objects need additionalProperties set to false and their fields listed in required.', file: 'structured-python.py.txt', label: 'Python' },
        { text: 'TypeScript, with a Zod schema and the SDK’s parse helper, which validates the reply for you.', file: 'structured-typescript.ts.txt', label: 'TypeScript' },
        { text: 'For tool arguments, the same guarantee comes from strict: true on the tool definition (beside name and description - not on tool_choice).', file: 'strict-tool.json.txt', label: 'Tool definition' },
      ],
      notes: [
        MODEL,
        'Use output_config.format. An older top-level output_format parameter on messages.create is deprecated.',
        'The schema guarantees the shape of the reply. It cannot guarantee the values are right: validate what matters in code.',
        'A reply cut off at max_tokens, or a refusal, will not be complete JSON. Check the stop reason first.',
        'Guaranteed-schema mode supports a subset of JSON Schema. Check the documentation for what is allowed.',
      ],
    },
    {
      id: 'g-caching',
      title: 'Prompt caching',
      intro: 'Mark the long, stable start of a prompt so repeat requests read it from the cache at a fraction of the price. Then check the usage figures to prove it works.',
      checked: '2026-12-13', source: API,
      steps: [
        { text: 'With curl: cache_control on the last block of the stable part.', file: 'caching-curl.sh.txt', label: 'curl' },
        { text: 'Python: two questions about the same handbook. The first request writes the cache; the second reads it.', file: 'caching-python.py.txt', label: 'Python' },
        { text: 'The same in TypeScript.', file: 'caching-typescript.ts.txt', label: 'TypeScript' },
        { text: 'The shortest form: one top-level cache_control, and the API places the cache point for you.', file: 'caching-auto-python.py.txt', label: 'Python (automatic)' },
      ],
      notes: [
        MODEL,
        'Caching is an exact prefix match. One changed byte before the marker - a date, an id, a reordered tool list - and everything after it is processed again.',
        'The order is tools, then system, then messages. Put what changes after the last marker.',
        'A prefix below the model’s minimum size is not cached, and no error is raised. The minimum differs by model: check the prompt caching documentation.',
        'A cache write costs a little more than normal input and a read costs a small fraction of it. Exact rates differ by model: check the pricing page.',
        'You may place at most four cache markers in one request.',
      ],
    },
    {
      id: 'g-mcp-connect',
      title: 'Connect an MCP server to a client',
      intro: 'Three ways to tell a host about a server: Claude Code’s command, a project file your team shares, and Claude Desktop’s configuration file.',
      checked: '2026-12-13', source: CC + '; ' + MCP,
      steps: [
        { text: 'Claude Code: add servers from the terminal. A remote server is a URL; a local one is a command after a double dash.', file: 'mcp-claude-code.sh.txt', label: 'Terminal' },
        { text: 'A shared project file: .mcp.json at the project root, safe to commit because the token is a reference to an environment variable. An entry with a url must also have a type.', file: 'mcp-project-config.json.txt', label: '.mcp.json' },
        { text: 'Claude Desktop: add the server under mcpServers in claude_desktop_config.json, then restart the app. Use absolute paths.', file: 'mcp-desktop-config.json.txt', label: 'claude_desktop_config.json' },
      ],
      notes: [
        'Claude Desktop’s file is at ~/Library/Application Support/Claude/claude_desktop_config.json on macOS; on Windows it is under %AppData%\\Claude.',
        'Claude Code asks you to approve servers that come from a project’s .mcp.json before it uses them.',
        'If a local server does not appear, check for a JSON syntax error, a relative path, or a command that is not on the path. You may need the full path to the command.',
        'Other hosts store the same information in their own settings. Follow each host’s documentation for field names.',
        'Only connect servers you trust: a local server runs with your access, and every server’s tool descriptions and results are read by the model.',
      ],
    },
    {
      id: 'g-mcp-server-python',
      title: 'A minimal MCP server in Python',
      intro: 'A small notes server with three tools, using the official Python SDK. Each tool is an ordinary function: its type hints become the schema and its docstring becomes the description.',
      checked: '2026-12-13', source: MCP,
      steps: [
        { text: 'Create the project and install the SDK.', file: 'mcp-server-python-setup.sh.txt', label: 'Terminal' },
        { text: 'Put this in notes.py. It logs with the logging module, which writes to standard error.', file: 'mcp-server-python.py.txt', label: 'notes.py' },
        { text: 'Connect it to a host. For Claude Desktop, add this to claude_desktop_config.json with your own absolute path, then restart.', file: 'mcp-desktop-config.json.txt', label: 'claude_desktop_config.json' },
      ],
      notes: [
        'Never write to standard output in a stdio server: it carries the protocol, and a stray print() breaks the connection.',
        'Class and import names follow the quickstart as published on 2026-12-13 (MCPServer). Earlier SDK releases used different names: match the code to the version you install.',
        'Raise ToolError for a failure the model should hear about; the SDK returns it as an error result.',
        'This server keeps notes in memory, so they are gone when it stops. A real one would use a file or a database.',
        'You may need the full path to the uv command in the host’s configuration.',
      ],
    },
    {
      id: 'g-mcp-server-ts',
      title: 'A minimal MCP server in TypeScript',
      intro: 'The same notes server with the official TypeScript SDK: register each tool with a name, a description and a Zod schema, then serve over stdio.',
      checked: '2026-12-13', source: MCP,
      steps: [
        { text: 'Create the project and install the SDK (Node.js 20 or higher).', file: 'mcp-server-typescript-setup.sh.txt', label: 'Terminal' },
        { text: 'Add these fields to package.json.', file: 'mcp-server-typescript-package.json.txt', label: 'package.json' },
        { text: 'Create tsconfig.json.', file: 'mcp-server-typescript-tsconfig.json.txt', label: 'tsconfig.json' },
        { text: 'Put this in src/index.ts.', file: 'mcp-server-typescript.ts.txt', label: 'src/index.ts' },
        { text: 'Build it, then list its tools with the MCP Inspector before any model sees it.', file: 'mcp-inspector.sh.txt', label: 'Terminal' },
      ],
      notes: [
        'Never use console.log in a stdio server: it writes to standard output, which carries the protocol. Use console.error.',
        'The package name and serveStdio follow the quickstart as published on 2026-12-13. Earlier SDK releases used a different package and wiring: match the code to the version you install.',
        'serveStdio asks for a fresh server instance whenever it needs one, which is why the tools are registered inside a function.',
        'To connect it, point a host at node /ABSOLUTE/PATH/TO/notes/build/index.js (see “Connect an MCP server to a client”).',
      ],
    },
    {
      id: 'g-mcp-connector',
      title: 'Use a remote MCP server from the API',
      intro: 'With the MCP connector, the Messages API itself connects to a remote MCP server and runs its tools. No host application of your own is needed.',
      checked: '2026-12-13', source: API,
      steps: [
        { text: 'Python. Two parts are required together: the server in mcp_servers, and an mcp_toolset in tools that names the same server.', file: 'mcp-connector-python.py.txt', label: 'Python' },
      ],
      notes: [
        MODEL,
        'This feature is in beta: it uses client.beta.messages and the beta value shown. Beta names change - check the current documentation.',
        'It reaches remote servers only. For a local stdio server, use the SDK’s MCP helpers or a host application.',
        'It is not available on every cloud platform that serves Claude. Check availability for yours.',
        'The remote server’s tool descriptions and results are read by the model. Connect only servers you trust.',
      ],
    },
  ];
}));
