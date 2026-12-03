import { parseFloorplanCandidate, type FloorplanCandidate } from './floorplan-candidate'
import { RecognitionException } from './recognition.errors'

const image = { width: 1000, height: 800 }

function baseCandidate(): Record<string, unknown> {
  return {
    walls: [{ id: 'w1', start: { x: 100, y: 100 }, end: { x: 500, y: 100 }, thicknessPx: 8 }],
    rooms: [
      {
        id: 'r1',
        name: '客厅',
        polygon: [
          { x: 100, y: 100 },
          { x: 500, y: 100 },
          { x: 500, y: 300 },
          { x: 100, y: 300 },
        ],
      },
    ],
    openings: [{ id: 'o1', wallId: 'w1', type: 'door', offsetPx: 50, widthPx: 80 }],
    furniture: [{ id: 'f1', name: '沙发', center: { x: 300, y: 200 }, widthPx: 120, depthPx: 60, rotation: 0 }],
    warnings: [],
  }
}

function expectCode(fn: () => unknown, code: string) {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(RecognitionException)
    expect((error as RecognitionException).code).toBe(code)
    return
  }
  throw new Error('expected function to throw')
}

describe('parseFloorplanCandidate', () => {
  it('parses a valid candidate and adds image dimensions', () => {
    const result: FloorplanCandidate = parseFloorplanCandidate(baseCandidate(), image)
    expect(result.image).toEqual(image)
    expect(result.walls).toHaveLength(1)
    expect(result.rooms[0].name).toBe('客厅')
    expect(result.furniture[0].rotation).toBe(0)
  })

  it('normalizes a reversed wall and adjusts its opening offset', () => {
    const candidate = baseCandidate()
    candidate.walls = [{ id: 'w1', start: { x: 500, y: 100 }, end: { x: 100, y: 100 }, thicknessPx: 8 }]
    const result = parseFloorplanCandidate(candidate, image)
    expect(result.walls[0].start).toEqual({ x: 100, y: 100 })
    expect(result.openings[0].offsetPx).toBe(270)
  })

  it('rejects a diagonal wall', () => {
    const candidate = baseCandidate()
    candidate.walls = [{ id: 'w1', start: { x: 100, y: 100 }, end: { x: 500, y: 300 }, thicknessPx: 8 }]
    expectCode(() => parseFloorplanCandidate(candidate, image), 'AI_INVALID_RESPONSE')
  })

  it('rejects coordinates outside the image', () => {
    const candidate = baseCandidate()
    candidate.furniture = [{ id: 'f1', name: '沙发', center: { x: 1200, y: 200 }, widthPx: 20, depthPx: 20 }]
    expectCode(() => parseFloorplanCandidate(candidate, image), 'AI_INVALID_RESPONSE')
  })

  it('rejects an opening that references a missing wall', () => {
    const candidate = baseCandidate()
    candidate.openings = [{ id: 'o1', wallId: 'missing', type: 'door', offsetPx: 0, widthPx: 20 }]
    expectCode(() => parseFloorplanCandidate(candidate, image), 'AI_INVALID_RESPONSE')
  })

  it('rejects duplicates ids across entities', () => {
    const candidate = baseCandidate()
    candidate.rooms = [
      {
        id: 'w1',
        name: '客厅',
        polygon: [
          { x: 100, y: 100 },
          { x: 500, y: 100 },
          { x: 500, y: 300 },
        ],
      },
    ]
    expectCode(() => parseFloorplanCandidate(candidate, image), 'AI_INVALID_RESPONSE')
  })

  it('rejects an opening that exceeds its wall length', () => {
    const candidate = baseCandidate()
    candidate.openings = [{ id: 'o1', wallId: 'w1', type: 'door', offsetPx: 350, widthPx: 100 }]
    expectCode(() => parseFloorplanCandidate(candidate, image), 'AI_INVALID_RESPONSE')
  })
})
