import type { Register, Timer } from 'claude-code'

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

export const register: Register = on => {
  let retries = 0
  let unattended = 0
  // Undefined when StopFailure named no kind: a dropped connection can do that.
  let lastErrorKind: string | undefined
  let pending: Timer | undefined

  const cancelPending = () => {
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
  on('prompt.submit', ($, e, next) => {
    cancelPending()

    if (FROM_PERSON.has(e.origin.kind)) {
      retries = 0
      unattended = 0
    }

    return next(e)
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
      $.ui.toast(`Not retrying: the API said ${lastErrorKind}.`)
      retries = 0
      lastErrorKind = undefined

      return next(e)
    }

    if (retries >= MAX_RETRIES) {
      $.ui.toast(`Still failing after ${MAX_RETRIES} retries, over to you.`)
      retries = 0

      return next(e)
    }

    if (unattended >= MAX_UNATTENDED) {
      $.ui.toast(`Retried ${MAX_UNATTENDED} times since your last message, over to you.`)

      return next(e)
    }

    retries += 1
    unattended += 1
    const attempt = retries
    const seconds = DELAYS[attempt - 1] ?? 30
    $.ui.toast(`Connection hiccup, retrying in ${seconds}s (${attempt}/${MAX_RETRIES})`)

    pending = $.clock.after(seconds * 1000, async () => {
      pending = undefined
      // The kind can land after turn.complete, so check it again here.
      const kind = lastErrorKind
      lastErrorKind = undefined

      if (isHopeless(kind)) {
        $.ui.toast(`Not retrying: the API said ${kind}.`)
        retries = 0

        return
      }

      // Someone with a draft in the box is here to decide for themselves.
      const draft = await $.prompt.read().catch(() => undefined)

      if (draft !== undefined && draft.text.trim() !== '') {
        $.ui.toast('Left the retry to you, since you are typing.')
        retries = 0

        return
      }

      try {
        const sent = await $.prompt.submit({ text: RETRY_TEXT })

        if (sent.drop !== undefined) {
          $.ui.toast('The retry was not accepted, over to you.')
          retries = 0
        }
      } catch {
        $.ui.toast('The retry could not be sent, over to you.')
        retries = 0
      }
    })

    return next(e)
  })
}
