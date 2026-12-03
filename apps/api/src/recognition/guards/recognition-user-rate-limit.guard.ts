import type { CanActivate, ExecutionContext } from '@nestjs/common'
import { Injectable } from '@nestjs/common'
import { USER_RATE_LIMIT_MAX, USER_RATE_LIMIT_WINDOW_MS } from '../recognition.constants'
import { RecognitionException } from '../recognition.errors'

type AuthenticatedRequest = {
  user?: {
    id?: string
  }
}

@Injectable()
export class RecognitionUserRateLimitGuard implements CanActivate {
  private readonly hits = new Map<string, number[]>()

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>()
    const userId = request.user?.id
    if (!userId) {
      return true
    }

    const now = Date.now()
    const recent = (this.hits.get(userId) ?? []).filter((timestamp) => now - timestamp < USER_RATE_LIMIT_WINDOW_MS)
    if (recent.length >= USER_RATE_LIMIT_MAX) {
      throw new RecognitionException('AI_RATE_LIMITED', '每用户每分钟最多发起 5 次识别请求', 429)
    }

    recent.push(now)
    this.hits.set(userId, recent)

    if (this.hits.size > 1000) {
      for (const [key, values] of this.hits) {
        if (values.every((timestamp) => now - timestamp >= USER_RATE_LIMIT_WINDOW_MS)) {
          this.hits.delete(key)
        }
      }
    }

    return true
  }
}
