import type { ConfigService } from '@nestjs/config'
import { ZhipuRecognitionProvider } from './zhipu.provider'
import { RecognitionException } from '../recognition.errors'

function createProvider(values: Record<string, unknown>) {
  const config = { get: jest.fn((key: string) => values[key]) } as unknown as ConfigService
  return new ZhipuRecognitionProvider(config)
}

function mockJsonResponse(payload: unknown, status = 200, requestId = 'request-1') {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'x-request-id': requestId }),
    text: async () => JSON.stringify(payload),
  } as unknown as Response
}

describe('ZhipuRecognitionProvider', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('reports configured only when an API key exists', () => {
    expect(createProvider({}).isConfigured()).toBe(false)
    expect(createProvider({ AI_RECOGNITION_API_KEY: '  ' }).isConfigured()).toBe(false)
    expect(createProvider({ AI_RECOGNITION_API_KEY: 'key' }).isConfigured()).toBe(true)
  })

  it('calls the BigModel chat completions endpoint with the vision payload', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      mockJsonResponse({
        id: 'body-id',
        choices: [{ message: { content: '{"walls":[]}' } }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }),
    )
    const provider = createProvider({
      AI_RECOGNITION_API_KEY: 'secret',
      AI_RECOGNITION_MODEL: 'glm-4.1v-thinking-flash',
    })

    const result = await provider.recognizeFloorplan({
      imageDataUrl: 'data:image/png;base64,abc',
      prompt: '找出墙',
    })

    expect(result).toMatchObject({
      content: '{"walls":[]}',
      requestId: 'body-id',
      status: 200,
      usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://open.bigmodel.cn/api/paas/v4/chat/completions')
    const body = JSON.parse((init as RequestInit).body as string)
    expect(body).toMatchObject({
      model: 'glm-4.1v-thinking-flash',
      stream: false,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image_url', image_url: { url: 'data:image/png;base64,abc' } },
            { type: 'text', text: '找出墙' },
          ],
        },
      ],
    })
  })

  it('maps upstream 429 to AI_RATE_LIMITED', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(mockJsonResponse({ error: { message: 'limited' } }, 429))
    const provider = createProvider({ AI_RECOGNITION_API_KEY: 'secret' })

    await expect(
      provider.recognizeFloorplan({ imageDataUrl: 'data:image/png;base64,abc', prompt: 'x' }),
    ).rejects.toMatchObject({ code: 'AI_RATE_LIMITED' })
  })

  it('maps a non-JSON upstream body to AI_INVALID_RESPONSE', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      text: async () => 'not json',
    } as unknown as Response)
    const provider = createProvider({ AI_RECOGNITION_API_KEY: 'secret' })

    await expect(
      provider.recognizeFloorplan({ imageDataUrl: 'data:image/png;base64,abc', prompt: 'x' }),
    ).rejects.toMatchObject({ code: 'AI_INVALID_RESPONSE' })
  })

  it('maps an aborted request to AI_TIMEOUT', async () => {
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(Object.assign(new Error('aborted'), { name: 'AbortError' }))
    const provider = createProvider({ AI_RECOGNITION_API_KEY: 'secret' })

    await expect(
      provider.recognizeFloorplan({ imageDataUrl: 'data:image/png;base64,abc', prompt: 'x' }),
    ).rejects.toMatchObject({ code: 'AI_TIMEOUT' })
  })

  it('rejects when the key is missing', async () => {
    const provider = createProvider({})

    await expect(
      provider.recognizeFloorplan({ imageDataUrl: 'data:image/png;base64,abc', prompt: 'x' }),
    ).rejects.toMatchObject({ code: 'AI_NOT_CONFIGURED' })
  })
})
