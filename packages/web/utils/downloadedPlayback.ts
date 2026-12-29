import type {
  DownloadedItem,
  DownloadedTrackMeta,
  DownloadedTrackQuality,
} from '@/web/states/downloads'

export function inferAudioSource(url: string | null | undefined): string | null {
  if (!url) return null
  if (url.includes('126.net')) return 'netease'
  if (url.includes('googlevideo.com')) return 'youtube'
  return null
}

export function createDownloadedTrackQuality(
  info?: { level?: string | null; br?: number | null; source?: string | null } | null,
  url?: string | null
): DownloadedTrackQuality {
  const rawLevel = info?.level
  const rawBr = info?.br
  const rawSource = info?.source
  return {
    level: typeof rawLevel === 'string' && rawLevel ? rawLevel : null,
    br: typeof rawBr === 'number' && Number.isFinite(rawBr) ? rawBr : null,
    source:
      (typeof rawSource === 'string' && rawSource ? rawSource : null) ||
      inferAudioSource(url) ||
      null,
  }
}

export function createDownloadedTrackMeta(
  track: Track | null | undefined,
  quality?: DownloadedTrackQuality | null
): DownloadedTrackMeta | undefined {
  if (!track) return undefined
  const name = typeof track.name === 'string' ? track.name.trim() : ''
  if (!name) return undefined
  const artists = Array.isArray(track.ar)
    ? track.ar
        .map(artist => artist?.name)
        .filter((artistName): artistName is string => typeof artistName === 'string' && !!artistName.trim())
    : []
  const rawAlbum = track.al?.name
  const rawCover = track.al?.picUrl
  return {
    name,
    artists,
    album: typeof rawAlbum === 'string' && rawAlbum ? rawAlbum : undefined,
    coverUrl: typeof rawCover === 'string' && rawCover ? rawCover : undefined,
    durationMs:
      typeof track.dt === 'number' && Number.isFinite(track.dt) && track.dt > 0
        ? track.dt
        : undefined,
    quality: quality ?? { level: null, br: null, source: null },
  }
}

const parseLegacyTitle = (title: string, id: number) => {
  const text = (title || '').trim()
  const separator = text.indexOf(' - ')
  if (separator > 0) {
    const artist = text.slice(0, separator).trim()
    const name = text.slice(separator + 3).trim()
    return { artists: artist ? [artist] : [], name: name || text }
  }
  return { artists: [], name: text || String(id) }
}

export function buildTrackFromDownloaded(item: DownloadedItem): Track {
  const fallback = parseLegacyTitle(item.title, item.id)
  const meta = item.track
  const name = typeof meta?.name === 'string' && meta.name.trim() ? meta.name.trim() : fallback.name
  const artists = Array.isArray(meta?.artists)
    ? meta.artists.filter(artist => typeof artist === 'string' && artist.trim())
    : fallback.artists
  return {
    id: item.id,
    name,
    ar: artists.map((artistName, index) => ({ id: -(index + 1), name: artistName })),
    al: {
      id: 0,
      name: meta?.album || '',
      picUrl: meta?.coverUrl || '',
    },
    dt: meta?.durationMs && meta.durationMs > 0 ? meta.durationMs : 0,
  } as Track
}

export function buildDownloadedQueueTracks(
  items: DownloadedItem[],
  trackIDs: number[]
): Track[] {
  const byId = new Map(items.map(item => [item.id, item]))
  const tracks: Track[] = []
  for (const id of trackIDs) {
    const item = byId.get(id)
    if (item) tracks.push(buildTrackFromDownloaded(item))
  }
  return tracks
}

export function getDownloadedQuality(item: Pick<DownloadedItem, 'track'>) {
  const quality = item.track?.quality
  return {
    level: quality?.level ?? null,
    br: quality?.br ?? null,
    source: quality?.source ?? null,
    fromCache: false,
    fromDownloaded: true as const,
  }
}
