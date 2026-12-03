import { Controller, Post, Req } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { NestExpressApplication } from '@nestjs/platform-express'
import type { Request } from 'express'
import request from 'supertest'
import { configureBodyParsing } from './http-body'
import { requestIdMiddleware } from './request-id.middleware'

@Controller('recognition/floorplan')
class BodyProbeController {
  @Post()
  probe(@Req() expressRequest: Request) {
    const imageDataUrl = (expressRequest.body as { imageDataUrl?: unknown } | undefined)?.imageDataUrl
    return { imageDataUrlLength: typeof imageDataUrl === 'string' ? imageDataUrl.length : 0 }
  }
}

describe('body parsing limits', () => {
  let app: NestExpressApplication | undefined

  afterEach(async () => {
    await app?.close()
    app = undefined
  })

  async function createApp() {
    const moduleRef = await Test.createTestingModule({ controllers: [BodyProbeController] }).compile()
    app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false })
    app.setGlobalPrefix('api/v1')
    app.use(requestIdMiddleware)
    configureBodyParsing(app)
    await app.init()
    return app
  }

  it('accepts a 2MB image data URL on the recognition route', async () => {
    const server = await createApp()
    const response = await request(server.getHttpServer())
      .post('/api/v1/recognition/floorplan')
      .send({ imageDataUrl: 'x'.repeat(2 * 1024 * 1024) })
      .expect(201)

    expect(response.body).toEqual({ imageDataUrlLength: 2 * 1024 * 1024 })
  })

  it('returns the wrapped 413 error above the 3MB route limit', async () => {
    const server = await createApp()
    const response = await request(server.getHttpServer())
      .post('/api/v1/recognition/floorplan')
      .send({ imageDataUrl: 'x'.repeat(3 * 1024 * 1024 + 100) })
      .expect(413)

    expect(response.body).toMatchObject({
      code: 'AI_PAYLOAD_TOO_LARGE',
      message: '请求体超过 3MB 限制',
      data: null,
    })
    expect(typeof response.body.requestId).toBe('string')
  })

  it('returns the wrapped 400 error for malformed JSON', async () => {
    const server = await createApp()
    const response = await request(server.getHttpServer())
      .post('/api/v1/recognition/floorplan')
      .type('json')
      .send('{"imageDataUrl":')
      .expect(400)

    expect(response.body).toMatchObject({ code: 'AI_INVALID_REQUEST', data: null })
  })
})
