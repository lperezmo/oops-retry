import type { Register, Timer } from 'claude-code'

const RETRY_TEXT = 'Oops, something seems to have gone wrong, can you try that again?'
const MAX_RETRIES = 5
// Seconds to wait before retry 1, 2, 3, 4 and 5.
const DELAYS = [2, 5, 10, 20, 30]

// Error kinds that will not clear by asking again.
const HOPELESS = new Set([
  'authentication_failed',
  'oauth_org_not_allowed',
  'account_on_hold',
  'verification_required',
  'billing_error',
  'rate_limit',
  'invalid_request',
  'model_not_found',
  'max_output_tokens',
  'cloud_credential_error',
])

export const register: Register = on => {
  let retries = 0
  let lastErrorKind: string | undefined
  let pending: Timer | undefined

  const cancelPending = () => {
    pending?.cancel()
    pending = undefined
  }

  // StopFailure names the kind of API error; turn.complete only says "error".
  on('classic.StopFailure', ($, e, next) => {
    lastErrorKind = e.error

    return next(e)
  }).catch(($, e, next) => next(e))

  // Anything the person sends themselves starts the count over.
  on('prompt.submit', ($, e, next) => {
    if (e.origin.kind === 'composer' || e.origin.kind === 'bridge') {
      cancelPending()
      retries = 0
    }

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

    if (retries >= MAX_RETRIES) {
      $.ui.toast(`Still failing after ${MAX_RETRIES} retries, over to you.`)
      retries = 0

      return next(e)
    }

    retries += 1
    const attempt = retries
    const seconds = DELAYS[attempt - 1] ?? 30
    $.ui.toast(`Connection hiccup, retrying in ${seconds}s (${attempt}/${MAX_RETRIES})`)

    // The kind can land after turn.complete, so check it when the timer fires.
    pending = $.clock.after(seconds * 1000, () => {
      pending = undefined
      const kind = lastErrorKind
      lastErrorKind = undefined

      if (kind !== undefined && HOPELESS.has(kind)) {
        $.ui.toast(`Not retrying: the API said ${kind}.`)
        retries = 0

        return
      }

      void $.prompt.submit({ text: RETRY_TEXT })
    })

    return next(e)
  })
}
