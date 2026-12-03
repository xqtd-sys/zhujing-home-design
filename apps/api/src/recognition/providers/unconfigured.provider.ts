import { Injectable } from '@nestjs/common'
import { RecognitionException } from '../recognition.errors'
import type { RecognitionProvider, RecognitionProviderInput, RecognitionProviderResult } from '../recognition-provider'

@Injectable()
export class UnconfiguredRecognitionProvider implements RecognitionProvider {
  readonly name = 'unconfigured'

  isConfigured(): boolean {
    return false
  }

  async recognizeFloorplan(_input: RecognitionProviderInput): Promise<RecognitionProviderResult> {
    throw new RecognitionException('AI_NOT_CONFIGURED', 'AI 户型图识别未配置供应商密钥', 503)
  }
}
