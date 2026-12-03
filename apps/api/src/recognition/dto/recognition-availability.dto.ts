import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import type { RecognitionAvailabilityReason } from '../recognition.types'

const AVAILABILITY_REASONS: RecognitionAvailabilityReason[] = ['disabled', 'not_configured']

export class RecognitionAvailabilityDto {
  @ApiProperty({ example: false, description: 'AI 户型图识别是否可用' })
  available!: boolean

  @ApiPropertyOptional({
    enum: AVAILABILITY_REASONS,
    description: '不可用原因：功能关闭或服务端未配置供应商',
  })
  reason?: RecognitionAvailabilityReason
}
