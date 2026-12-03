import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { buildPlanSvg } from './plan-export.ts'

const require = createRequire(import.meta.url)
const { EMPTY_PLAN_DOCUMENT } = require('@home-design/plan-schema')

function makePlan() {
  const document = structuredClone(EMPTY_PLAN_DOCUMENT)
  document.settings.defaultWallMaterialId = 'wall-white'
  document.settings.defaultFloorMaterialId = 'floor-oak'
  document.walls = [
    {
      id: 'aaaaaaa1-1111-4111-8111-111111111111',
      start: { x: 100, y: 100 },
      end: { x: 700, y: 100 },
      thickness: 24,
      height: 280,
      materialId: 'wall-sage',
    },
    {
      id: 'aaaaaaa2-2222-4222-8222-222222222222',
      start: { x: 700, y: 100 },
      end: { x: 700, y: 620 },
      thickness: 24,
      height: 280,
      materialId: 'wall-white',
    },
    {
      id: 'aaaaaaa3-3333-4333-8333-333333333333',
      start: { x: 100, y: 620 },
      end: { x: 100, y: 100 },
      thickness: 24,
      height: 280,
      materialId: 'wall-white',
    },
  ]
  document.openings = [
    {
      id: 'bbbbbbb1-1111-4111-8111-111111111111',
      wallId: document.walls[0].id,
      type: 'window',
      offset: 150,
      width: 180,
      height: 150,
      sillHeight: 90,
    },
    {
      id: 'bbbbbbb2-2222-4222-8222-222222222222',
      wallId: document.walls[1].id,
      type: 'door',
      offset: 280,
      width: 90,
      height: 210,
      sillHeight: 0,
    },
  ]
  document.rooms = [
    {
      id: 'ccccccc1-1111-4111-8111-111111111111',
      name: '客厅 & 餐厅',
      floorMaterialId: 'floor-oak',
      polygon: [
        { x: 112, y: 112 },
        { x: 688, y: 112 },
        { x: 688, y: 608 },
        { x: 112, y: 608 },
      ],
    },
  ]
  document.furniture = [
    {
      id: 'ddddddd1-1111-4111-8111-111111111111',
      assetId: 'a5555555-5555-4555-8555-555555555555',
      position: { x: 400, y: 360 },
      rotation: 0,
      width: 200,
      depth: 90,
      height: 85,
      color: '#94b5a5',
      materialId: 'furniture-fabric',
      locked: false,
      zIndex: 1,
    },
  ]
  return document
}

test('buildPlanSvg outputs an A3 vector drawing with title block and symbols', () => {
  const document = makePlan()
  const result = buildPlanSvg(document, { title: '三室两厅 <样板>', revision: 7, date: '2026-11-19' })
  assert.match(result.svg, /^<\?xml version="1\.0" encoding="UTF-8"\?>/)
  assert.match(result.svg, /width="420mm" height="297mm" viewBox="0 0 420 297"/)
  assert.ok(result.scale >= 20 && result.scale <= 300)
  assert.equal(result.scaleLabel, `1:${result.scale}`)
  assert.match(result.svg, /三室两厅 &lt;样板&gt; · 平面布置图/)
  assert.match(result.svg, /版本/)
  assert.match(result.svg, /v7/)
  assert.match(result.svg, /2026-11-19/)
  assert.match(result.svg, /客厅 &amp; 餐厅/)
  assert.match(result.svg, /m²/)
  assert.match(result.svg, /#e8f4f8/)
  assert.match(result.svg, /stroke-dasharray/)
  assert.doesNotMatch(result.svg, /data:image/)
})

test('buildPlanSvg handles an empty document', () => {
  const result = buildPlanSvg(structuredClone(EMPTY_PLAN_DOCUMENT), { title: '空方案', date: '2026-11-19' })
  assert.match(result.svg, /空方案/)
  assert.match(result.svg, /平面布置图/)
  assert.equal(result.paperWidthMm, 420)
  assert.equal(result.paperHeightMm, 297)
})

test('buildPlanSvg renders wet rooms with hatch pattern', () => {
  const document = makePlan()
  document.rooms[0].name = '卫生间'
  const result = buildPlanSvg(document, { title: '湿区', date: '2026-11-19' })
  assert.match(result.svg, /url\(#wet-hatch\)/)
})
