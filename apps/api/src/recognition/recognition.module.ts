import { Module } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { UnconfiguredRecognitionProvider } from './providers/unconfigured.provider'
import { ZhipuRecognitionProvider } from './providers/zhipu.provider'
import { RecognitionController } from './recognition.controller'
import { RECOGNITION_PROVIDER } from './recognition-provider'
import { RecognitionService } from './recognition.service'

@Module({
  controllers: [RecognitionController],
  providers: [
    RecognitionService,
    ZhipuRecognitionProvider,
    UnconfiguredRecognitionProvider,
    {
      provide: RECOGNITION_PROVIDER,
      useFactory: (
        config: ConfigService,
        zhipu: ZhipuRecognitionProvider,
        unconfigured: UnconfiguredRecognitionProvider,
      ) => (config.get<string>('AI_RECOGNITION_API_KEY')?.trim() ? zhipu : unconfigured),
      inject: [ConfigService, ZhipuRecognitionProvider, UnconfiguredRecognitionProvider],
    },
  ],
})
export class RecognitionModule {}
