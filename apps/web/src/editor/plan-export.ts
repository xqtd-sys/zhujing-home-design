import type { PlanDocument, Point2D } from '@home-design/plan-schema'
import { openingStyleKey } from './opening-presets.ts'

export type PlanExportOptions = {
  /** 图名，会显示在标题栏。 */
  title?: string
  /** 方案版本号，显示在标题栏。 */
  revision?: number
  /** YYYY-MM-DD；默认取导出当天，便于测试固定输出。 */
  date?: string
}

export type PlanSvgResult = {
  svg: string
  /** 纸张尺寸（A3 横向，单位 mm）。 */
  paperWidthMm: number
  paperHeightMm: number
  /** 比例分母：图纸上 1mm = scale 个实际 mm。 */
  scale: number
  scaleLabel: string
}

const PAPER_WIDTH_MM = 420
const PAPER_HEIGHT_MM = 297
const FRAME_MARGIN_MM = 10
const TITLE_WIDTH_MM = 148
const TITLE_HEIGHT_MM = 38
const DRAW_AREA = {
  left: FRAME_MARGIN_MM + 4,
  top: FRAME_MARGIN_MM + 4,
  right: PAPER_WIDTH_MM - FRAME_MARGIN_MM - 4,
  bottom: PAPER_HEIGHT_MM - FRAME_MARGIN_MM - TITLE_HEIGHT_MM - 6,
}
/** 常规施工图比例分母候选，从大到小挑第一个能放进图纸的。 */
const SCALE_CANDIDATES = [20, 25, 30, 40, 50, 60, 75, 100, 150, 200, 250, 300]

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function segmentLength(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y)
}

function wallDirection(wall: PlanDocument['walls'][number]): { ux: number; uy: number; length: number } {
  const length = segmentLength(wall.start, wall.end) || 1
  return {
    ux: (wall.end.x - wall.start.x) / length,
    uy: (wall.end.y - wall.start.y) / length,
    length,
  }
}

function pointAlong(wall: PlanDocument['walls'][number], distance: number): Point2D {
  const { ux, uy } = wallDirection(wall)
  return { x: wall.start.x + ux * distance, y: wall.start.y + uy * distance }
}

function polygonCentroid(polygon: Point2D[]): Point2D {
  if (polygon.length === 0) return { x: 0, y: 0 }
  let twiceArea = 0
  let cx = 0
  let cy = 0
  for (let index = 0; index < polygon.length; index += 1) {
    const current = polygon[index]
    const next = polygon[(index + 1) % polygon.length]
    const cross = current.x * next.y - next.x * current.y
    twiceArea += cross
    cx += (current.x + next.x) * cross
    cy += (current.y + next.y) * cross
  }
  if (Math.abs(twiceArea) < 1e-6) {
    const sum = polygon.reduce((acc, point) => ({ x: acc.x + point.x, y: acc.y + point.y }), { x: 0, y: 0 })
    return { x: sum.x / polygon.length, y: sum.y / polygon.length }
  }
  return { x: cx / (3 * twiceArea), y: cy / (3 * twiceArea) }
}

function polygonAreaCm2(polygon: Point2D[]): number {
  let twiceArea = 0
  for (let index = 0; index < polygon.length; index += 1) {
    const current = polygon[index]
    const next = polygon[(index + 1) % polygon.length]
    twiceArea += current.x * next.y - next.x * current.y
  }
  return Math.abs(twiceArea) / 2
}

function contentBounds(document: PlanDocument): { left: number; top: number; right: number; bottom: number } {
  const xs: number[] = []
  const ys: number[] = []
  for (const wall of document.walls) {
    xs.push(wall.start.x, wall.end.x)
    ys.push(wall.start.y, wall.end.y)
  }
  for (const room of document.rooms) {
    for (const point of room.polygon) {
      xs.push(point.x, point.y)
    }
  }
  for (const furniture of document.furniture) {
    const radius = Math.max(furniture.width, furniture.depth) / 2
    xs.push(furniture.position.x - radius, furniture.position.x + radius)
    ys.push(furniture.position.y - radius, furniture.position.y + radius)
  }
  if (xs.length === 0) return { left: 0, top: 0, right: 800, bottom: 600 }
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) }
}

