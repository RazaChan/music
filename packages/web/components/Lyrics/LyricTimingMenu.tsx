import { useRef } from 'react'
import { useClickAway } from 'react-use'
import { useTranslation } from 'react-i18next'
import Icon from '@/web/components/Icon'
import { setLyricOffset } from '@/web/states/lyricOffsets'
import { LYRIC_OFFSET_STEP_MS, MAX_LYRIC_OFFSET_MS } from '@/web/utils/lyricTiming'

const actionClass = 'rounded-8 px-2 py-1.5 text-sm hover:bg-black/10 disabled:opacity-40 dark:hover:bg-white/10'

export default function LyricTimingMenu({ trackID, offsetMs }: { trackID: number; offsetMs: number }) {
  const { t } = useTranslation()
  const details = useRef<HTMLDetailsElement>(null)
  const summary = useRef<HTMLElement>(null)
  useClickAway(details, () => {
    if (details.current) details.current.open = false
  })

  return (
    <details
      ref={details}
      className='absolute right-4 top-3 z-20 md:right-8'
      onKeyDown={event => {
        if (event.key !== 'Escape' || !details.current?.open) return
        event.stopPropagation()
        details.current.open = false
        summary.current?.focus()
      }}
    >
      <summary
        ref={summary}
        className='ml-auto flex w-fit cursor-pointer list-none rounded-full bg-black/10 p-2 text-inherit hover:bg-black/20 dark:bg-white/10 dark:hover:bg-white/20 [&::-webkit-details-marker]:hidden'
        aria-label={t('lyric-timing.title')}
        title={t('lyric-timing.title')}
      >
        <Icon name='more' className='h-5 w-5' />
      </summary>
      <div className='absolute right-0 mt-2 w-max max-w-[calc(100vw-2rem)] rounded-12 border border-black/10 bg-white/95 p-3 text-black shadow-lg backdrop-blur-xl dark:border-white/10 dark:bg-black/95 dark:text-white'>
        <div className='mb-2 flex items-center justify-between gap-4 px-2 text-sm font-medium'>
          {t('lyric-timing.title')}
          <output className='tabular-nums' aria-live='polite'>
            {offsetMs > 0 ? '+' : ''}{offsetMs} ms
          </output>
        </div>
        <div className='flex flex-wrap gap-1'>
          <button type='button' className={actionClass} disabled={offsetMs <= -MAX_LYRIC_OFFSET_MS}
            onClick={() => setLyricOffset(trackID, offsetMs - LYRIC_OFFSET_STEP_MS)}>
            {t('lyric-timing.earlier')}
          </button>
          <button type='button' className={actionClass} disabled={offsetMs >= MAX_LYRIC_OFFSET_MS}
            onClick={() => setLyricOffset(trackID, offsetMs + LYRIC_OFFSET_STEP_MS)}>
            {t('lyric-timing.later')}
          </button>
          <button type='button' className={actionClass} disabled={!offsetMs}
            onClick={() => setLyricOffset(trackID, 0)}>
            {t('lyric-timing.reset')}
          </button>
        </div>
      </div>
    </details>
  )
}
