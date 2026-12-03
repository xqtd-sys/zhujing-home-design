import { RecognitionException } from './recognition.errors'
import { extractJsonObject } from './json-extraction'

describe('extractJsonObject', () => {
  it('parses a direct JSON object', () => {
    expect(extractJsonObject('{"walls":[],"rooms":[],"openings":[],"furniture":[],"warnings":[]}')).toMatchObject({
      stage: 'direct',
      value: { walls: [], rooms: [], openings: [], furniture: [], warnings: [] },
    })
  })

  it('parses a fenced JSON block', () => {
    const result = extractJsonObject('这里是结果：\n```json\n{"walls":[]}\n```\n完成')
    expect(result.stage).toBe('fence')
    expect(result.value).toEqual({ walls: [] })
  })

  it('extracts the first balanced object from surrounding prose', () => {
    const result = extractJsonObject('前缀 {"walls":[{"id":"w1"}],"note":"包含 } 的字符串"} 后缀')
    expect(result.stage).toBe('balanced')
    expect(result.value).toEqual({ walls: [{ id: 'w1' }], note: '包含 } 的字符串' })
  })

  it('strips thinking tags before parsing', () => {
    const result = extractJsonObject('<think>内部推理</think>{"walls":[]}')
    expect(result.stage).toBe('direct')
    expect(result.value).toEqual({ walls: [] })
  })

  it('raises AI_INVALID_RESPONSE when no JSON object exists', () => {
    try {
      extractJsonObject('没有 JSON')
    } catch (error) {
      expect(error).toBeInstanceOf(RecognitionException)
      expect((error as RecognitionException).code).toBe('AI_INVALID_RESPONSE')
      return
    }
    throw new Error('expected function to throw')
  })
})
