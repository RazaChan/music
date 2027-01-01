export type AudioSourceFailureReason =
  | 'unblock_unavailable'
  | 'upstream_error'
  | 'offline_uncached'
  | 'stream_load_error'
  | 'unknown'

export type AudioSourceFallbackMeta = {
  reason: 'unblock_unavailable' | 'upstream_error'
  officialStatus: 'trial' | 'empty' | 'error'
  unblockStatus: 'empty' | 'error'
}

type AudioResponse = {
  code?: number
  data?: Array<{ url?: string | null; freeTrialInfo?: unknown }>
  r3playFallback?: AudioSourceFallbackMeta
}

export function buildAudioFallbackPayload(
  fromNetease: AudioResponse | null | undefined,
  unblockStatus: AudioSourceFallbackMeta['unblockStatus'],
  errorMessage?: string
): { status: number; body: Record<string, unknown> } {
  const status = fromNetease?.code ?? 500
  const data = fromNetease?.data
  const trial = data?.[0]?.freeTrialInfo
  const officialStatus = trial ? 'trial' : status === 200 ? 'empty' : 'error'
  const r3playFallback: AudioSourceFallbackMeta = {
    reason: officialStatus === 'error' ? 'upstream_error' : 'unblock_unavailable',
    officialStatus,
    unblockStatus,
  }
  const body = fromNetease ?? { code: 500, message: errorMessage || 'no track info' }
  if (trial && data) {
    return {
      status,
      body: { ...body, data: [{ ...data[0], url: '' }, ...data.slice(1)], r3playFallback },
    }
  }
  return { status, body: { ...body, r3playFallback } }
}

export function classifyAudioSourceFailure({
  response,
  error,
  isOnline,
}: {
  response?: AudioResponse | null
  error?: unknown
  isOnline?: boolean
}): AudioSourceFailureReason {
  const reason = response?.r3playFallback?.reason
  if (reason === 'unblock_unavailable' || reason === 'upstream_error') return reason
  const track = response?.data?.[0]
  if (track?.freeTrialInfo && !track.url) return 'unblock_unavailable'
  if (isOnline === false) return 'offline_uncached'
  if (error != null) {
    const payload = (error as { response?: { data?: AudioResponse } }).response?.data
    const cause = payload?.r3playFallback?.reason
    if (cause === 'unblock_unavailable' || cause === 'upstream_error') return cause
    return 'upstream_error'
  }
  return 'unknown'
}
