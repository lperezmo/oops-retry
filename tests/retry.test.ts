import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const failed = { answer: '', durationMs: 10, isAborted: false, turnId: 't', reason: 'error' } as const
const answered = { ...failed, answer: 'hi', reason: 'answer' } as const
const typed = { text: 'hello', wait: false, origin: { kind: 'composer' } } as const

// The engine beneath: records retries and toasts, and holds the prompt box.
function engine(on: On, options: { draft?: string; drop?: string } = {}) {
  const submitted: string[] = []
  const toasts: string[] = []
  on('prompt.submit', (_, e) => {
    if (e.origin.kind !== 'plugin') {
      return { text: e.text }
    }
    if (options.drop !== undefined) {
      return { drop: options.drop }
    }
    submitted.push(e.text)

    return { text: e.text }
  })
  on('prompt.read', () => ({ value: { text: options.draft ?? '', cursor: 0 } }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  on('turn.complete', () => ({ text: '' }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('classic.StopFailure', () => ({}))

  return { submitted, toasts }
}

test('a failed turn is retried after the wait', async ($, on) => {
  const clock = mock.clock(on)
  const seen = engine(on)

  await $.turn.complete(failed)
  await clock.advance(1000)
  expect(seen.submitted).toEqual([])

  await clock.advance(1500)
  expect(seen.submitted.length).toBe(1)
  expect(seen.submitted[0]).toMatch(/Do not repeat a step that already ran/)
})

test('it gives up after five retries in a row', async ($, on) => {
  const clock = mock.clock(on)
  const seen = engine(on)

  for (let i = 0; i < 6; i++) {
    await $.turn.complete(failed)
    await clock.advance(31000)
  }

  expect(seen.submitted.length).toBe(5)
  expect(seen.toasts.at(-1)).toMatch(/after 5 retries/)
})

test('a clean answer starts the count over', async ($, on) => {
  const clock = mock.clock(on)
  const seen = engine(on)

  for (let i = 0; i < 4; i++) {
    await $.turn.complete(failed)
    await clock.advance(31000)
  }
  await $.turn.complete(answered)
  await $.turn.complete(failed)
  await clock.advance(31000)

  expect(seen.submitted.length).toBe(5)
  expect(seen.toasts.at(-1)).toMatch(/\(1\/5\)/)
})

test('a server error named before the turn ends is retried', async ($, on) => {
  const clock = mock.clock(on)
  const seen = engine(on)

  await $.classic.StopFailure({ error: 'server_error' })
  await $.turn.complete(failed)
  await clock.advance(31000)

  expect(seen.submitted.length).toBe(1)
})

test('a billing error named before the turn ends is refused at once', async ($, on) => {
  const clock = mock.clock(on)
  const seen = engine(on)

  await $.classic.StopFailure({ error: 'billing_error' })
  await $.turn.complete(failed)

  expect(seen.toasts).toEqual(['Not retrying: the API said billing_error.'])
  await clock.advance(31000)
  expect(seen.submitted).toEqual([])
})

test('a billing error named after the turn ends is not retried', async ($, on) => {
  const clock = mock.clock(on)
  const seen = engine(on)

  await $.turn.complete(failed)
  await $.classic.StopFailure({ error: 'billing_error' })
  await clock.advance(31000)

  expect(seen.submitted).toEqual([])
  expect(seen.toasts.at(-1)).toMatch(/billing_error/)
})

test('an error kind the mod does not know is not retried', async ($, on) => {
  const clock = mock.clock(on)
  const seen = engine(on)

  await $.classic.StopFailure({ error: 'rate_limit' })
  await $.turn.complete(failed)
  await clock.advance(31000)

  expect(seen.submitted).toEqual([])
})

test("a subagent's error kind is not the main turn's", async ($, on) => {
  const clock = mock.clock(on)
  const seen = engine(on)

  await $.classic.StopFailure({ error: 'billing_error', agent_id: 'a1' })
  await $.turn.complete(failed)
  await clock.advance(31000)

  expect(seen.submitted.length).toBe(1)
})

test("a subagent's failed turn is not retried", async ($, on) => {
  const clock = mock.clock(on)
  const seen = engine(on)

  await $.turn.complete({ ...failed, agentId: 'a1' })
  await clock.advance(31000)

  expect(seen.submitted).toEqual([])
  expect(seen.toasts).toEqual([])
})

test('a turn ending aborted during the wait cancels the retry', async ($, on) => {
  const clock = mock.clock(on)
  const seen = engine(on)

  await $.turn.complete(failed)
  await $.turn.complete({ ...failed, reason: 'aborted', isAborted: true })
  await clock.advance(31000)

  expect(seen.submitted).toEqual([])
})

test('a prompt typed during the wait cancels the retry and starts the count over', async ($, on) => {
  const clock = mock.clock(on)
  const seen = engine(on)

  for (let i = 0; i < 3; i++) {
    await $.turn.complete(failed)
    await clock.advance(31000)
  }
  await $.turn.complete(failed)
  await $.prompt.submit(typed)
  await clock.advance(31000)
  expect(seen.submitted.length).toBe(3)

  await $.turn.complete(failed)
  expect(seen.toasts.at(-1)).toMatch(/\(1\/5\)/)
})

test('a scheduled prompt during the wait cancels the retry', async ($, on) => {
  const clock = mock.clock(on)
  const seen = engine(on)

  await $.turn.complete(failed)
  await $.prompt.submit({ ...typed, origin: { kind: 'scheduled-trigger' } })
  await clock.advance(31000)

  expect(seen.submitted).toEqual([])
})

test('a turn starting during the wait cancels the retry', async ($, on) => {
  const clock = mock.clock(on)
  const seen = engine(on)

  await $.turn.complete(failed)
  await $.turn.start({ text: '', turnId: 't2' })
  await clock.advance(31000)

  expect(seen.submitted).toEqual([])
})

test('the session ending cancels the retry', async ($, on) => {
  const clock = mock.clock(on)
  const seen = engine(on)

  await $.turn.complete(failed)
  await $.session.end({ reason: 'clear', sessionId: 's', resume: { sessionId: 's' } } as never)
  await clock.advance(31000)

  expect(seen.submitted).toEqual([])
})

test('a draft in the prompt box leaves the retry to the person', async ($, on) => {
  const clock = mock.clock(on)
  const seen = engine(on, { draft: 'actually, ' })

  await $.turn.complete(failed)
  await clock.advance(31000)

  expect(seen.submitted).toEqual([])
  expect(seen.toasts.at(-1)).toMatch(/you are typing/)
})

test('a retry the engine drops is reported', async ($, on) => {
  const clock = mock.clock(on)
  const seen = engine(on, { drop: 'limit reached' })

  await $.turn.complete(failed)
  await clock.advance(31000)

  expect(seen.submitted).toEqual([])
  expect(seen.toasts.at(-1)).toMatch(/not accepted/)
})

test('retries stop after fifteen with no message from the person', async ($, on) => {
  const clock = mock.clock(on)
  const seen = engine(on)

  for (let i = 0; i < 20; i++) {
    await $.turn.complete(failed)
    await clock.advance(31000)
    await $.turn.complete(answered)
  }

  expect(seen.submitted.length).toBe(15)
  expect(seen.toasts.at(-1)).toMatch(/15 times since your last message/)
})

test('a prompt arriving while the retry reads the draft stops it', async ($, on) => {
  const clock = mock.clock(on)
  const submitted: string[] = []
  let hasRaced = false
  on('prompt.submit', (_, e) => {
    submitted.push(e.origin.kind)

    return { text: e.text }
  })
  on('prompt.read', async () => {
    if (!hasRaced) {
      hasRaced = true
      await $.prompt.submit(typed)
    }

    return { value: { text: '', cursor: 0 } }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('turn.complete', () => ({ text: '' }))

  await $.turn.complete(failed)
  await clock.advance(31000)

  expect(submitted).toEqual(['composer'])
})

test('the session ending while the retry reads the draft stops it', async ($, on) => {
  const clock = mock.clock(on)
  const submitted: string[] = []
  let hasRaced = false
  on('prompt.submit', (_, e) => {
    submitted.push(e.origin.kind)

    return { text: e.text }
  })
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('prompt.read', async () => {
    if (!hasRaced) {
      hasRaced = true
      await $.session.end({ reason: 'clear', sessionId: 's', resume: { sessionId: 's' } } as never)
    }

    return { value: { text: '', cursor: 0 } }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('turn.complete', () => ({ text: '' }))

  await $.turn.complete(failed)
  await clock.advance(31000)

  expect(submitted).toEqual([])
})

test('a prompt that is dropped during the wait leaves the retry standing', async ($, on) => {
  const clock = mock.clock(on)
  const submitted: string[] = []
  on('prompt.submit', (_, e) => {
    if (e.origin.kind !== 'plugin') {
      return { drop: 'not now' }
    }
    submitted.push(e.text)

    return { text: e.text }
  })
  on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
  on('ui.toast', () => ({ value: undefined }))
  on('turn.complete', () => ({ text: '' }))

  await $.turn.complete(failed)
  await $.prompt.submit({ ...typed, origin: { kind: 'task-notification' } }).catch(() => undefined)
  await clock.advance(31000)

  expect(submitted.length).toBe(1)
})
