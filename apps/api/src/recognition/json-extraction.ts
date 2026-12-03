import { RecognitionException } from './recognition.errors'

export type JsonExtractionStage = 'direct' | 'fence' | 'balanced'

export type JsonExtraction = {
  value: unknown
  stage: JsonExtractionStage
}

function tryParse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function stripModelPreamble(content: string): string {
  return content
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<\|begin_of_box\|>/gi, '')
    .replace(/<\|end_of_box\|>/gi, '')
    .trim()
}

function extractFirstBalancedObject(text: string): string | null {
  const start = text.indexOf('{')
  if (start < 0) {
    return null
  }

  let depth = 0
  let inString = false
  let escaped = false

  for (let index = start; index < text.length; index += 1) {
    const char = text[index]

    if (inString) {
      if (escaped) {
        escaped = false
      } else if (char === '\\') {
        escaped = true
      } else if (char === '"') {
        inString = false
      }
      continue
    }

    if (char === '"') {
      inString = true
      continue
    }

    if (char === '{') {
      depth += 1
    } else if (char === '}') {
      depth -= 1
      if (depth === 0) {
        return text.slice(start, index + 1)
      }
    }
  }

  return null
}

export function extractJsonObject(content: string): JsonExtraction {
  const cleaned = stripModelPreamble(content)

  const direct = tryParse(cleaned)
  if (direct !== undefined) {
    return { value: direct, stage: 'direct' }
  }

  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(cleaned)
  if (fenced) {
    const value = tryParse(fenced[1].trim())
    if (value !== undefined) {
      return { value, stage: 'fence' }
    }
  }

  const balanced = extractFirstBalancedObject(cleaned)
  if (balanced) {
    const value = tryParse(balanced)
    if (value !== undefined) {
      return { value, stage: 'balanced' }
    }
  }

  throw new RecognitionException('AI_INVALID_RESPONSE', 'AI 返回内容不是有效 JSON', 502)
}
