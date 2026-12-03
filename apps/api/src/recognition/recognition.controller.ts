import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiBody, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import type { Request } from 'express'
import type { AuthenticatedUser } from '../auth/auth.types'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import type { RequestWithRequestId } from '../common/request-id.middleware'
import { RecognitionFloorplanRequestDto } from './dto/recognition-floorplan-request.dto'
import { RecognitionAvailabilityDto } from './dto/recognition-availability.dto'
import type { FloorplanCandidate } from './floorplan-candidate'
import { RecognitionUserRateLimitGuard } from './guards/recognition-user-rate-limit.guard'
import { RecognitionService } from './recognition.service'
import { RecognitionException } from './recognition.errors'

type AuthenticatedRecognitionRequest = RequestWithRequestId & {
  user?: AuthenticatedUser
}

@ApiTags('Recognition')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('recognition')
export class RecognitionController {
  constructor(private readonly recognition: RecognitionService) {}

  @Get('floorplan/availability')
  @ApiOperation({ summary: '查询 AI 户型图识别是否可用' })
  @ApiOkResponse({ type: RecognitionAvailabilityDto })
  getFloorplanAvailability(): RecognitionAvailabilityDto {
    return this.recognition.getFloorplanAvailability()
  }

  @Post('floorplan')
  @HttpCode(HttpStatus.OK)
  @UseGuards(RecognitionUserRateLimitGuard)
  @ApiOperation({ summary: 'AI 识别户型图（返回采样图像素坐标候选）' })
  @ApiBody({ type: RecognitionFloorplanRequestDto })
  @ApiOkResponse({ description: '返回采样图像素坐标候选；不包含 cm 坐标或画布 transform' })
  recognizeFloorplan(
    @Body() dto: RecognitionFloorplanRequestDto,
    @Req() request: AuthenticatedRecognitionRequest,
  ): Promise<FloorplanCandidate> {
    const userId = request.user?.id
    if (!userId) {
      throw new RecognitionException('AI_INVALID_REQUEST', '未认证的识别请求', 401)
    }

    return this.recognition.recognizeFloorplan(userId, dto.imageDataUrl, request.requestId)
  }
}
