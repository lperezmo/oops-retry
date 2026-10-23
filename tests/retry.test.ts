import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const failed = { answer: '', durationMs: 10, isAborted: false, turnId: 't', reason: 'error' } as const
const answered = { ...failed, answer: 'hi', reason: 'answer' } as const

// The engine beneath: records retries and toasts.
function engine(on: On) {
  const submitted: string[] = []
  const toasts: string[] = []
  on('prompt.submit', (_, e) => {
    submitted.push(e.text)

    return { text: e.text }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  on('turn.complete', () => ({ text: '' }))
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
  expect(seen.submitted).toEqual([
    'Oops, something seems to have gone wrong, can you try that again?',
  ])
})

test('it gives up after five failures in a row', async ($, on) => {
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

test('a billing error is not retried', async ($, on) => {
  const clock = mock.clock(on)
  const seen = engine(on)

  await $.turn.complete(failed)
  await $.classic.StopFailure({ error: 'billing_error' })
  await clock.advance(31000)

  expect(seen.submitted).toEqual([])
  expect(seen.toasts.at(-1)).toMatch(/billing_error/)
})

test('the person interrupting cancels a pending retry', async ($, on) => {
  const clock = mock.clock(on)
  const seen = engine(on)

  await $.turn.complete(failed)
  await $.turn.complete({ ...failed, reason: 'aborted', isAborted: true })
  await clock.advance(31000)

  expect(seen.submitted).toEqual([])
})
