/**
 * 房间名 OCR：从二值墨迹图里找出"小字块"，再用本地字体渲染候选词做模板匹配。
 *
 * 为什么不引第三方 OCR：
 * - 中文 OCR 模型动辄 10MB+，而户型图房间名只有固定的十几个常用词；
 * - 图纸文字基本是水平、黑体/雅黑、无旋转，模板匹配在这个封闭词表上足够稳；
 * - 纯前端、离线可用，不增加打包体积（字体用系统字体）。
 *
 * 这里只负责"文字块检测 + 词表匹配"，坐标转换和房间归属由调用方处理。
 */

export type TextLineBox = { x0: number; y0: number; x1: number; y1: number }

export type RoomLabelResult = {
  /** 命中的词表名称，例如「主卧」。 */
  name: string
  /** 0~1 的模板匹配得分。 */
  score: number
  /** 文字块在像素坐标下的包围盒。 */
  box: TextLineBox
}

/** 户型图里常见的房间名。顺序只影响同分时的优先级。 */
export const ROOM_NAME_VOCABULARY = [
  '主卧',
  '次卧',
  '卧室',
  '儿童房',
  '老人房',
  '客房',
  '书房',
  '客厅',
  '餐厅',
  '厨房',
  '卫生间',
  '洗手间',
  '浴室',
  '阳台',
  '露台',
  '玄关',
  '门厅',
  '衣帽间',
  '储物间',
  '杂物间',
  '洗衣房',
  '设备平台',
  '健身房',
  '影音室',
  '茶室',
  '多功能房',
]

/** 一个连通域的包围盒和像素面积。 */
type InkComponent = TextLineBox & { area: number }

function collectComponents(mask: { width: number; height: number; data: Uint8Array }, bounds: TextLineBox): InkComponent[] {
  const { width, height, data } = mask
  const visited = new Uint8Array(width * height)
  const components: InkComponent[] = []
  const stack: number[] = []
  for (let y = Math.max(0, bounds.y0); y <= Math.min(height - 1, bounds.y1); y += 1) {
    const rowBase = y * width
    for (let x = Math.max(0, bounds.x0); x <= Math.min(width - 1, bounds.x1); x += 1) {
      const start = rowBase + x
      if (!data[start] || visited[start]) continue
      visited[start] = 1
      stack.length = 0
      stack.push(start)
      let area = 0
      let minX = x
      let maxX = x
      let minY = y
      let maxY = y
      while (stack.length > 0) {
        const index = stack.pop() as number
        const cy = Math.floor(index / width)
        const cx = index - cy * width
        area += 1
        if (cx < minX) minX = cx
        if (cx > maxX) maxX = cx
        if (cy < minY) minY = cy
        if (cy > maxY) maxY = cy
        if (cy > 0 && data[index - width] && !visited[index - width]) {
          visited[index - width] = 1
          stack.push(index - width)
        }
        if (cy + 1 < height && data[index + width] && !visited[index + width]) {
          visited[index + width] = 1
          stack.push(index + width)
        }
        if (cx > 0 && data[index - 1] && !visited[index - 1]) {
          visited[index - 1] = 1
          stack.push(index - 1)
        }
        if (cx + 1 < width && data[index + 1] && !visited[index + 1]) {
          visited[index + 1] = 1
          stack.push(index + 1)
        }
      }
      components.push({ x0: minX, y0: minY, x1: maxX, y1: maxY, area })
    }
  }
  return components
}

function boxWidth(box: TextLineBox): number {
  return box.x1 - box.x0 + 1
}function boxHeight(box: TextLineBox): number {
  return box.y1 - box.y0 + 1
}

function unionBox(a: TextLineBox, b: TextLineBox): TextLineBox {
  return {
    x0: Math.min(a.x0, b.x0),
    y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1),
    y1: Math.max(a.y1, b.y1),
  }
}

/**
 * 汉字的上下结构（例如「台」「吉」）常被拆成上下两个连通域，先按"横向重叠大 + 纵向间隙小"
 * 合并回一个字，否则两个字高的部件会被当成噪声丢掉。
 */
