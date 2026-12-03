import { z } from 'zod'
import { RecognitionException } from './recognition.errors'

const PointSchema = z
  .object({
    x: z.number().int().min(0).max(10000),
    y: z.number().int().min(0).max(10000),
  })
  .strict()

const WallSchema = z
  .object({
    id: z.string().min(1).max(64),
    start: PointSchema,
    end: PointSchema,
    thicknessPx: z.number().int().min(1).max(100),
  })
  .strict()

const RoomSchema = z
  .object({
    id: z.string().min(1).max(64),
    name: z.string().min(1).max(64).default('房间'),
    polygon: z.array(PointSchema).min(3).max(100),
  })
  .strict()

const OpeningSchema = z
  .object({
    id: z.string().min(1).max(64),
    wallId: z.string().min(1).max(64),
    type: z.enum(['door', 'window']),
    offsetPx: z.number().int().min(0),
    widthPx: z.number().int().min(1).max(2000),
  })
  .strict()

const FurnitureSchema = z
  .object({
    id: z.string().min(1).max(64),
    name: z.string().min(1).max(64),
    center: PointSchema,
    widthPx: z.number().int().min(1).max(2000),
    depthPx: z.number().int().min(1).max(2000),
    rotation: z.number().min(0).max(359.999).default(0),
  })
  .strict()

const CandidateSchema = z
  .object({
    walls: z.array(WallSchema).max(500),
    rooms: z.array(RoomSchema).max(100),
    openings: z.array(OpeningSchema).max(500),
    furniture: z.array(FurnitureSchema).max(1000),
    warnings: z.array(z.string().max(200)).max(20).default([]),
  })
  .strict()

export type FloorplanCandidatePoint = z.infer<typeof PointSchema>
export type FloorplanCandidateWall = z.infer<typeof WallSchema>
export type FloorplanCandidateRoom = z.infer<typeof RoomSchema>
export type FloorplanCandidateOpening = z.infer<typeof OpeningSchema>
export type FloorplanCandidateFurniture = z.infer<typeof FurnitureSchema>

export type FloorplanCandidate = {
  image: { width: number; height: number }
  walls: FloorplanCandidateWall[]
  rooms: FloorplanCandidateRoom[]
  openings: FloorplanCandidateOpening[]
  furniture: FloorplanCandidateFurniture[]
  warnings: string[]
}

function invalidCandidate(message: string): RecognitionException {
  return new RecognitionException('AI_INVALID_RESPONSE', message, 502)
}

function assertPointInImage(point: FloorplanCandidatePoint, image: { width: number; height: number }) {
  if (point.x > image.width || point.y > image.height) {
    throw invalidCandidate('AI 返回的坐标超出图片范围')
  }
}

function polygonArea(points: FloorplanCandidatePoint[]): number {
  let area = 0
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index]
    const next = points[(index + 1) % points.length]
    area += current.x * next.y - next.x * current.y
  }
  return Math.abs(area) / 2
}

function isAxisAligned(wall: FloorplanCandidateWall): boolean {
  return wall.start.y === wall.end.y || wall.start.x === wall.end.x
}

export function parseFloorplanCandidate(value: unknown, image: { width: number; height: number }): FloorplanCandidate {
  const parsed = CandidateSchema.safeParse(value)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const path = issue?.path.length ? `（${issue.path.join('.')}）` : ''
    throw invalidCandidate(`AI 返回结构不符合户型候选格式${path}`)
  }

  const candidate = parsed.data

  for (const wall of candidate.walls) {
    assertPointInImage(wall.start, image)
    assertPointInImage(wall.end, image)
    if (!isAxisAligned(wall)) {
      throw invalidCandidate('AI 返回了非水平/垂直的墙段')
    }
    if (wall.start.x === wall.end.x && wall.start.y === wall.end.y) {
      throw invalidCandidate('AI 返回了长度为 0 的墙段')
    }
  }

  const wallById = new Map(candidate.walls.map((wall) => [wall.id, wall]))
  for (const opening of candidate.openings) {
    const wall = wallById.get(opening.wallId)
    if (!wall) {
      throw invalidCandidate('AI 返回的门窗引用了不存在的墙')
    }
    const length = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y)
    if (opening.offsetPx + opening.widthPx > length + 1) {
      throw invalidCandidate('AI 返回的门窗超出所在墙的长度')
    }
  }

  for (const room of candidate.rooms) {
    const unique = new Set(room.polygon.map((point) => `${point.x},${point.y}`))
    if (unique.size < 3 || polygonArea(room.polygon) === 0) {
      throw invalidCandidate('AI 返回的房间多边形无效')
    }
    for (const point of room.polygon) {
      assertPointInImage(point, image)
    }
  }

  for (const item of candidate.furniture) {
    assertPointInImage(item.center, image)
  }

  const ids = new Set<string>()
  for (const entity of [...candidate.walls, ...candidate.rooms, ...candidate.openings, ...candidate.furniture]) {
    if (ids.has(entity.id)) {
      throw invalidCandidate('AI 返回的 id 重复')
    }
    ids.add(entity.id)
  }

  const reversedWallIds = new Set<string>()
  const walls = candidate.walls.map((wall) => {
    if (wall.start.y === wall.end.y && wall.start.x > wall.end.x) {
      reversedWallIds.add(wall.id)
      return { ...wall, start: wall.end, end: wall.start }
    }
    if (wall.start.x === wall.end.x && wall.start.y > wall.end.y) {
      reversedWallIds.add(wall.id)
      return { ...wall, start: wall.end, end: wall.start }
    }
    return wall
  })

  const normalizedWallById = new Map(walls.map((wall) => [wall.id, wall]))
  const openings = candidate.openings.map((opening) => {
    const wall = normalizedWallById.get(opening.wallId)
    if (!wall || !reversedWallIds.has(opening.wallId)) {
      return opening
    }
    const length = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y)
    return {
      ...opening,
      offsetPx: Math.max(0, Math.round(length - (opening.offsetPx + opening.widthPx))),
    }
  })

  return {
    image: { width: image.width, height: image.height },
    walls,
    rooms: candidate.rooms,
    openings,
    furniture: candidate.furniture,
    warnings: candidate.warnings,
  }
}
