import { validateEnvironment } from './env.validation'

const BASE_ENV = {
  DB_HOST: '127.0.0.1',
  DB_PORT: '3307',
  DB_USERNAME: 'home_design',
  DB_PASSWORD: 'home_design_password',
  DB_DATABASE: 'home_design',
  JWT_SECRET: 'a'.repeat(32),
}

describe('validateEnvironment', () => {
  it('defaults the AI recognition switch to false', () => {
    expect(validateEnvironment(BASE_ENV).AI_PLAN_RECOGNITION_ENABLED).toBe(false)
  })

  it('parses true and false without treating the string false as true', () => {
    expect(validateEnvironment({ ...BASE_ENV, AI_PLAN_RECOGNITION_ENABLED: 'true' }).AI_PLAN_RECOGNITION_ENABLED).toBe(
      true,
    )
    expect(validateEnvironment({ ...BASE_ENV, AI_PLAN_RECOGNITION_ENABLED: 'false' }).AI_PLAN_RECOGNITION_ENABLED).toBe(
      false,
    )
  })

  it('rejects values other than true or false', () => {
    expect(() => validateEnvironment({ ...BASE_ENV, AI_PLAN_RECOGNITION_ENABLED: 'yes' })).toThrow('环境变量配置无效')
  })

  it('defaults the optional provider settings', () => {
    const result = validateEnvironment(BASE_ENV)
    expect(result.AI_RECOGNITION_MODEL).toBe('glm-4.1v-thinking-flash')
    expect(result.AI_RECOGNITION_BASE_URL).toBe('https://open.bigmodel.cn/api/paas/v4')
    expect(result.AI_RECOGNITION_API_KEY).toBeUndefined()
  })

  it('rejects an invalid provider base URL', () => {
    expect(() => validateEnvironment({ ...BASE_ENV, AI_RECOGNITION_BASE_URL: 'not-a-url' })).toThrow('环境变量配置无效')
  })
})
