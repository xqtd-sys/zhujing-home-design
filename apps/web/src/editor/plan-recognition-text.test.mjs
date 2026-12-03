import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ROOM_NAME_VOCABULARY,
  findTextLineBoxes,
  recognizeRoomNames,
} from './plan-recognition-text.ts'

function makeMask(width, height) {
  return { width, height, data: new Uint8Array(width * height) }
}

function fill(mask, x0, y0, x1, y1) {
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) mask.data[y * mask.width + x] = 1
  }
}

function drawGlyph(mask, x, y, width = 10, height = 12) {
  fill(mask, x, y, x + width - 1, y + 1)
  fill(mask, x, y + height - 2, x + width - 1, y + height - 1)
  fill(mask, x, y, x, y + height - 1)
  fill(mask, x + width - 1, y, x + width - 1, y + height - 1)
  fill(mask, x + Math.floor(width / 2), y, x + Math.floor(width / 2), y + height - 1)
}

test('词表覆盖常见房间名', () => {
  for (const name of ['主卧', '次卧', '卧室', '客厅', '餐厅', '厨房', '卫生间', '阳台']) {
    assert.ok(ROOM_NAME_VOCABULARY.includes(name), `missing ${name}`)
  }
  assert.equal(new Set(ROOM_NAME_VOCABULARY).size, ROOM_NAME_VOCABULARY.length)
})

test('上下结构的汉字先合并再聚成一行', () => {
  const mask = makeMask(80, 40)
  drawGlyph(mask, 8, 8)
  drawGlyph(mask, 24, 8)
  // 「台」这类字拆成上下两个连通域：x 范围重叠、纵向间隙 2px
  fill(mask, 40, 8, 45, 13)
  fill(mask, 40, 16, 45, 21)
  const boxes = findTextLineBoxes(mask)
  assert.equal(boxes.length, 1)
  assert.equal(boxes[0].x0, 8)
  assert.ok(boxes[0].x1 >= 45)
  assert.ok(boxes[0].y1 <= 21)
})

test('房间名识别在没有 DOM 时安全返回空数组', () => {
  const mask = makeMask(20, 20)
  const rooms = [{ name: '房间 1', polygon: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }] }]
  assert.deepEqual(recognizeRoomNames(mask, rooms, 1, 0, 0, 100), [])
})
