import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const { EMPTY_PLAN_DOCUMENT, PlanDocumentSchema } = require('@home-design/plan-schema')

import {
  FLOOR_MATERIALS,
  FURNITURE_MATERIALS,
  WALL_MATERIALS,
  findMaterial,
  materialsOf,
  mixHex,
  resolveFloorMaterial,
  resolveFurnitureMaterial,
  resolveWallMaterial,
} from './materials.ts'

test('material catalog has unique ids and valid definitions', () => {
  const all = [...WALL_MATERIALS, ...FLOOR_MATERIALS, ...FURNITURE_MATERIALS]
  assert.ok(all.length >= 16)
  assert.equal(new Set(all.map((material) => material.id)).size, all.length)
  for (const material of all) {
    assert.match(material.color, /^#[0-9a-f]{6}$/)
    assert.ok(material.roughness >= 0 && material.roughness <= 1)
    assert.ok(material.metalness >= 0 && material.metalness <= 1)
    assert.equal(findMaterial(material.id)?.id, material.id)
  }
  assert.equal(materialsOf('wall'), WALL_MATERIALS)
  assert.equal(materialsOf('floor'), FLOOR_MATERIALS)
  assert.equal(materialsOf('furniture'), FURNITURE_MATERIALS)
})

test('wall and floor materials fall back to plan defaults', () => {
  const settings = { defaultWallMaterialId: 'wall-sage', defaultFloorMaterialId: 'floor-oak' }
  assert.equal(resolveWallMaterial({}, settings).id, 'wall-sage')
  assert.equal(resolveWallMaterial({ materialId: 'wall-cream' }, settings).id, 'wall-cream')
  assert.equal(resolveWallMaterial({ materialId: 'wall-missing' }, settings).id, 'wall-sage')
  assert.equal(resolveFloorMaterial({}, settings).id, 'floor-oak')
  assert.equal(resolveFloorMaterial({ floorMaterialId: 'floor-marble' }, settings).id, 'floor-marble')
  assert.equal(resolveFloorMaterial({ floorMaterialId: 'floor-missing' }, settings).id, 'floor-oak')
})

test('furniture material resolves only when set', () => {
  assert.equal(resolveFurnitureMaterial({}), undefined)
  assert.equal(resolveFurnitureMaterial({ materialId: 'furniture-metal' })?.metalness, 0.72)
  assert.equal(resolveFurnitureMaterial({ materialId: 'wall-white' }), undefined)
})

test('mixHex blends channels linearly', () => {
  assert.equal(mixHex('#000000', '#ffffff', 0.5), '#808080')
  assert.equal(mixHex('#c9a06e', '#000000', 0), '#c9a06e')
  assert.equal(mixHex('#c9a06e', '#000000', 1), '#000000')
})

test('plan-schema accepts a furniture materialId', () => {
  const document = structuredClone(EMPTY_PLAN_DOCUMENT)
  document.furniture.push({
    id: 'a1111111-1111-4111-8111-111111111111',
    assetId: 'a1111111-1111-4111-8111-111111111111',
    position: { x: 100, y: 100 },
    rotation: 0,
    width: 120,
    depth: 60,
    height: 45,
    materialId: 'furniture-wood',
    locked: false,
    zIndex: 0,
  })
  assert.equal(PlanDocumentSchema.safeParse(document).success, true)
  document.furniture[0].materialId = ''
  assert.equal(PlanDocumentSchema.safeParse(document).success, false)
})