/** 判断房间是否湿区：用于施工图的斜线填充。 */
function isWetRoom(name: string): boolean {
  return /卫|浴|厨|阳|设备/.test(name)
}

/** 把墙按门窗洞口切成实心段；返回 [from, to] 列表（沿墙 cm）。 */
function solidWallRanges(
  wall: PlanDocument['walls'][number],
  openings: PlanDocument['openings'],
): Array<[number, number]> {
  const length = wallDirection(wall).length
  const holeRanges = openings
    .filter((opening) => opening.wallId === wall.id)
    .map((opening) => [Math.max(0, opening.offset), Math.min(length, opening.offset + opening.width)] as [number, number])
    .sort((a, b) => a[0] - b[0])
  const ranges: Array<[number, number]> = []
  let cursor = 0
  for (const [from, to] of holeRanges) {
    if (from > cursor + 0.01) ranges.push([cursor, from])
    cursor = Math.max(cursor, to)
  }
  if (cursor < length - 0.01) ranges.push([cursor, length])
  return ranges
}

function wallSegmentSvg(
  wall: PlanDocument['walls'][number],
  ranges: Array<[number, number]>,
  lineWidth: number,
): string {
  const { ux, uy } = wallDirection(wall)
  const half = wall.thickness / 2
  const nx = -uy
  const ny = ux
  const parts: string[] = []
  for (const [from, to] of ranges) {
    const start = pointAlong(wall, from)
    const end = pointAlong(wall, to)
    parts.push(
      `<line x1="${round(start.x)}" y1="${round(start.y)}" x2="${round(end.x)}" y2="${round(end.y)}" stroke="#46544e" stroke-width="${round(wall.thickness)}" stroke-linecap="butt"/>`,
    )
    for (const sign of [-1, 1]) {
      parts.push(
        `<line x1="${round(start.x + nx * half * sign)}" y1="${round(start.y + ny * half * sign)}" x2="${round(end.x + nx * half * sign)}" y2="${round(end.y + ny * half * sign)}" stroke="#24312d" stroke-width="${round(lineWidth * 0.8)}" stroke-linecap="butt"/>`,
      )
    }
  }
  return parts.join('')
}

function doorSymbolSvg(
  opening: PlanDocument['openings'][number],
  wall: PlanDocument['walls'][number],
  lineWidth: number,
): string {
  const { ux, uy } = wallDirection(wall)
  const angle = (Math.atan2(uy, ux) * 180) / Math.PI
  const start = pointAlong(wall, opening.offset)
  const width = opening.width
  const thickness = wall.thickness
  const leaf = Math.max(width * 0.55, Math.min(width, Math.max(0, wallDirection(wall).length - opening.offset)))
  const local: string[] = []
  const style = openingStyleKey(opening)
  if (style === 'door-double') {
    local.push(
      `<line x1="0" y1="0" x2="0" y2="${round(width / 2)}" stroke="#a9622f" stroke-width="${round(lineWidth * 1.6)}"/>`,
      `<line x1="${round(width)}" y1="0" x2="${round(width)}" y2="${round(width / 2)}" stroke="#a9622f" stroke-width="${round(lineWidth * 1.6)}"/>`,
      `<path d="M${round(width / 2)} 0 A${round(width / 2)} ${round(width / 2)} 0 0 1 0 ${round(width / 2)}" fill="none" stroke="#b98055" stroke-width="${round(lineWidth * 0.6)}" stroke-dasharray="${round(lineWidth * 2)} ${round(lineWidth * 2)}"/>`,
      `<path d="M${round(width / 2)} 0 A${round(width / 2)} ${round(width / 2)} 0 0 0 ${round(width)} ${round(width / 2)}" fill="none" stroke="#b98055" stroke-width="${round(lineWidth * 0.6)}" stroke-dasharray="${round(lineWidth * 2)} ${round(lineWidth * 2)}"/>`,
    )
  } else if (style === 'door-sliding') {
    local.push(
      `<line x1="0" y1="${round(-thickness / 4)}" x2="${round(width * 0.62)}" y2="${round(-thickness / 4)}" stroke="#a9622f" stroke-width="${round(lineWidth * 1.8)}"/>`,
      `<line x1="${round(width * 0.38)}" y1="${round(thickness / 4)}" x2="${round(width)}" y2="${round(thickness / 4)}" stroke="#a9622f" stroke-width="${round(lineWidth * 1.8)}"/>`,
    )
  } else if (style === 'door-folding') {
    local.push(
      `<polyline points="0,0 ${round(width * 0.25)},${round(-thickness * 0.55)} ${round(width * 0.5)},0 ${round(width * 0.75)},${round(-thickness * 0.55)} ${round(width)},0" fill="none" stroke="#a9622f" stroke-width="${round(lineWidth)}"/>`,
    )
  } else {
    local.push(
      `<line x1="0" y1="0" x2="${round(width)}" y2="0" stroke="#a9622f" stroke-width="${round(lineWidth * 0.7)}"/>`,
      `<line x1="0" y1="0" x2="0" y2="${round(leaf)}" stroke="#a9622f" stroke-width="${round(lineWidth * 1.6)}"/>`,
      `<path d="M${round(leaf)} 0 A${round(leaf)} ${round(leaf)} 0 0 1 0 ${round(leaf)}" fill="none" stroke="#b98055" stroke-width="${round(lineWidth * 0.6)}" stroke-dasharray="${round(lineWidth * 2)} ${round(lineWidth * 2)}"/>`,
    )
  }
  return `<g transform="translate(${round(start.x)} ${round(start.y)}) rotate(${round(angle)})">${local.join('')}</g>`
}

