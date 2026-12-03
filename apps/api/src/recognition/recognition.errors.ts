import { HttpException, HttpStatus } from '@nestjs/common'

export type RecognitionErrorCode =
  | 'AI_DISABLED'
  | 'AI_NOT_CONFIGURED'
  | 'AI_INVALID_REQUEST'
  | 'AI_INVALID_IMAGE'
  | 'AI_IMAGE_TOO_LARGE'
  | 'AI_PAYLOAD_TOO_LARGE'
  | 'AI_RATE_LIMITED'
  | 'AI_BUSY'
  | 'AI_TIMEOUT'
  | 'AI_UPSTREAM_ERROR'
  | 'AI_INVALID_RESPONSE'

export class RecognitionException extends HttpException {
  readonly code: RecognitionErrorCode

  constructor(code: RecognitionErrorCode, message: string, status: number) {
    super({ code, message }, status)
    this.code = code
  }
}

export function disabledException(): RecognitionException {
  return new RecognitionException('AI_DISABLED', 'AI 户型图识别未启用', HttpStatus.NOT_FOUND)
}

export function notConfiguredException(): RecognitionException {
  return new RecognitionException('AI_NOT_CONFIGURED', 'AI 户型图识别未配置供应商密钥', HttpStatus.SERVICE_UNAVAILABLE)
}
