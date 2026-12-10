import { dailyCheckIn, fetchUserAccount } from '@/web/api/user'
import { UserApiNames, FetchUserAccountResponse } from '@/shared/api/User'
import { CacheAPIs } from '@/shared/CacheAPIs'
import { IpcChannels } from '@/shared/IpcChannels'
import { useMutation, useQuery } from '@tanstack/react-query'
import { logout as logoutAPI, refreshCookie } from '../auth'
import { setCookies } from '@/web/utils/cookie'
import { teardownLocalSession } from '@/web/utils/session'
import reactQueryClient from '@/web/utils/reactQueryClient'

export default function useUser() {
  const key = [UserApiNames.FetchUserAccount]
  return useQuery({
    queryKey: key,
    queryFn: async () => {
      const existsQueryData = reactQueryClient.getQueryData(key)
      if (!existsQueryData) {
        window.ipcRenderer
          ?.invoke(IpcChannels.GetApiCache, {
            api: CacheAPIs.UserAccount,
          })
          .then(cache => {
            if (cache && !reactQueryClient.getQueryData(key)) reactQueryClient.setQueryData(key, cache)
          })
      }

      return fetchUserAccount()
    },
    refetchOnWindowFocus: true,
  })
}

export function useRefreshCookie() {
  const user = useUser()
  return useQuery({
    queryKey: [UserApiNames.RefreshCookie],
    queryFn: async () => {
      const result = await refreshCookie()
      if (result?.code === 200) {
        setCookies(result.cookie)
      }
      return result
    },
    refetchInterval: 1000 * 60 * 30,
    enabled: !!user.data?.profile?.userId,
  })
}

export function useDailyCheckIn() {
  const user = useUser()
  return useQuery({
    queryKey: [UserApiNames.DailyCheckIn],
    queryFn: async () => {
      try {
        Promise.allSettled([dailyCheckIn(0), dailyCheckIn(1)])
        return 'ok'
      } catch (e: any) {
        return 'error'
      }
    },
    refetchInterval: 1000 * 60 * 30,
    enabled: !!user.data?.profile?.userId,
  })
}

// 判断是否登录,条件是否保存了用户id
export const useIsLoggedIn = () => {
  const { data, isPending, isFetching } = useUser()

  if (isPending && isFetching) return true
  return !!data?.profile?.userId
}

export const logout = async () => {
  await logoutAPI()
  // 本地清理：Cookie + 全部 React Query 缓存 + 桌面端账号（与 301 路径共用）
  await teardownLocalSession()
  await reactQueryClient.refetchQueries({ queryKey: [UserApiNames.FetchUserAccount] })
}

export const useMutationLogout = () => {
  return useMutation({ mutationFn: logout })
}