function windowSymbolSvg(
  opening: PlanDocument['openings'][number],
  wall: PlanDocument['walls'][number],
  lineWidth: number,
): string {
  const { ux, uy } = wallDirection(wall)
  const angle = (Math.atan2(uy, ux) * 180) / Math.PI
  const start = pointAlong(wall, opening.offset)
  const width = opening.width
  const thickness = Math.max(6, wall.thickness)
  const inner = thickness / 2 - Math.max(1, lineWidth * 0.6)
  return `<g transform="translate(${round(start.x)} ${round(start.y)}) rotate(${round(angle)})">` +
    `<rect x="0" y="${round(-thickness / 2)}" width="${round(width)}" height="${round(thickness)}" fill="#e8f4f8" stroke="#3f8ea6" stroke-width="${round(lineWidth * 0.8)}"/>` +
    `<line x1="0" y1="${round(-inner + lineWidth)}" x2="${round(width)}" y2="${round(-inner + lineWidth)}" stroke="#3f8ea6" stroke-width="${round(lineWidth * 0.7)}"/>` +
    `<line x1="0" y1="${round(inner - lineWidth)}" x2="${round(width)}" y2="${round(inner - lineWidth)}" stroke="#3f8ea6" stroke-width="${round(lineWidth * 0.7)}"/>` +
    `<line x1="${round(width / 2)}" y1="${round(-thickness / 2)}" x2="${round(width / 2)}" y2="${round(thickness / 2)}" stroke="#3f8ea6" stroke-width="${round(lineWidth * 0.5)}"/>` +
    '</g>'
}

function furnitureSvg(furniture: PlanDocument['furniture'][number], lineWidth: number): string {
  const width = furniture.width
  const depth = furniture.depth
  const color = furniture.color ?? '#e6ddd0'
  const details: string[] = []
  if (width >= 150 && depth >= 160) {
    details.push(
      `<line x1="${round(-width / 2 + width * 0.08)}" y1="${round(-depth / 2 + depth * 0.28)}" x2="${round(width / 2 - width * 0.08)}" y2="${round(-depth / 2 + depth * 0.28)}" stroke="#7f8f99" stroke-width="${round(lineWidth * 0.7)}"/>`,
    )
  } else if (width >= 140) {
    details.push(
      `<line x1="${round(-width / 2 + width * 0.06)}" y1="${round(-depth / 2 + depth * 0.3)}" x2="${round(width / 2 - width * 0.06)}" y2="${round(-depth / 2 + depth * 0.3)}" stroke="#7f8f99" stroke-width="${round(lineWidth * 0.7)}"/>`,
    )
  }
  const label = width > 90 && depth > 40
    ? `<text x="0" y="${round(depth / 2 + lineWidth * 5)}" text-anchor="middle" font-size="${round(lineWidth * 5.2)}" fill="#5e707a">${Math.round(width)}×${Math.round(depth)}</text>`
    : ''
  return `<g transform="translate(${round(furniture.position.x)} ${round(furniture.position.y)}) rotate(${round(furniture.rotation)})">` +
    `<rect x="${round(-width / 2)}" y="${round(-depth / 2)}" width="${round(width)}" height="${round(depth)}" rx="${round(lineWidth * 1.2)}" fill="${escapeXml(color)}" fill-opacity="0.75" stroke="#6d808b" stroke-width="${round(lineWidth)}"/>` +
    details.join('') +
    label +
    '</g>'
}

