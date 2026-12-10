import request from '@/web/utils/request'
import {
  FetchPlaylistParams,
  FetchPlaylistResponse,
  FetchRecommendedPlaylistsParams,
  FetchRecommendedPlaylistsResponse,
  FetchDailyRecommendPlaylistsResponse,
  LikeAPlaylistParams,
  LikeAPlaylistResponse,
  FetchTopPlaylistParams,
  FetchTopPlaylistResponse,
  FetchHQPlaylistParams,
  FetchHQPlaylistResponse,
  FetchDailyRecommendSongsResponse,
  AddSongToPlayListParams,
  AddSongToPlayListResponse,
  FetchRecentSongsResponse,
  FetchRecentSongsParams,
} from '@/shared/api/Playlists'

// hq 歌单
export function fetchHQPlaylist(params: FetchHQPlaylistParams): Promise<FetchHQPlaylistResponse> {
  console.log('hq params: ', params)
  return request({
    url: '/top/playlist/highquality',
    method: 'get',
    params: {
      ...params,
    },
  })
}

// top歌单
export function fetchTopPlaylist(
  params: FetchTopPlaylistParams
): Promise<FetchTopPlaylistResponse> {
  if (!params.cat) params.cat = ''
  return request({
    url: '/top/playlist',
    method: 'get',
    params: {
      ...params,
    },
  })
}

// 歌单详情
export function fetchPlaylist(params: FetchPlaylistParams): Promise<FetchPlaylistResponse> {
  return request({
    url: '/playlist/detail',
    method: 'get',
    params: {
      ...params,
      s: params.s ?? 0,
      timestamp: new Date().getTime(),
    },
  })
}

export function updatePlaylistTrackOrder(pid: number, ids: number[]): Promise<{ code: number }> {
  return request({
    url: '/song/order/update',
    method: 'post',
    data: { pid, ids: JSON.stringify(ids) },
  })
}

// 推荐歌单
export function fetchRecommendedPlaylists(
  params: FetchRecommendedPlaylistsParams
): Promise<FetchRecommendedPlaylistsResponse> {
  return request({
    url: '/personalized',
    method: 'get',
    params,
  })
}

// 听歌历史
export function fetchFetchRecentSongs(
  params: FetchRecentSongsParams
): Promise<FetchRecentSongsResponse> {
  return request({
    url: '/record/recent/song',
    method: 'get',
    params,
  })
}

// 每日推荐歌单（需要登录）
export function fetchDailyRecommendPlaylists(): Promise<FetchDailyRecommendPlaylistsResponse> {
  return request({
    url: '/recommend/resource',
    method: 'get',
    params: {
      timestamp: Date.now(),
    },
  })
}

// 每日推荐歌曲（需要登录）
export function fetchDailyRecommendSongs(): Promise<FetchDailyRecommendSongsResponse> {
  return request({
    url: '/recommend/songs',
    method: 'get',
    params: {
      timestamp: Date.now(),
    },
  })
}

export function likeAPlaylist(params: LikeAPlaylistParams): Promise<LikeAPlaylistResponse> {
  return request({
    url: '/playlist/subscribe',
    method: 'post',
    params: {
      ...params,
      timestamp: Date.now(),
    },
  })
}

export function addSongToPlayList(
  params: AddSongToPlayListParams
): Promise<AddSongToPlayListResponse> {
  return request({
    url: '/playlist/tracks',
    method: 'get',
    params: {
      ...params,
      // timestamp: Date.now(),
    },
  })
}

// 从歌单移除歌曲（仅自建歌单；与 addSongToPlayList 同端点、op=del）
export function removeSongFromPlayList(
  params: AddSongToPlayListParams
): Promise<AddSongToPlayListResponse> {
  return request({
    url: '/playlist/tracks',
    method: 'get',
    params: {
      ...params,
      timestamp: Date.now(),
    },
  })
}

// 新建歌单
export function createPlaylist(name: string): Promise<{ code: number; playlist?: { id: number } }> {
  return request({
    url: '/playlist/create',
    method: 'post',
    params: {
      name,
      timestamp: Date.now(),
    },
  })
}

// 删除歌单（仅自建歌单）
export function deletePlaylist(id: number): Promise<{ code: number }> {
  return request({
    url: '/playlist/delete',
    method: 'post',
    params: {
      id,
      timestamp: Date.now(),
    },
  })
}

// 重命名歌单（仅自建歌单）
export function updatePlaylistName(id: number, name: string): Promise<{ code: number }> {
  return request({
    url: '/playlist/name/update',
    method: 'post',
    params: {
      id,
      name,
      timestamp: Date.now(),
    },
  })
}
