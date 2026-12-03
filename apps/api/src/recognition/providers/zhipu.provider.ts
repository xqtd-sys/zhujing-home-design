import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import {
  DEFAULT_RECOGNITION_BASE_URL,
  DEFAULT_RECOGNITION_MODEL,
  RECOGNITION_TIMEOUT_MS,
} from '../recognition.constants'
import { RecognitionException } from '../recognition.errors'
import type {
  RecognitionProvider,
  RecognitionProviderInput,
  RecognitionProviderResult,
  RecognitionProviderUsage,
} from '../recognition-provider'

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined
}

function extractContent(payload: unknown): string | undefined {
  if (!payload || typeof payload !== 'object') {
    return undefined
  }

  const choices = (payload as { choices?: unknown }).choices
  if (!Array.isArray(choices) || choices.length === 0) {
    return undefined
  }

  const message = (choices[0] as { message?: unknown })?.message
  if (!message || typeof message !== 'object') {
    return undefined
  }

  const content = (message as { content?: unknown }).content
  if (typeof content === 'string') {
    return content
  }

  if (Array.isArray(content)) {
    const text = content
      .map((part) => {
        if (typeof part === 'string') {
          return part
        }
        if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') {
          return (part as { text: string }).text
        }
        return ''
      })
      .join('')
    return text.length > 0 ? text : undefined
  }

  return undefined
}

function extractUsage(payload: unknown): RecognitionProviderUsage | undefined {
  if (!payload || typeof payload !== 'object') {
    return undefined
  }

  const usage = (payload as { usage?: unknown }).usage
  if (!usage || typeof usage !== 'object') {
    return undefined
  }

  const record = usage as Record<string, unknown>
  const result: RecognitionProviderUsage = {}
  if (typeof record.prompt_tokens === 'number') result.promptTokens = record.prompt_tokens
  if (typeof record.completion_tokens === 'number') result.completionTokens = record.completion_tokens
  if (typeof record.total_tokens === 'number') result.totalTokens = record.total_tokens
  return Object.keys(result).length > 0 ? result : undefined
}

type ZhipuPayload = {
  id?: unknown
  request_id?: unknown
}

@Injectable()
export class ZhipuRecognitionProvider implements RecognitionProvider {
  readonly name = 'zhipu'

  constructor(private readonly config: ConfigService) {}

  isConfigured(): boolean {
    return Boolean(this.config.get<string>('AI_RECOGNITION_API_KEY')?.trim())
  }

  async recognizeFloorplan(input: RecognitionProviderInput): Promise<RecognitionProviderResult> {
    const apiKey = this.config.get<string>('AI_RECOGNITION_API_KEY')?.trim()
    if (!apiKey) {
      throw new RecognitionException('AI_NOT_CONFIGURED', 'AI 户型图识别未配置供应商密钥', 503)
    }

    const baseUrl = (this.config.get<string>('AI_RECOGNITION_BASE_URL') ?? DEFAULT_RECOGNITION_BASE_URL).replace(
      /\/+$/,
      '',
    )
    const model = this.config.get<string>('AI_RECOGNITION_MODEL')?.trim() || DEFAULT_RECOGNITION_MODEL
    const startedAt = Date.now()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), RECOGNITION_TIMEOUT_MS)

    try {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'image_url', image_url: { url: input.imageDataUrl } },
                { type: 'text', text: input.prompt },
              ],
            },
          ],
          stream: false,
          temperature: 0.1,
          top_p: 0.1,
          max_tokens: 8192,
        }),
        signal: controller.signal,
      })

      const raw = await response.text()
      const headerRequestId = asString(response.headers.get('x-request-id'))

      if (!response.ok) {
        if (response.status === 429) {
          throw new RecognitionException('AI_RATE_LIMITED', '供应商限流，请稍后重试', 429)
        }
        throw new RecognitionException('AI_UPSTREAM_ERROR', `供应商返回 ${response.status}`, 502)
      }

      let payload: unknown
      try {
        payload = JSON.parse(raw)
      } catch {
        throw new RecognitionException('AI_INVALID_RESPONSE', '供应商返回内容不是有效 JSON', 502)
      }

      const content = extractContent(payload)
      if (!content || !content.trim()) {
        throw new RecognitionException('AI_INVALID_RESPONSE', '供应商返回内容为空', 502)
      }

      const body = payload as ZhipuPayload
      return {
        content,
        requestId: asString(body.request_id) ?? asString(body.id) ?? headerRequestId,
        status: response.status,
        durationMs: Date.now() - startedAt,
        usage: extractUsage(payload),
      }
    } catch (error) {
      if (error instanceof RecognitionException) {
        throw error
      }
      if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
        throw new RecognitionException('AI_TIMEOUT', 'AI 识别超时', 504)
      }
      throw new RecognitionException('AI_UPSTREAM_ERROR', '调用供应商失败', 502)
    } finally {
      clearTimeout(timer)
    }
  }
}
