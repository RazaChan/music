import { expect, it } from 'vitest'
import { classifyAudioSourceFailure, type AudioSourceFallbackMeta } from '@/shared/audioSourceFallback'

it('uses confirmed metadata before trial or offline hints', () => {
  const response = {
    r3playFallback: { reason: 'upstream_error', officialStatus: 'error', unblockStatus: 'error' } satisfies AudioSourceFallbackMeta,
    data: [{ freeTrialInfo: true, url: '' }],
  }
  expect(classifyAudioSourceFailure({ response, isOnline: false })).toBe('upstream_error')
})

it('recognizes a stripped trial URL but leaves playable URLs unclassified', () => {
  const track = { freeTrialInfo: {}, url: '' }
  expect(classifyAudioSourceFailure({ response: { data: [track] } })).toBe('unblock_unavailable')
  track.url = 'preview'
  expect(classifyAudioSourceFailure({ response: { data: [track] } })).toBe('unknown')
})

it('prioritizes explicit offline status over a network error', () => {
  expect(classifyAudioSourceFailure({ isOnline: false, error: Error('network') })).toBe('offline_uncached')
})

it('extracts a valid reason from an Axios error body and rejects arbitrary strings', () => {
  const error = { response: { data: { r3playFallback: { reason: 'unblock_unavailable' } } } }
  expect(classifyAudioSourceFailure({ error })).toBe('unblock_unavailable')
  error.response.data.r3playFallback.reason = 'invalid'
  expect(classifyAudioSourceFailure({ error })).toBe('upstream_error')
})

it('distinguishes HTTP failures from an unexplained empty response', () => {
  expect(classifyAudioSourceFailure({ error: { response: { status: 503 } } })).toBe('upstream_error')
  expect(classifyAudioSourceFailure({ response: { data: [] } })).toBe('unknown')
})