function dimensionSvg(
  wall: PlanDocument['walls'][number],
  bounds: { left: number; top: number; right: number; bottom: number },
  fontSize: number,
  lineWidth: number,
): string {
  const { ux, uy, length } = wallDirection(wall)
  const angle = (Math.atan2(uy, ux) * 180) / Math.PI
  const flip = angle > 90 || angle <= -90
  const drawAngle = flip ? angle + 180 : angle
  const dirX = flip ? -ux : ux
  const dirY = flip ? -uy : uy
  let nx = -dirY
  let ny = dirX
  const mid = pointAlong(wall, length / 2)
  const center = { x: (bounds.left + bounds.right) / 2, y: (bounds.top + bounds.bottom) / 2 }
  if ((mid.x - center.x) * nx + (mid.y - center.y) * ny < 0) {
    nx = -nx
    ny = -ny
  }
  const offset = wall.thickness / 2 + fontSize * 1.4
  const x = mid.x + nx * offset
  const y = mid.y + ny * offset
  const label = `${Math.round(length * 10)}`
  return `<g transform="translate(${round(x)} ${round(y)}) rotate(${round(drawAngle)})">` +
    `<text x="0" y="${round(fontSize * 0.35)}" text-anchor="middle" font-size="${round(fontSize)}" fill="#5e707a">${label}</text>` +
    `<line x1="${round(-length / 2)}" y1="0" x2="${round(length / 2)}" y2="0" stroke="#b8c4ca" stroke-width="${round(lineWidth * 0.4)}" stroke-dasharray="${round(lineWidth * 2)} ${round(lineWidth * 1.2)}"/>` +
    `<line x1="${round(-length / 2)}" y1="${round(-fontSize * 0.25)}" x2="${round(-length / 2)}" y2="${round(fontSize * 0.25)}" stroke="#b8c4ca" stroke-width="${round(lineWidth * 0.5)}"/>` +
    `<line x1="${round(length / 2)}" y1="${round(-fontSize * 0.25)}" x2="${round(length / 2)}" y2="${round(fontSize * 0.25)}" stroke="#b8c4ca" stroke-width="${round(lineWidth * 0.5)}"/>` +
    '</g>'
}

function overallDimensionsSvg(
  bounds: { left: number; top: number; right: number; bottom: number },
  fontSize: number,
  lineWidth: number,
): string {
  const width = bounds.right - bounds.left
  const height = bounds.bottom - bounds.top
  const offset = fontSize * 2.2 + 22
  const parts: string[] = []
  parts.push(
    `<g transform="translate(${round(bounds.left + width / 2)} ${round(bounds.bottom + offset)})">` +
      `<line x1="${round(-width / 2)}" y1="0" x2="${round(width / 2)}" y2="0" stroke="#8fa0a8" stroke-width="${round(lineWidth * 0.6)}"/>` +
      `<line x1="${round(-width / 2)}" y1="${round(-fontSize * 0.4)}" x2="${round(-width / 2)}" y2="${round(fontSize * 0.4)}" stroke="#8fa0a8" stroke-width="${round(lineWidth * 0.7)}"/>` +
      `<line x1="${round(width / 2)}" y1="${round(-fontSize * 0.4)}" x2="${round(width / 2)}" y2="${round(fontSize * 0.4)}" stroke="#8fa0a8" stroke-width="${round(lineWidth * 0.7)}"/>` +
      `<text x="0" y="${round(-fontSize * 0.5)}" text-anchor="middle" font-size="${round(fontSize)}" fill="#52666f">${Math.round(width * 10)}</text>` +
      '</g>',
  )
  parts.push(
    `<g transform="translate(${round(bounds.left - offset)} ${round(bounds.top + height / 2)}) rotate(-90)">` +
      `<line x1="${round(-height / 2)}" y1="0" x2="${round(height / 2)}" y2="0" stroke="#8fa0a8" stroke-width="${round(lineWidth * 0.6)}"/>` +
      `<line x1="${round(-height / 2)}" y1="${round(-fontSize * 0.4)}" x2="${round(-height / 2)}" y2="${round(fontSize * 0.4)}" stroke="#8fa0a8" stroke-width="${round(lineWidth * 0.7)}"/>` +
      `<line x1="${round(height / 2)}" y1="${round(-fontSize * 0.4)}" x2="${round(height / 2)}" y2="${round(fontSize * 0.4)}" stroke="#8fa0a8" stroke-width="${round(lineWidth * 0.7)}"/>` +
      `<text x="0" y="${round(-fontSize * 0.5)}" text-anchor="middle" font-size="${round(fontSize)}" fill="#52666f">${Math.round(height * 10)}</text>` +
      '</g>',
  )
  return parts.join('')
}

