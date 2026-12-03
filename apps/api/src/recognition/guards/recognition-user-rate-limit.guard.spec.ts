import type { ExecutionContext } from '@nestjs/common'
import { RecognitionUserRateLimitGuard } from './recognition-user-rate-limit.guard'
import { RecognitionException } from '../recognition.errors'

function contextFor(userId?: string): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ user: userId ? { id: userId } : undefined }),
    }),
  } as unknown as ExecutionContext
}

describe('RecognitionUserRateLimitGuard', () => {
  it('allows five requests per user in a minute and rejects the sixth', () => {
    const guard = new RecognitionUserRateLimitGuard()
    for (let index = 0; index < 5; index += 1) {
      expect(guard.canActivate(contextFor('user-1'))).toBe(true)
    }

    try {
      guard.canActivate(contextFor('user-1'))
      throw new Error('expected guard to throw')
    } catch (error) {
      expect(error).toBeInstanceOf(RecognitionException)
      expect((error as RecognitionException).code).toBe('AI_RATE_LIMITED')
    }
  })

  it('tracks users independently', () => {
    const guard = new RecognitionUserRateLimitGuard()
    for (let index = 0; index < 5; index += 1) {
      expect(guard.canActivate(contextFor('user-1'))).toBe(true)
    }
    expect(guard.canActivate(contextFor('user-2'))).toBe(true)
  })

  it('allows requests again after the window expires', () => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const guard = new RecognitionUserRateLimitGuard()
    for (let index = 0; index < 5; index += 1) {
      guard.canActivate(contextFor('user-1'))
    }
    jest.setSystemTime(new Date('2026-01-01T00:01:01Z'))
    expect(guard.canActivate(contextFor('user-1'))).toBe(true)
    jest.useRealTimers()
  })
})
