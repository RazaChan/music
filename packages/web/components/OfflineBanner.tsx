/**
 * 全局离线提示条：断网时出现在顶部，提示仅缓存内容可播。
 * 恢复联网自动消失。
 */
import { useSnapshot } from 'valtio'
import { useTranslation } from 'react-i18next'
import { AnimatePresence, motion } from 'framer-motion'
import { networkStatus } from '@/web/states/network'
import { ease } from '@/web/utils/const'

const OfflineBanner = () => {
  const { t } = useTranslation()
  const { online } = useSnapshot(networkStatus)

  return (
    <AnimatePresence>
      {!online && (
        <motion.div
          data-testid='offline-banner'
          initial={{ opacity: 0, y: -24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -24 }}
          transition={{ duration: 0.25, ease }}
          className='pointer-events-none fixed left-0 right-0 top-0 z-50 flex justify-center'
        >
          <div className='mt-2 rounded-full bg-neutral-800/90 px-4 py-1.5 text-12 font-bold text-white shadow-lg backdrop-blur dark:bg-white/90 dark:text-neutral-800'>
            {t`common.offline-hint`}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export default OfflineBanner
