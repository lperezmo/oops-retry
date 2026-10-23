# oops-retry

A Claude Code mod for those `API Error: Connection lost mid-response` moments.
When a turn dies on an API error, it waits a bit and sends
"Oops, something seems to have gone wrong, can you try that again?" for you.

- Waits 2, 5, 10, 20, then 30 seconds before each retry, with a toast showing the count.
- Gives up after 5 failures in a row and hands it back to you.
- Starts the count over after a clean answer, when you type something, or when you press Esc.
- Skips errors that will not fix themselves: billing, sign-in, bad requests and usage limits.

Runs inside Claude Code as a native mod: no tmux, no watcher process.

## Install

At the Claude Code prompt:

```
/plugin install oops-retry --marketplace lperezmo/oops-retry
```

Answer `y` to add the marketplace, then pick a scope.

From a shell:

```
claude plugin install oops-retry --marketplace lperezmo/oops-retry
```

In the desktop app: click + next to the prompt box, then Plugins, Add marketplace with
`lperezmo/oops-retry`, then Add plugin.

## Tests

```
claude plugin test .
```

## License

MIT