function mergeStackedComponents(components: InkComponent[]): InkComponent[] {
  const merged = components.map((component) => ({ ...component }))
  let changed = true
  while (changed) {
    changed = false
    for (let index = 0; index < merged.length && !changed; index += 1) {
      for (let other = index + 1; other < merged.length; other += 1) {
        const a = merged[index]
        const b = merged[other]
        const overlapX = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) + 1
        if (overlapX <= 0) continue
        if (overlapX < Math.min(boxWidth(a), boxWidth(b)) * 0.5) continue
        const gap = a.y0 > b.y1 ? a.y0 - b.y1 : b.y0 > a.y1 ? b.y0 - a.y1 : 0
        if (gap > Math.max(2, Math.round(Math.min(boxHeight(a), boxHeight(b)) * 0.45))) continue
        const union = unionBox(a, b)
        if (boxHeight(union) > 42 || boxWidth(union) > 42) continue
        merged[index] = { ...union, area: a.area + b.area }
        merged.splice(other, 1)
        changed = true
        break
      }
    }
  }
  return merged
}

/**
 * 找出可能的单行文字块。做法：
 * 1. 先筛出"小、密、接近方块"的连通域（汉字的一笔或一个偏旁）；
 * 2. 把同一水平带、间距不超过字高 0.85 倍的连通域并成一行；
 * 3. 只用宽高比和墨迹密度做几何过滤，不判断具体是什么字。
 *
 * 纯函数，不依赖 DOM，方便单测。
 */
export function findTextLineBoxes(
  mask: { width: number; height: number; data: Uint8Array },
  bounds: TextLineBox = { x0: 0, y0: 0, x1: mask.width - 1, y1: mask.height - 1 },
): TextLineBox[] {
  const components = mergeStackedComponents(collectComponents(mask, bounds))
  const glyphs = components.filter((component) => {
    const width = boxWidth(component)
    const height = boxHeight(component)
    if (height < 8 || height > 42) return false
    if (width < 3 || width > 42) return false
    if (component.area < 18 || component.area > 900) return false
    const ratio = component.area / (width * height)
    if (ratio < 0.1 || ratio > 0.95) return false
    return width / height <= 2.2
  })
  glyphs.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)
  const used = new Uint8Array(glyphs.length)
  const lines: TextLineBox[] = []
  for (let index = 0; index < glyphs.length; index += 1) {
    if (used[index]) continue
    used[index] = 1
    let box: TextLineBox = { ...glyphs[index] }
    let changed = true
    while (changed) {
      changed = false
      const lineHeight = boxHeight(box)
      const lineCenter = (box.y0 + box.y1) / 2
      for (let other = 0; other < glyphs.length; other += 1) {
        if (used[other]) continue
        const glyph = glyphs[other]
        const glyphHeight = boxHeight(glyph)
        const glyphCenter = (glyph.y0 + glyph.y1) / 2
        if (Math.abs(glyphCenter - lineCenter) > Math.max(2, lineHeight * 0.42)) continue
        if (glyphHeight > lineHeight * 1.8 || lineHeight > glyphHeight * 1.8) continue
        const gap = glyph.x0 > box.x1 ? glyph.x0 - box.x1 : box.x0 > glyph.x1 ? box.x0 - glyph.x1 : 0
        if (gap > Math.max(3, lineHeight * 0.85)) continue
        const candidate = unionBox(box, glyph)
        if (boxWidth(candidate) > lineHeight * 4.8) continue
        box = candidate
        used[other] = 1
        changed = true
      }
    }
    const width = boxWidth(box)
    const height = boxHeight(box)
    if (height < 8 || height > 42) continue
    if (width < height * 1.15 || width > height * 4.8) continue
    let ink = 0
    for (let y = box.y0; y <= box.y1; y += 1) {
      const rowBase = y * mask.width
      for (let x = box.x0; x <= box.x1; x += 1) if (mask.data[rowBase + x]) ink += 1
    }
    const density = ink / (width * height)
    if (density < 0.14 || density > 0.8) continue
    lines.push(box)
  }
  return lines
}

type GlyphTemplate = { data: Uint8Array; width: number; height: number }

const templateCache = new Map<string, GlyphTemplate | null>()

