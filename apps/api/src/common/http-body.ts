import type { NestExpressApplication } from '@nestjs/platform-express'
import { json, urlencoded } from 'express'
import type { NextFunction, Request, Response } from 'express'
import { MAX_REQUEST_BODY_BYTES } from '../recognition/recognition.constants'

export function bodyParserErrorHandler(error: unknown, request: Request, response: Response, next: NextFunction) {
  if (response.headersSent) {
    next(error)
    return
  }

  const status =
    typeof (error as { status?: unknown })?.status === 'number'
      ? (error as { status: number }).status
      : typeof (error as { statusCode?: unknown })?.statusCode === 'number'
        ? (error as { statusCode: number }).statusCode
        : undefined

  if (status === 413) {
    const isRecognitionRoute = request.path.startsWith('/api/v1/recognition/floorplan')
    response.status(413).json({
      code: 'AI_PAYLOAD_TOO_LARGE',
      message: isRecognitionRoute ? '请求体超过 3MB 限制' : '请求体超过 100KB 限制',
      data: null,
      requestId: response.locals.requestId,
    })
    return
  }

  if (status === 400) {
    response.status(400).json({
      code: 'AI_INVALID_REQUEST',
      message: '请求体格式错误',
      data: null,
      requestId: response.locals.requestId,
    })
    return
  }

  next(error)
}

export function configureBodyParsing(app: NestExpressApplication) {
  app.use('/api/v1/recognition/floorplan', json({ limit: MAX_REQUEST_BODY_BYTES }))
  app.use(json({ limit: '100kb' }))
  app.use(urlencoded({ extended: true, limit: '100kb' }))
  app.use(bodyParserErrorHandler)
}
