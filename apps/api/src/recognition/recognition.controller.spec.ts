import { ValidationPipe, type ExecutionContext, type INestApplication } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { ApiExceptionFilter } from '../common/api-exception.filter'
import { ApiResponseInterceptor } from '../common/api-response.interceptor'
import { requestIdMiddleware } from '../common/request-id.middleware'
import { RecognitionController } from './recognition.controller'
import { RECOGNITION_PROVIDER } from './recognition-provider'
import { RecognitionUserRateLimitGuard } from './guards/recognition-user-rate-limit.guard'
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

describe('RecognitionController', () => {
  let app: INestApplication | undefined

  afterEach(async () => {
    await app?.close()
    app = undefined
  })

  async function createApp(values: Record<string, unknown>, configured: boolean, recognize?: jest.Mock) {
    const moduleRef = await Test.createTestingModule({
      controllers: [RecognitionController],
      providers: [
        RecognitionService,
        RecognitionUserRateLimitGuard,
        {
          provide: ConfigService,
          useValue: { get: (key: string) => values[key] },
        },
        {
          provide: RECOGNITION_PROVIDER,
          useValue: {
            name: 'test',
            isConfigured: () => configured,
            recognizeFloorplan:
              recognize ??
              jest.fn(async () => ({
                content: candidateJson(),
                status: 200,
                durationMs: 1,
              })),
          },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          context.switchToHttp().getRequest().user = { id: 'user-1', username: 'tester', role: 'user' }
          return true
        },
      })
      .compile()

    app = moduleRef.createNestApplication()
    app.setGlobalPrefix('api/v1')
    app.use(requestIdMiddleware)
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
    app.useGlobalFilters(new ApiExceptionFilter())
    app.useGlobalInterceptors(new ApiResponseInterceptor())
    await app.init()
    return app
  }

  it('wraps the disabled response in the project envelope', async () => {
    const server = await createApp({ AI_PLAN_RECOGNITION_ENABLED: false }, true)
    const response = await request(server.getHttpServer()).get('/api/v1/recognition/floorplan/availability').expect(200)

    expect(response.body).toMatchObject({
      code: 'OK',
      message: 'success',
      data: { available: false, reason: 'disabled' },
    })
    expect(typeof response.body.requestId).toBe('string')
  })

  it('returns not_configured when enabled without a configured provider', async () => {
    const server = await createApp({ AI_PLAN_RECOGNITION_ENABLED: true }, false)
    const response = await request(server.getHttpServer()).get('/api/v1/recognition/floorplan/availability').expect(200)

    expect(response.body.data).toEqual({ available: false, reason: 'not_configured' })
  })

  it('returns available when enabled and configured', async () => {
    const server = await createApp({ AI_PLAN_RECOGNITION_ENABLED: true }, true)
    const response = await request(server.getHttpServer()).get('/api/v1/recognition/floorplan/availability').expect(200)

    expect(response.body.data).toEqual({ available: true })
  })

  it('returns the candidate through the project envelope', async () => {
    const server = await createApp({ AI_PLAN_RECOGNITION_ENABLED: true }, true)
    const response = await request(server.getHttpServer())
      .post('/api/v1/recognition/floorplan')
      .send({ imageDataUrl: dataUrl() })
      .expect(200)

    expect(response.body).toMatchObject({
      code: 'OK',
      message: 'success',
      data: {
        image: { width: 10, height: 10 },
        walls: [{ id: 'w1' }],
        rooms: [{ id: 'r1' }],
      },
    })
  })

  it('rejects disabled recognition with AI_DISABLED', async () => {
    const recognize = jest.fn()
    const server = await createApp({ AI_PLAN_RECOGNITION_ENABLED: false }, true, recognize)
    const response = await request(server.getHttpServer())
      .post('/api/v1/recognition/floorplan')
      .send({ imageDataUrl: dataUrl() })
      .expect(404)

    expect(response.body).toMatchObject({ code: 'AI_DISABLED', data: null })
    expect(recognize).not.toHaveBeenCalled()
  })
})
