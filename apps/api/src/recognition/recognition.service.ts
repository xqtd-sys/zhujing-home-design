import { createHash } from 'node:crypto'
import { Inject, Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { buildFloorplanPrompt } from './prompts/floorplan-prompt'
import { parseFloorplanCandidate, type FloorplanCandidate } from './floorplan-candidate'
import { validateImageDataUrl, type ValidatedImage } from './image-validation'
import { extractJsonObject } from './json-extraction'
import { RECOGNITION_PROVIDER, type RecognitionProvider } from './recognition-provider'
import { disabledException, notConfiguredException, RecognitionException } from './recognition.errors'
import type { RecognitionAvailability } from './recognition.types'

const RESULT_CACHE_TTL_MS = 5 * 60_000
const RESULT_CACHE_MAX_ENTRIES = 50

type InFlightRecognition = {
  hash: string
  promise: Promise<FloorplanCandidate>
}

@Injectable()
export class RecognitionService {
  private readonly logger = new Logger(RecognitionService.name)
  private readonly inFlight = new Map<string, InFlightRecognition>()
  private readonly resultCache = new Map<string, { candidate: FloorplanCandidate; expiresAt: number }>()

  constructor(
    private readonly config: ConfigService,
    @Inject(RECOGNITION_PROVIDER) private readonly provider: RecognitionProvider,
  ) {}

  getFloorplanAvailability(): RecognitionAvailability {
    const enabled = this.config.get<boolean>('AI_PLAN_RECOGNITION_ENABLED') === true
    if (!enabled) {
      return { available: false, reason: 'disabled' }
    }

    if (!this.provider.isConfigured()) {
      return { available: false, reason: 'not_configured' }
    }

    return { available: true }
  }

  async recognizeFloorplan(userId: string, imageDataUrl: string, requestId?: string): Promise<FloorplanCandidate> {
    if (this.config.get<boolean>('AI_PLAN_RECOGNITION_ENABLED') !== true) {
      throw disabledException()
    }

    if (!this.provider.isConfigured()) {
      throw notConfiguredException()
    }

    const hash = createHash('sha256').update(imageDataUrl).digest('hex')
    const cacheKey = `${userId}:${hash}`
    const cached = this.resultCache.get(cacheKey)
    if (cached) {
      if (cached.expiresAt > Date.now()) {
        return cached.candidate
      }
      this.resultCache.delete(cacheKey)
    }

    const running = this.inFlight.get(userId)
    if (running) {
      if (running.hash === hash) {
        return running.promise
      }
      throw new RecognitionException('AI_BUSY', '当前用户已有识别请求正在处理', 409)
    }

    const image = validateImageDataUrl(imageDataUrl)
    const prompt = buildFloorplanPrompt(image.width, image.height)
    const promise = this.execute(requestId, image, prompt, cacheKey)
    this.inFlight.set(userId, { hash, promise })

    try {
      return await promise
    } finally {
      this.inFlight.delete(userId)
    }
  }

  private async execute(
    requestId: string | undefined,
    image: ValidatedImage,
    prompt: string,
    cacheKey: string,
  ): Promise<FloorplanCandidate> {
    const startedAt = Date.now()
    let contentLength = 0
    let hasFence = false
    let parseStage: string | undefined
    let providerStatus: number | undefined
    let providerRequestId: string | undefined

    try {
      const providerResult = await this.provider.recognizeFloorplan({
        imageDataUrl: buildImageDataUrl(image),
        prompt,
      })
      contentLength = providerResult.content.length
      hasFence = providerResult.content.includes('```')
      providerStatus = providerResult.status
      providerRequestId = providerResult.requestId

      const extracted = extractJsonObject(providerResult.content)
      parseStage = extracted.stage
      const candidate = parseFloorplanCandidate(extracted.value, {
        width: image.width,
        height: image.height,
      })

      this.cacheResult(cacheKey, candidate)
      this.logger.log(
        JSON.stringify({
          event: 'recognition.succeeded',
          requestId,
          provider: this.provider.name,
          providerRequestId,
          providerStatus,
          durationMs: Date.now() - startedAt,
          providerDurationMs: providerResult.durationMs,
          contentLength,
          hasFence,
          parseStage,
          wallCount: candidate.walls.length,
          roomCount: candidate.rooms.length,
          openingCount: candidate.openings.length,
          furnitureCount: candidate.furniture.length,
          usage: providerResult.usage,
        }),
      )
      return candidate
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          event: 'recognition.failed',
          requestId,
          provider: this.provider.name,
          providerRequestId,
          providerStatus,
          durationMs: Date.now() - startedAt,
          contentLength,
          hasFence,
          parseStage,
          errorName: error instanceof Error ? error.name : 'Unknown',
          code: error instanceof RecognitionException ? error.code : 'UNKNOWN',
        }),
      )
      throw error
    }
  }

  private cacheResult(cacheKey: string, candidate: FloorplanCandidate) {
    this.resultCache.set(cacheKey, {
      candidate,
      expiresAt: Date.now() + RESULT_CACHE_TTL_MS,
    })
    while (this.resultCache.size > RESULT_CACHE_MAX_ENTRIES) {
      const oldestKey = this.resultCache.keys().next().value
      if (typeof oldestKey !== 'string') {
        break
      }
      this.resultCache.delete(oldestKey)
    }
  }
}

function buildImageDataUrl(image: ValidatedImage): string {
  return `data:${image.mime};base64,${image.buffer.toString('base64')}`
}
