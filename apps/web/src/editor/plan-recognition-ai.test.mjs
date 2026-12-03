import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const { EMPTY_PLAN_DOCUMENT, PlanDocumentSchema } = require('@home-design/plan-schema')

import { applyRecognizedFloorplan } from './plan-recognition.ts'
import { convertAiFloorplanCandidate } from './plan-recognition-ai.ts'

const assets = [
  {
    id: 'a1111111-1111-4111-8111-111111111111',
    name: '三人沙发',
    baseWidth: 200,
    baseDepth: 90,
    baseHeight: 85,
  },
  {
    id: 'a2222222-2222-4222-8222-222222222222',
    name: '双人床',
    baseWidth: 180,
    baseDepth: 200,
    baseHeight: 55,
  },
]

function candidate(overrides = {}) {
  return {
    image: { width: 1000, height: 800 },
    walls: [
      { id: 'w1', start: { x: 100, y: 100 }, end: { x: 900, y: 100 }, thicknessPx: 10 },
      { id: 'w2', start: { x: 900, y: 100 }, end: { x: 900, y: 700 }, thicknessPx: 10 },
      { id: 'w3', start: { x: 900, y: 700 }, end: { x: 100, y: 700 }, thicknessPx: 10 },
      { id: 'w4', start: { x: 100, y: 700 }, end: { x: 100, y: 100 }, thicknessPx: 10 },
    ],
    rooms: [
      {
        id: 'r1',
        name: '客厅',
        polygon: [
          { x: 150, y: 150 },
          { x: 850, y: 150 },
          { x: 850, y: 650 },
          { x: 150, y: 650 },
        ],
      },
    ],
    openings: [
      { id: 'o1', wallId: 'w1', type: 'door', offsetPx: 100, widthPx: 80 },
      { id: 'o2', wallId: 'w3', type: 'window', offsetPx: 100, widthPx: 100 },
    ],
    furniture: [{ id: 'f1', name: '沙发', center: { x: 400, y: 300 }, widthPx: 100, depthPx: 45, rotation: 0 }],
    warnings: ['模型提示：图片中有文字'],
    ...overrides,
  }
}

test('converts AI pixel candidate to cm floorplan with transform rotation 0', () => {
  const result = convertAiFloorplanCandidate(candidate(), {
    targetWidthCm: 1600,
    wallHeight: 280,
    detectRooms: true,
    detectDoors: true,
    detectFurniture: true,
    furnitureAssets: assets,
  })

  assert.equal(result.walls.length, 4)
  assert.equal(result.rooms.length, 1)
  assert.equal(result.openings.length, 2)
  assert.equal(result.furniture.length, 1)
  assert.equal(result.transform.scale, 2)
  assert.equal(result.transform.rotation, 0)
  assert.equal(result.transform.x, -100)
  assert.equal(result.transform.y, -100)
  assert.equal(result.transform.width, 2000)
  assert.equal(result.transform.height, 1600)
  assert.equal(result.stats.widthCm, 1800)
  assert.equal(result.stats.heightCm, 1400)
  assert.equal(result.walls[0].thickness, 20)
  assert.equal(result.walls[0].height, 280)
  assert.equal(result.furniture[0].assetId, 'a1111111-1111-4111-8111-111111111111')
  assert.equal(result.furniture[0].width, 200)
  assert.equal(result.furniture[0].depth, 90)
  assert.equal(result.furniture[0].height, 85)
  assert.ok(result.warnings.some((warning) => warning.includes('文字')))
})

test('changing target width rebuilds cm geometry without changing candidate', () => {
  const source = candidate()
  const first = convertAiFloorplanCandidate(source, {
    targetWidthCm: 1600,
    wallHeight: 280,
    detectRooms: true,
    detectDoors: true,
    detectFurniture: true,
    furnitureAssets: assets,
  })
  const second = convertAiFloorplanCandidate(source, {
    targetWidthCm: 2400,
    wallHeight: 300,
    detectRooms: true,
    detectDoors: true,
    detectFurniture: true,
    furnitureAssets: assets,
  })

  assert.equal(first.transform.scale, 2)
  assert.equal(second.transform.scale, 3)
  assert.equal(first.stats.widthCm, 1800)
  assert.equal(second.stats.widthCm, 2600)
  assert.equal(second.walls[0].height, 300)
  assert.equal(source.walls[0].thicknessPx, 10)
})

test('filters category switches and invalid rooms', () => {
  const result = convertAiFloorplanCandidate(
    candidate({
      rooms: [
        {
          id: 'bad',
          name: '坏房间',
          polygon: [
            { x: 10, y: 10 },
            { x: 10, y: 10 },
            { x: 20, y: 20 },
          ],
        },
      ],
    }),
    {
      targetWidthCm: 1600,
      wallHeight: 280,
      detectRooms: false,
      detectDoors: false,
      detectFurniture: false,
      furnitureAssets: assets,
    },
  )

  assert.equal(result.rooms.length, 0)
  assert.equal(result.openings.length, 0)
  assert.equal(result.furniture.length, 0)
  assert.equal(result.walls.length, 4)
})

test('drops invalid room and returns a warning instead of failing the whole result', () => {
  const result = convertAiFloorplanCandidate(
    candidate({
      rooms: [
        {
          id: 'bad',
          name: '坏房间',
          polygon: [
            { x: 10, y: 10 },
            { x: 10, y: 10 },
            { x: 20, y: 20 },
          ],
        },
      ],
    }),
    {
      targetWidthCm: 1600,
      wallHeight: 280,
      detectRooms: true,
      detectDoors: true,
      detectFurniture: true,
      furnitureAssets: assets,
    },
  )

  assert.equal(result.rooms.length, 0)
  assert.ok(result.warnings.some((warning) => warning.includes('房间轮廓不合法')))
})

test('drops furniture when no asset can be matched and warns', () => {
  const result = convertAiFloorplanCandidate(candidate(), {
    targetWidthCm: 1600,
    wallHeight: 280,
    detectRooms: true,
    detectDoors: true,
    detectFurniture: true,
    furnitureAssets: [],
  })

  assert.equal(result.furniture.length, 0)
  assert.ok(result.warnings.some((warning) => warning.includes('没有可用家具素材')))
})

test('result can be applied to an empty plan and passes PlanDocumentSchema', () => {
  const result = convertAiFloorplanCandidate(candidate(), {
    targetWidthCm: 1600,
    wallHeight: 280,
    detectRooms: true,
    detectDoors: true,
    detectFurniture: true,
    furnitureAssets: assets,
  })
  const document = structuredClone(EMPTY_PLAN_DOCUMENT)
  Object.assign(document, applyRecognizedFloorplan(document, result, 'replace'))
  const parsed = PlanDocumentSchema.safeParse(document)
  assert.equal(parsed.success, true, parsed.success ? '' : JSON.stringify(parsed.error.issues))
})
