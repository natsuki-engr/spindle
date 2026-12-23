# Spindle

Write emails and Slack messages in VS Code with inline completions grounded in your Claude Code conversation. Completions run through the `claude` CLI, signed in with your Claude subscription.

## Requirements

- [Claude Code](https://claude.com/claude-code) installed, with the `claude` command signed in to a Claude subscription. Spindle looks for it on `PATH` and in the usual install locations; set `spindle.cliPath` if it lives elsewhere.
- Each completion is one `claude -p` request and counts toward your plan's usage limits.
- Spindle is an independent project and is not affiliated with or endorsed by Anthropic.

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

Node.js and pnpm versions are pinned in `mise.toml`. With [mise](https://mise.jdx.dev) installed, run `mise install` first.

```sh
pnpm install
pnpm test            # unit tests
pnpm test:e2e        # integration tests in VS Code (calls claude)
pnpm run package     # builds spindle-x.y.z.vsix
```

`bench/` holds the benchmark scripts and results used to choose the approach.
