# Spindle

Write emails and Slack messages in VS Code with inline completions grounded in your Claude Code conversation. Completions run through the `claude` CLI, signed in with your Claude subscription.

## Usage

1. Open Spindle from the Activity Bar.
2. In CONTEXT, paste a Claude Code `/export` or a summary of it.
3. In INSTRUCTIONS, describe the recipient, the goal, the style, and what to cover.
4. Write your draft in a Markdown or plain text file and press `Ctrl+Alt+L` to complete (or switch to Auto).
5. Press `Tab` to accept all, `Cmd+→` (`Ctrl+→` on Windows/Linux) to accept word by word, or `Esc` to dismiss.

## How it works

- Each completion starts a fresh `claude -p` process with no tools, MCP servers, or user settings.
- The context goes in the system prompt, so prompt caching reuses it across completions.
- The model first copies the unfinished sentence before the cursor; Spindle strips that copy before showing the suggestion.
- Generation stops once the output passes the limit (80 characters in Auto, 300 in Manual), and the text is cut at the last sentence end.

## Development

Requires [pnpm](https://pnpm.io). pnpm downloads the Node.js version pinned in `package.json` (`devEngines.runtime`) and uses it for all scripts.

```sh
pnpm install
pnpm test            # unit tests
pnpm test:e2e        # integration tests in VS Code (calls claude)
pnpm run package     # builds spindle-x.y.z.vsix
```

`bench/` holds the benchmark scripts and results used to choose the approach.
