# oops-retry

A Claude Code mod for those `API Error: Connection lost mid-response` moments.
When a turn dies on an API error, it waits a bit and asks Claude to check what already
completed and carry on from there, without repeating a step that already ran.

- Waits 2, 5, 10, 20, then 30 seconds before each retry, with a toast showing the count.
- Gives up after 5 retries in a row and hands it back to you.
- Starts the count over after a clean answer or when you send a message.
- Retries server errors, overload, errors the API reports as `unknown`, and failed turns
  that came with no error kind at all (a dropped connection can be either of the last two).
  Billing, sign-in, bad requests, usage limits and every other named kind are left to you.
- Drops a waiting retry when anything else starts a turn (your message, a scheduled task,
  another session), when you have a draft in the terminal's prompt box, and on `/clear` or exit.
- Stops after 15 retries with no message from you, so an unattended session cannot loop.

To cancel a retry that is counting down, send any message. Esc stops a running turn, but
nothing is running during the countdown for it to stop.

The retry is sent under the mod's name, not as your own words.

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

## Developing

`tsconfig.json` extends `.claude-plugin/types/`, which Claude Code writes the first time it
loads the mod from this folder (`claude --plugin-dir .`). Until then `tsc` has no types to read;
`claude plugin validate .` and `claude plugin test .` work on a fresh clone.

## License

MIT