function titleBlockSvg(title: string, revision: number, date: string, scaleLabel: string): string {
  const x = PAPER_WIDTH_MM - FRAME_MARGIN_MM - TITLE_WIDTH_MM
  const y = PAPER_HEIGHT_MM - FRAME_MARGIN_MM - TITLE_HEIGHT_MM
  const rows = [0, 10, 20, 30]
  const lines: string[] = [
    `<rect x="${x}" y="${y}" width="${TITLE_WIDTH_MM}" height="${TITLE_HEIGHT_MM}" fill="#ffffff" stroke="#24312d" stroke-width="0.5"/>`,
  ]
  for (const row of rows.slice(1)) {
    lines.push(`<line x1="${x}" y1="${y + row}" x2="${x + TITLE_WIDTH_MM}" y2="${y + row}" stroke="#5c6b73" stroke-width="0.25"/>`)
  }
  lines.push(`<line x1="${x + 36}" y1="${y}" x2="${x + 36}" y2="${y + TITLE_HEIGHT_MM}" stroke="#5c6b73" stroke-width="0.25"/>`)
  lines.push(`<line x1="${x + 96}" y1="${y}" x2="${x + 96}" y2="${y + TITLE_HEIGHT_MM}" stroke="#5c6b73" stroke-width="0.25"/>`)
  const text = (tx: number, ty: number, value: string, size = 3.2, weight = '400') =>
    `<text x="${tx}" y="${ty}" font-size="${size}" font-weight="${weight}" fill="#24312d">${escapeXml(value)}</text>`
  lines.push(text(x + 3, y + 7, '项目', 2.8))
  lines.push(text(x + 39, y + 7, title, 4.2, '600'))
  lines.push(text(x + 3, y + 17, '图名', 2.8))
  lines.push(text(x + 39, y + 17, '平面布置图', 3.8, '600'))
  lines.push(text(x + 99, y + 17, '比例', 2.6))
  lines.push(text(x + 112, y + 17, scaleLabel, 3.4))
  lines.push(text(x + 3, y + 27, '版本', 2.8))
  lines.push(text(x + 39, y + 27, `v${revision}`, 3.2))
  lines.push(text(x + 99, y + 27, '单位', 2.6))
  lines.push(text(x + 112, y + 27, 'mm', 3.2))
  lines.push(text(x + 3, y + 35, '日期', 2.8))
  lines.push(text(x + 39, y + 35, date, 3.0))
  lines.push(text(x + 99, y + 35, '图层', 2.6))
  lines.push(text(x + 112, y + 35, '墙/门窗/家具', 2.7))
  return `<g>${lines.join('')}</g>`
}

function chooseScale(boundsWidth: number, boundsHeight: number, padCm: number): { scale: number; k: number } {
  const drawWidthMm = DRAW_AREA.right - DRAW_AREA.left
  const drawHeightMm = DRAW_AREA.bottom - DRAW_AREA.top
  for (const candidate of SCALE_CANDIDATES) {
    const k = 10 / candidate
    if ((boundsWidth + padCm * 2) * k <= drawWidthMm && (boundsHeight + padCm * 2) * k <= drawHeightMm) {
      return { scale: candidate, k }
    }
  }
  const k = Math.min(drawWidthMm / (boundsWidth + padCm * 2), drawHeightMm / (boundsHeight + padCm * 2))
  return { scale: Math.round(10 / k), k }
}

