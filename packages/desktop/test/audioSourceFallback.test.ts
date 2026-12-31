import { describe, expect, it } from 'vitest'
import { buildAudioFallbackPayload } from '@/shared/audioSourceFallback'

describe('buildAudioFallbackPayload', () => {
  it('clears a trial URL without mutating the official response', () => {
    const trial = { url: 'preview', freeTrialInfo: { end: 30 }, id: 1 }
    const other = { url: 'other' }
    const original = { code: 200, data: [trial, other], extra: true }
    expect(buildAudioFallbackPayload(original, 'empty')).toEqual({
      status: 200,
      body: {
        ...original,
        data: [{ ...trial, url: '' }, other],
        r3playFallback: {
          reason: 'unblock_unavailable',
          officialStatus: 'trial',
          unblockStatus: 'empty',
        },
      },
    })
    expect(trial.url).toBe('preview')
  })

  it('preserves an upstream error code and message', () => {
    const upstream = { code: 503, message: 'busy' }
    expect(buildAudioFallbackPayload(upstream, 'error')).toMatchObject({
      status: 503,
      body: { ...upstream, r3playFallback: { reason: 'upstream_error', officialStatus: 'error' } },
    })
  })

  it('supplies a complete error body when the official call failed', () => {
    expect(buildAudioFallbackPayload(undefined, 'empty')).toEqual({
      status: 500,
      body: {
        code: 500,
        message: 'no track info',
        r3playFallback: {
          reason: 'upstream_error',
          officialStatus: 'error',
          unblockStatus: 'empty',
        },
      },
    })
  })
})
