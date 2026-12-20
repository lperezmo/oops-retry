import type { EngineInterface, Register, Timer } from 'claude-code'

// Sent under the plugin's name, never as the person's own words.
const RETRY_TEXT =
  'The last turn was cut off by an API error. Check what already completed, then continue from there. ' +
  'Do not repeat a step that already ran.'
const MAX_RETRIES = 5
// Retries allowed in total between two messages from the person.
const MAX_UNATTENDED = 15
// Seconds to wait before retry 1, 2, 3, 4 and 5.
const DELAYS = [2, 5, 10, 20, 30]

// The only error kinds worth asking again for. Anything else, a kind a later
// build adds included, is left to the person.
const RETRYABLE = new Set<string>(['server_error', 'overloaded', 'unknown'])

// Prompts a person sent, as far as the engine can tell.
const FROM_PERSON = new Set<string>(['composer', 'bridge', 'sdk', 'slack-ping'])

// A toast that fails (the mod unloading mid-retry) is not worth a crash.
function toast($: EngineInterface, text: string) {
  try {
    void Promise.resolve($.ui.toast(text)).catch(() => undefined)
  } catch {
    // Nothing to tell anyone.
  }
}

export const register: Register = on => {
  let retries = 0
  let unattended = 0
  // Undefined when StopFailure named no kind: a dropped connection can do that.
  let lastErrorKind: string | undefined
  let pending: Timer | undefined
  // Goes up each time the session moves on. A retry already firing compares it
  // after each wait, since no timer is left to cancel by then.
  let epoch = 0

  const cancelPending = () => {
    epoch += 1
    pending?.cancel()
    pending = undefined
  }

  const isHopeless = (kind: string | undefined) => kind !== undefined && !RETRYABLE.has(kind)

  // StopFailure names the kind of API error; turn.complete only says "error".
  on('classic.StopFailure', ($, e, next) => {
    // A subagent's failure is its spawner's to handle.
    if (e.agent_id === undefined) {
      lastErrorKind = e.error
    }

    return next(e)
  }).catch(($, e, next) => next(e))

  // Any prompt but this mod's own means the session moved on: drop the retry.
  // One the engine or another hook drops starts nothing, so the retry stands.
  on('prompt.submit', async ($, e, next) => {
    // A retry already past its timer must not land behind this prompt.
    if (pending === undefined) {
      epoch += 1
    }

    const result = await next(e)

    if (result.drop === undefined) {
      cancelPending()

      if (FROM_PERSON.has(e.origin.kind)) {
        retries = 0
        unattended = 0
      }
    }

    return result
  }).catch(($, e, next) => next(e))

  // A turn that starts during the wait, whatever started it, replaces the retry.
  on('turn.start', ($, e, next) => {
    if (e.agentId === undefined) {
      cancelPending()
    }

    return next(e)
  }).catch(($, e, next) => next(e))

  // /clear, resume, exit, unload: there is nothing left to retry.
  on('session.end', ($, e, next) => {
    cancelPending()
    retries = 0
    unattended = 0
    lastErrorKind = undefined

    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.complete', ($, e, next) => {
    if (e.agentId !== undefined) {
      return next(e)
    }

    if (e.reason !== 'error') {
      // A clean answer, or the person interrupted: stop retrying.
      cancelPending()
      retries = 0
      lastErrorKind = undefined

      return next(e)
    }

    if (pending !== undefined) {
      return next(e)
    }

    if (isHopeless(lastErrorKind)) {
      toast($, `Not retrying: the API said ${lastErrorKind}.`)
      retries = 0
      lastErrorKind = undefined

      return next(e)
    }

    if (retries >= MAX_RETRIES) {
      toast($, `Still failing after ${MAX_RETRIES} retries, over to you.`)
      retries = 0

      return next(e)
    }

    if (unattended >= MAX_UNATTENDED) {
      toast($, `Retried ${MAX_UNATTENDED} times since your last message, over to you.`)

      return next(e)
    }

    retries += 1
    unattended += 1
    const attempt = retries
    const seconds = DELAYS[attempt - 1] ?? 30
    toast($, `Connection hiccup, retrying in ${seconds}s (${attempt}/${MAX_RETRIES})`)

    pending = $.clock.after(seconds * 1000, async () => {
      pending = undefined
      const mine = epoch
      // The kind can land after turn.complete, so check it again here.
      const kind = lastErrorKind
      lastErrorKind = undefined

      try {
        if (isHopeless(kind)) {
          toast($, `Not retrying: the API said ${kind}.`)
          retries = 0

          return
        }

        // Someone with a draft in the box is here to decide for themselves.
        const draft = await $.prompt.read().catch(() => undefined)

        // A prompt, a turn or the session's end arrived during the read.
        if (mine !== epoch) {
          return
        }

        if (draft !== undefined && draft.text.trim() !== '') {
          toast($, 'Left the retry to you, since you are typing.')
          retries = 0

          return
        }

        const sent = await $.prompt.submit({ text: RETRY_TEXT })

        if (sent.drop !== undefined) {
          toast($, 'The retry was not accepted, over to you.')
          retries = 0
        }
      } catch {
        toast($, 'The retry could not be sent, over to you.')
        retries = 0
      }
    })

    return next(e)
  })
}
