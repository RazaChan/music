import Icon from '@/web/components/Icon'
import { cx } from '@emotion/css'
import { useNavigate } from 'react-router-dom'
import { topbarActionButtonClass } from './actionButtonStyle'

const SettingsButton = ({ className }: { className?: string }) => {
  const navigate = useNavigate()
  return (
    <button
      onClick={() => navigate('/settings')}
      className={cx(topbarActionButtonClass, className)}
    >
      <Icon name='settings' className='h-5 w-5 ' />
    </button>
  )
}

export default SettingsButton
