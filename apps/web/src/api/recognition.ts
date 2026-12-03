import type { AxiosError } from 'axios'
import { apiClient } from './client'
import type { ApiEnvelope } from '../types/api'
import type { AiFloorplanCandidate, RecognitionAvailability } from '../types/recognition'

/** AI 识别请求使用独立超时：服务端 75s，这里留 10s 余量；不能改全局 15s。 */
const AI_RECOGNITION_TIMEOUT_MS = 85_000
const AVAILABILITY_TIMEOUT_MS = 5_000

export async function fetchRecognitionAvailability(signal?: AbortSignal): Promise<RecognitionAvailability> {
  const response = await apiClient.get<ApiEnvelope<RecognitionAvailability>>('/recognition/floorplan/availability', {
    timeout: AVAILABILITY_TIMEOUT_MS,
    silent: true,
    signal,
  })
  return response.data.data
}

export async function requestAiFloorplanRecognition(
  imageDataUrl: string,
  signal?: AbortSignal,
): Promise<AiFloorplanCandidate> {
  const response = await apiClient.post<ApiEnvelope<AiFloorplanCandidate>>(
    '/recognition/floorplan',
    { imageDataUrl },
    {
      timeout: AI_RECOGNITION_TIMEOUT_MS,
      silent: true,
      signal,
    },
  )
  return response.data.data
}

/** 把后端统一错误包装转成弹窗内可直接展示的文案；不依赖全局 toast。 */
export function describeRecognitionError(error: unknown): string {
  const axiosError = error as AxiosError<{ code?: string; message?: string }>
  if (axiosError?.code === 'ECONNABORTED') return '云端识别超时，请重试或切回本机识别'
  if (!axiosError?.response) return '网络异常，无法连接识别服务，可切回本机识别'
  const code = axiosError.response.data?.code
  const serverMessage = axiosError.response.data?.message
  if (code === 'AI_DISABLED') return 'AI 识图当前已关闭，请使用本机识别'
  if (code === 'AI_NOT_CONFIGURED') return 'AI 识图尚未配置，请联系服务端管理员'
  if (code === 'AI_TIMEOUT') return '云端识别超时，请重试或切回本机识别'
  if (code === 'AI_RATE_LIMITED') return '请求过于频繁，请稍后再试'
  if (code === 'AI_BUSY') return '当前已有一张图在识别，请稍后再试'
  if (code === 'AI_INVALID_IMAGE' || code === 'AI_IMAGE_TOO_LARGE')
    return '这张图片不符合云端识别要求，请换一张或使用本机识别'
  if (code === 'AI_PAYLOAD_TOO_LARGE') return '图片数据过大，请换一张或使用本机识别'
  if (code === 'AI_INVALID_RESPONSE') return '云端返回的户型结果无法解析，请重试或切回本机识别'
  if (axiosError.response.status === 401) return '登录状态已失效，请重新登录'
  return serverMessage || '云端识别失败，请重试或切回本机识别'
}
