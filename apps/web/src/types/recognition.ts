/** 与后端 `apps/api/src/recognition` 的临时候选契约一一对应；不是持久化 PlanDocument。 */
export type RecognitionAvailabilityReason = 'disabled' | 'not_configured'

export type RecognitionAvailability = {
  available: boolean
  reason?: RecognitionAvailabilityReason
}

export type AiFloorplanPoint = { x: number; y: number }

export type AiFloorplanWall = {
  id: string
  start: AiFloorplanPoint
  end: AiFloorplanPoint
  thicknessPx: number
}

export type AiFloorplanRoom = {
  id: string
  name: string
  polygon: AiFloorplanPoint[]
}

export type AiFloorplanOpening = {
  id: string
  wallId: string
  type: 'door' | 'window'
  offsetPx: number
  widthPx: number
}

export type AiFloorplanFurniture = {
  id: string
  name: string
  center: AiFloorplanPoint
  widthPx: number
  depthPx: number
  rotation: number
}

export type AiFloorplanCandidate = {
  image: { width: number; height: number }
  walls: AiFloorplanWall[]
  rooms: AiFloorplanRoom[]
  openings: AiFloorplanOpening[]
  furniture: AiFloorplanFurniture[]
  warnings: string[]
}