function cropTemplate(data: Uint8Array, width: number, height: number): GlyphTemplate | null {
  let minX = width
  let maxX = -1
  let minY = height
  let maxY = -1
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!data[y * width + x]) continue
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }
  if (maxX < minX || maxY < minY) return null
  const cropWidth = maxX - minX + 1
  const cropHeight = maxY - minY + 1
  const crop = new Uint8Array(cropWidth * cropHeight)
  for (let y = 0; y < cropHeight; y += 1) {
    for (let x = 0; x < cropWidth; x += 1) {
      crop[y * cropWidth + x] = data[(minY + y) * width + minX + x]
    }
  }
  return { data: crop, width: cropWidth, height: cropHeight }
}

function renderTextTemplate(text: string, fontSize: number, weight: number): GlyphTemplate | null {
  const key = `${text}:${fontSize}:${weight}`
  if (templateCache.has(key)) return templateCache.get(key) as GlyphTemplate | null
  const canRender = typeof document !== 'undefined' || typeof OffscreenCanvas !== 'undefined'
  if (!canRender) {
    templateCache.set(key, null)
    return null
  }
  const padding = Math.max(2, Math.ceil(fontSize * 0.35))
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(1, 1)
  const context = canvas.getContext('2d', { willReadFrequently: true }) as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null
  if (!context) {
    templateCache.set(key, null)
    return null
  }
  const fontFamily = '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", "SimHei", sans-serif'
  const font = `${weight} ${fontSize}px ${fontFamily}`
  context.font = font
  const metrics = context.measureText(text)
  const width = Math.max(4, Math.ceil(metrics.width) + padding * 2)
  const height = Math.max(4, Math.ceil(fontSize * 1.5) + padding * 2)
  canvas.width = width
  canvas.height = height
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, width, height)
  context.fillStyle = '#000000'
  context.textBaseline = 'top'
  context.font = font
  context.fillText(text, padding, padding)
  const pixels = context.getImageData(0, 0, width, height).data
  const data = new Uint8Array(width * height)
  for (let index = 0; index < data.length; index += 1) {
    const offset = index * 4
    const luminance = pixels[offset] * 0.299 + pixels[offset + 1] * 0.587 + pixels[offset + 2] * 0.114
    data[index] = luminance < 140 ? 1 : 0
  }
  const cropped = cropTemplate(data, width, height)
  templateCache.set(key, cropped)
  return cropped
}

function scaleTemplate(template: GlyphTemplate, width: number, height: number): Uint8Array {
  const scaled = new Uint8Array(width * height)
  for (let y = 0; y < height; y += 1) {
    const sourceY = Math.min(template.height - 1, Math.floor((y * template.height) / height))
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.min(template.width - 1, Math.floor((x * template.width) / width))
      scaled[y * width + x] = template.data[sourceY * template.width + sourceX]
    }
  }
  return scaled
}

function scoreTemplate(maskBox: Uint8Array, width: number, height: number, template: GlyphTemplate): number {
  const scaled = scaleTemplate(template, width, height)
  let intersection = 0
  let union = 0
  for (let index = 0; index < scaled.length; index += 1) {
    const a = maskBox[index]
    const b = scaled[index]
    if (a || b) {
      union += 1
      if (a && b) intersection += 1
    }
  }
  return union === 0 ? 0 : intersection / union
}

function maskCrop(mask: { width: number; height: number; data: Uint8Array }, box: TextLineBox): Uint8Array {
  const width = boxWidth(box)
  const height = boxHeight(box)
  const crop = new Uint8Array(width * height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) crop[y * width + x] = mask.data[(box.y0 + y) * mask.width + box.x0 + x]
  }
  return crop
}

/**
 * 返回一个文字块在词表里的全部得分（从高到低）。仅供调试/单测使用。
 */
export function rankRoomNameCandidates(
  mask: { width: number; height: number; data: Uint8Array },
  box: TextLineBox,
): Array<{ name: string; score: number }> {
  const width = boxWidth(box)
  const height = boxHeight(box)
  const crop = maskCrop(mask, box)
  const actualRatio = width / height
  const baseSize = Math.max(8, Math.round(height / 0.78))
  const approximateChars = Math.max(1, Math.round(actualRatio))
  const ranked: Array<{ name: string; score: number }> = []
  for (const name of ROOM_NAME_VOCABULARY) {
    if (name.length < approximateChars - 1 || name.length > approximateChars + 1) continue
    let bestForName = 0
    for (const weight of [700, 400]) {
      for (let size = baseSize - 2; size <= baseSize + 3; size += 1) {
        const template = renderTextTemplate(name, size, weight)
        if (!template) continue
        const templateRatio = template.width / template.height
        if (Math.abs(templateRatio - actualRatio) > Math.max(0.35, actualRatio * 0.25)) continue
        const score = scoreTemplate(crop, width, height, template)
        if (score > bestForName) bestForName = score
      }
    }
    ranked.push({ name, score: bestForName })
  }
  ranked.sort((a, b) => b.score - a.score)
  return ranked
}

