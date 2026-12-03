import { ApiProperty } from '@nestjs/swagger'
import { IsString, Matches, MaxLength } from 'class-validator'

export class RecognitionFloorplanRequestDto {
  @ApiProperty({
    description: 'sampleImage() 生成的 PNG/JPEG/WebP data URL，解码后不超过 2MB',
    example: 'data:image/png;base64,iVBORw0KGgo=',
  })
  @IsString()
  @MaxLength(3_000_000)
  @Matches(/^data:image\/(?:png|jpeg|jpg|webp);base64,/i, {
    message: 'imageDataUrl 必须是 PNG/JPEG/WebP 的 base64 data URL',
  })
  imageDataUrl!: string
}
