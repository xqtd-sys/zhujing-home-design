import type { ConfigService } from '@nestjs/config'
import type { RecognitionProvider, RecognitionProviderResult } from './recognition-provider'
import { RecognitionService } from './recognition.service'

function makePng(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0)
  buffer.writeUInt32BE(13, 8)
  buffer.write('IHDR', 12, 'ascii')
  buffer.writeUInt32BE(width, 16)
  buffer.writeUInt32BE(height, 20)
  buffer[24] = 8
  buffer[25] = 6
  return buffer
}

function dataUrl(width = 10, height = 10): string {
  return `data:image/png;base64,${makePng(width, height).toString('base64')}`
}

function candidateJson() {
  return JSON.stringify({
    walls: [{ id: 'w1', start: { x: 1, y: 1 }, end: { x: 9, y: 1 }, thicknessPx: 2 }],
    rooms: [
      {
        id: 'r1',
        name: '客厅',
        polygon: [
          { x: 1, y: 1 },
          { x: 9, y: 1 },
          { x: 9, y: 9 },
        ],
      },
    ],
    openings: [{ id: 'o1', wallId: 'w1', type: 'door', offsetPx: 2, widthPx: 2 }],
    furniture: [{ id: 'f1', name: '沙发', center: { x: 5, y: 5 }, widthPx: 2, depthPx: 2, rotation: 0 }],
    warnings: [],
  })
}

type RecognizeMock = jest.Mock<Promise<RecognitionProviderResult>>

function createService(values: Record<string, unknown>, options?: { configured?: boolean; recognize?: RecognizeMock }) {
  const config = { get: jest.fn((key: string) => values[key]) } as unknown as ConfigService
  const recognizeFloorplan =
    options?.recognize ??
    (jest.fn(async () => ({
      content: candidateJson(),
      status: 200,
      durationMs: 3,
    })) as unknown as RecognizeMock)
  const provider: RecognitionProvider = {
    name: 'test',
    isConfigured: jest.fn(() => options?.configured ?? true),
    recognizeFloorplan: recognizeFloorplan as RecognitionProvider['recognizeFloorplan'],
  }
  return { service: new RecognitionService(config, provider), recognizeFloorplan }
}

describe('RecognitionService', () => {
  it('returns disabled when the feature switch is off', () => {
    const { service } = createService({ AI_PLAN_RECOGNITION_ENABLED: false }, { configured: true })

    expect(service.getFloorplanAvailability()).toEqual({ available: false, reason: 'disabled' })
  })

  it('treats a missing switch as disabled', () => {
    const { service } = createService({}, { configured: true })

    expect(service.getFloorplanAvailability()).toEqual({ available: false, reason: 'disabled' })
  })

  it('returns not_configured when enabled without a configured provider', () => {
    const { service } = createService({ AI_PLAN_RECOGNITION_ENABLED: true }, { configured: false })

    expect(service.getFloorplanAvailability()).toEqual({ available: false, reason: 'not_configured' })
  })

  it('returns available when enabled and the provider is configured', () => {
    const { service } = createService({ AI_PLAN_RECOGNITION_ENABLED: true }, { configured: true })

    expect(service.getFloorplanAvailability()).toEqual({ available: true })
  })

  it('rejects disabled and unconfigured recognition before calling the provider', async () => {
    const disabled = createService({ AI_PLAN_RECOGNITION_ENABLED: false }, { configured: true })
    await expect(disabled.service.recognizeFloorplan('u1', dataUrl())).rejects.toMatchObject({ code: 'AI_DISABLED' })
    expect(disabled.recognizeFloorplan).not.toHaveBeenCalled()

    const unconfigured = createService({ AI_PLAN_RECOGNITION_ENABLED: true }, { configured: false })
    await expect(unconfigured.service.recognizeFloorplan('u1', dataUrl())).rejects.toMatchObject({
      code: 'AI_NOT_CONFIGURED',
    })
    expect(unconfigured.recognizeFloorplan).not.toHaveBeenCalled()
  })

  it('parses and returns a valid candidate', async () => {
    const { service, recognizeFloorplan } = createService({ AI_PLAN_RECOGNITION_ENABLED: true })
    const result = await service.recognizeFloorplan('u1', dataUrl(), 'request-1')

    expect(result).toMatchObject({
      image: { width: 10, height: 10 },
      walls: [{ id: 'w1' }],
      rooms: [{ id: 'r1' }],
      openings: [{ id: 'o1' }],
      furniture: [{ id: 'f1' }],
      warnings: [],
    })
    expect(recognizeFloorplan).toHaveBeenCalledTimes(1)
  })

  it('rejects an invalid JSON response', async () => {
    const recognize = jest.fn(async () => ({
      content: 'not json',
      status: 200,
      durationMs: 2,
    })) as unknown as RecognizeMock
    const { service } = createService({ AI_PLAN_RECOGNITION_ENABLED: true }, { recognize })

    await expect(service.recognizeFloorplan('u1', dataUrl())).rejects.toMatchObject({ code: 'AI_INVALID_RESPONSE' })
  })

  it('returns a cached success for the same user and image', async () => {
    const { service, recognizeFloorplan } = createService({ AI_PLAN_RECOGNITION_ENABLED: true })
    const url = dataUrl()

    await service.recognizeFloorplan('u1', url)
    await service.recognizeFloorplan('u1', url)

    expect(recognizeFloorplan).toHaveBeenCalledTimes(1)
  })

  it('deduplicates the same in-flight image and rejects a different image for the same user', async () => {
    let resolveProvider!: (value: RecognitionProviderResult) => void
    const pending = new Promise<RecognitionProviderResult>((resolve) => {
      resolveProvider = resolve
    })
    const recognize = jest.fn(() => pending) as unknown as RecognizeMock
    const { service } = createService({ AI_PLAN_RECOGNITION_ENABLED: true }, { recognize })
    const url = dataUrl()

    const first = service.recognizeFloorplan('u1', url)
    const second = service.recognizeFloorplan('u1', url)
    await expect(service.recognizeFloorplan('u1', dataUrl(11, 10))).rejects.toMatchObject({ code: 'AI_BUSY' })

    resolveProvider({ content: candidateJson(), status: 200, durationMs: 2 })
    const [firstResult, secondResult] = await Promise.all([first, second])
    expect(firstResult).toEqual(secondResult)
    expect(recognize).toHaveBeenCalledTimes(1)
  })
})
