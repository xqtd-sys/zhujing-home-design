export const RECOGNITION_PROVIDER = Symbol('RECOGNITION_PROVIDER')

export type RecognitionProviderInput = {
  imageDataUrl: string
  prompt: string
}

export type RecognitionProviderUsage = {
  promptTokens?: number
  completionTokens?: number
  totalTokens?: number
}

export type RecognitionProviderResult = {
  content: string
  requestId?: string
  status: number
  durationMs: number
  usage?: RecognitionProviderUsage
}

export interface RecognitionProvider {
  readonly name: string
  isConfigured(): boolean
  recognizeFloorplan(input: RecognitionProviderInput): Promise<RecognitionProviderResult>
}