/**
 * 在一个文字块上匹配词表。字体大小按文字块高度反推（雅黑粗体的墨迹高度约为字号的 0.75~0.85），
 * 再对 400/700 两个字重、±2px 字号做容错。返回得分最高的候选；低于阈值返回 null。
 */
export function matchRoomName(
  mask: { width: number; height: number; data: Uint8Array },
  box: TextLineBox,
  minScore = 0.5,
): RoomLabelResult | null {
  const ranked = rankRoomNameCandidates(mask, box)
  const best = ranked[0]
  const second = ranked[1]?.score ?? 0
  if (!best || best.score < minScore) return null
  if (best.score - second < 0.02) return null
  return { name: best.name, score: Math.round(best.score * 100) / 100, box }
}

export type LabeledRoom = { name: string; polygon: { x: number; y: number }[] }

function pointInPolygon(point: { x: number; y: number }, polygon: { x: number; y: number }[]): boolean {
  let inside = false
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const a = polygon[index]
    const b = polygon[previous]
    if (a.y > point.y !== b.y > point.y) {
      const crossX = ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
      if (point.x < crossX) inside = !inside
    }
  }
  return inside
}

/**
 * 从识别出的房间多边形和掩膜里识别房间名。
 *
 * @param scale cm/px（recognizeFloorplan 的 transform）
 * @param left/top 图纸内容左上角像素坐标
 */
export function recognizeRoomNames(
  mask: { width: number; height: number; data: Uint8Array },
  rooms: LabeledRoom[],
  scale: number,
  left: number,
  top: number,
  marginCm: number,
): Array<{ index: number; name: string; score: number }> {
  if ((typeof document === 'undefined' && typeof OffscreenCanvas === 'undefined') || rooms.length === 0) return []
  const boxes = findTextLineBoxes(mask, {
    x0: Math.max(0, Math.floor(left) - 2),
    y0: Math.max(0, Math.floor(top) - 2),
    x1: mask.width - 1,
    y1: mask.height - 1,
  }).filter((box) => {
    const centerX = ((box.x0 + box.x1) / 2 - left) * scale + marginCm
    const centerY = ((box.y0 + box.y1) / 2 - top) * scale + marginCm
    return rooms.some((room) => pointInPolygon({ x: centerX, y: centerY }, room.polygon))
  })
  const namesByRoom = new Map<number, RoomLabelResult[]>()
  for (const box of boxes) {
    const result = matchRoomName(mask, box)
    if (!result) continue
    const centerX = ((box.x0 + box.x1) / 2 - left) * scale + marginCm
    const centerY = ((box.y0 + box.y1) / 2 - top) * scale + marginCm
    let roomIndex = -1
    for (let index = 0; index < rooms.length; index += 1) {
      if (pointInPolygon({ x: centerX, y: centerY }, rooms[index].polygon)) {
        roomIndex = index
        break
      }
    }
    if (roomIndex < 0) continue
    const list = namesByRoom.get(roomIndex) ?? []
    list.push(result)
    namesByRoom.set(roomIndex, list)
  }
  const output: Array<{ index: number; name: string; score: number }> = []
  for (const [index, results] of namesByRoom) {
    results.sort((a, b) => a.box.x0 - b.box.x0)
    const distinct: RoomLabelResult[] = []
    for (const result of results) {
      if (!distinct.some((item) => item.name === result.name)) distinct.push(result)
    }
    const best = distinct.sort((a, b) => b.score - a.score)[0]
    const names = distinct
      .filter((item) => item.score >= best.score - 0.12)
      .slice(0, 2)
      .map((item) => item.name)
      .sort((a, b) => (a.length === b.length ? a.localeCompare(b) : a.length - b.length))
    output.push({ index, name: names.join(' / '), score: best.score })
  }
  return output
}
