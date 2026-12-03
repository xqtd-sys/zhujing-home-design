export type RecognitionAvailabilityReason = 'disabled' | 'not_configured'

export type RecognitionAvailability = {
  available: boolean
  reason?: RecognitionAvailabilityReason
}