/** 构建 A3 横向施工图 SVG（纯矢量：墙、门窗、房间、家具、尺寸、标题栏）。 */
export function buildPlanSvg(document: PlanDocument, options: PlanExportOptions = {}): PlanSvgResult {
  const title = options.title?.trim() || '户型方案'
  const revision = options.revision ?? 1
  const date = options.date ?? new Date().toISOString().slice(0, 10)
  const bounds = contentBounds(document)
  const boundsWidth = Math.max(80, bounds.right - bounds.left)
  const boundsHeight = Math.max(80, bounds.bottom - bounds.top)
  const padCm = 70
  const { scale, k } = chooseScale(boundsWidth, boundsHeight, padCm)
  const drawWidthMm = DRAW_AREA.right - DRAW_AREA.left
  const drawHeightMm = DRAW_AREA.bottom - DRAW_AREA.top
  const tx = DRAW_AREA.left + (drawWidthMm - (boundsWidth + padCm * 2) * k) / 2 - (bounds.left - padCm) * k
  const ty = DRAW_AREA.top + (drawHeightMm - (boundsHeight + padCm * 2) * k) / 2 - (bounds.top - padCm) * k
  const fontSize = Math.max(8, scale * 0.24)
  const lineWidth = Math.max(0.5, scale * 0.03)

  const roomSvg: string[] = []
  for (const room of document.rooms) {
    if (room.polygon.length < 3) continue
    const points = room.polygon.map((point) => `${round(point.x)},${round(point.y)}`).join(' ')
    roomSvg.push(
      `<polygon points="${points}" fill="${isWetRoom(room.name) ? '#eef5f7' : '#faf7f1'}" stroke="#c6d2d6" stroke-width="${round(lineWidth * 0.5)}"/>`,
    )
    if (isWetRoom(room.name)) {
      roomSvg.push(
        `<polygon points="${points}" fill="url(#wet-hatch)" stroke="none" opacity="0.9"/>`,
      )
    }
    const center = polygonCentroid(room.polygon)
    const area = polygonAreaCm2(room.polygon) / 10000
    roomSvg.push(
      `<text x="${round(center.x)}" y="${round(center.y)}" text-anchor="middle" font-size="${round(fontSize)}" fill="#40565f" font-weight="600">${escapeXml(room.name)}</text>`,
      `<text x="${round(center.x)}" y="${round(center.y + fontSize * 1.25)}" text-anchor="middle" font-size="${round(fontSize * 0.8)}" fill="#6b7f88">${area.toFixed(2)} m²</text>`,
    )
  }

  const wallsSvg = document.walls
    .map((wall) => wallSegmentSvg(wall, solidWallRanges(wall, document.openings), lineWidth))
    .join('')
  const openingSvg = document.openings
    .map((opening) => {
      const wall = document.walls.find((item) => item.id === opening.wallId)
      if (!wall) return ''
      if (opening.type === 'window') return windowSymbolSvg(opening, wall, lineWidth)
      return doorSymbolSvg(opening, wall, lineWidth)
    })
    .join('')
  const furnitureSvgMarkup = document.furniture.map((item) => furnitureSvg(item, lineWidth)).join('')
  const isBoundaryWall = (wall: PlanDocument['walls'][number]): boolean => {
    const xs = [wall.start.x, wall.end.x]
    const ys = [wall.start.y, wall.end.y]
    const near = (value: number, target: number): boolean => Math.abs(value - target) < 1
    return (
      (xs.every((value) => near(value, bounds.left)) || xs.every((value) => near(value, bounds.right))) &&
        ys[0] !== ys[1]
    ) || (
      (ys.every((value) => near(value, bounds.top)) || ys.every((value) => near(value, bounds.bottom))) &&
        xs[0] !== xs[1]
    )
  }
  const dimensionsSvg = document.walls
    .filter((wall) => !isBoundaryWall(wall))
    .map((wall) => dimensionSvg(wall, bounds, fontSize * 0.85, lineWidth))
    .join('')
  const overallSvg = overallDimensionsSvg(bounds, fontSize * 0.95, lineWidth)

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${PAPER_WIDTH_MM}mm" height="${PAPER_HEIGHT_MM}mm" viewBox="0 0 ${PAPER_WIDTH_MM} ${PAPER_HEIGHT_MM}" font-family="Microsoft YaHei, Noto Sans SC, PingFang SC, sans-serif">
  <defs>
    <pattern id="wet-hatch" width="${round(lineWidth * 5)}" height="${round(lineWidth * 5)}" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <line x1="0" y1="0" x2="0" y2="${round(lineWidth * 5)}" stroke="#d3e2e7" stroke-width="${round(lineWidth * 0.8)}"/>
    </pattern>
  </defs>
  <rect x="0" y="0" width="${PAPER_WIDTH_MM}" height="${PAPER_HEIGHT_MM}" fill="#ffffff"/>
  <rect x="${FRAME_MARGIN_MM}" y="${FRAME_MARGIN_MM}" width="${PAPER_WIDTH_MM - FRAME_MARGIN_MM * 2}" height="${PAPER_HEIGHT_MM - FRAME_MARGIN_MM * 2}" fill="none" stroke="#24312d" stroke-width="0.8"/>
  <rect x="${FRAME_MARGIN_MM + 2}" y="${FRAME_MARGIN_MM + 2}" width="${PAPER_WIDTH_MM - FRAME_MARGIN_MM * 2 - 4}" height="${PAPER_HEIGHT_MM - FRAME_MARGIN_MM * 2 - 4}" fill="none" stroke="#9aa9b0" stroke-width="0.25"/>
  <text x="${FRAME_MARGIN_MM + 6}" y="${FRAME_MARGIN_MM + 9}" font-size="4.2" font-weight="600" fill="#24312d">${escapeXml(title)} · 平面布置图</text>
  <text x="${PAPER_WIDTH_MM - FRAME_MARGIN_MM - 6}" y="${FRAME_MARGIN_MM + 9}" text-anchor="end" font-size="3.2" fill="#5e707a">比例 ${scaleLabelText(scale)} · 单位 mm</text>
  <g transform="translate(${round(tx)} ${round(ty)}) scale(${round(k, 4)})">
    ${roomSvg.join('')}
    ${wallsSvg}
    ${openingSvg}
    ${furnitureSvgMarkup}
    ${dimensionsSvg}
    ${overallSvg}
  </g>
  ${titleBlockSvg(title, revision, date, scaleLabelText(scale))}
</svg>`
  return {
    svg,
    paperWidthMm: PAPER_WIDTH_MM,
    paperHeightMm: PAPER_HEIGHT_MM,
    scale,
    scaleLabel: scaleLabelText(scale),
  }
}

function scaleLabelText(scale: number): string {
  return `1:${scale}`
}

function safeFilename(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '_')
}

/** 下载 SVG 文件（浏览器端）。 */
export function downloadPlanSvg(planDocument: PlanDocument, filename = '设计方案', options: PlanExportOptions = {}): PlanSvgResult {
  const result = buildPlanSvg(planDocument, options)
  const blob = new Blob([result.svg], { type: 'image/svg+xml;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${safeFilename(filename)}.svg`
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return result
}

/**
 * 打开浏览器打印窗口，打印为 A3 横向矢量图纸；用户可在打印对话框选择“另存为 PDF”。
 * 这比前端自行生成 PDF 更可靠：中文文字由系统字体渲染，且线宽/文字保持矢量。
 */
export function printPlanAsPdf(planDocument: PlanDocument, filename = '设计方案', options: PlanExportOptions = {}): PlanSvgResult {
  const result = buildPlanSvg(planDocument, options)
  const win = window.open('', '_blank', 'width=1280,height=900')
  if (!win) throw new Error('浏览器阻止了导出窗口，请允许弹窗后重试')
  const safeTitle = escapeXml(safeFilename(filename))
  win.document.open()
  win.document.write(`<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>${safeTitle}</title>
  <style>
    @page { size: A3 landscape; margin: 0; }
    html, body { margin: 0; padding: 0; background: #fff; }
    svg { display: block; width: 100%; height: auto; }
    @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
  </style>
</head>
<body>
  ${result.svg}
  <script>setTimeout(function () { window.focus(); window.print(); }, 400);</script>
</body>
</html>`)
  win.document.close()
  return result
}
