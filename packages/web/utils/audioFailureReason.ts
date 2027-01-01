import type { AudioSourceFailureReason } from '@/shared/audioSourceFallback'

const failureKeys = {
  unblock_unavailable: 'common.failure-reason-unblock-unavailable',
  upstream_error: 'common.failure-reason-upstream-error',
  offline_uncached: 'common.failure-reason-offline-uncached',
  stream_load_error: 'common.failure-reason-stream-load-error',
  unknown: 'common.playback-failed',
} as const

export const audioFailureKey = (reason: AudioSourceFailureReason = 'unknown') => failureKeys[reason]
