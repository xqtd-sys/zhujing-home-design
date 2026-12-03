/** 材质库：墙面 / 地面 / 家具表面材质。材质只存 id，渲染层按 id 解析。 */
export type MaterialCategory = 'wall' | 'floor' | 'furniture'
export type MaterialTexture = 'solid' | 'wood' | 'tile' | 'marble' | 'fabric' | 'leather' | 'metal'

export type MaterialDefinition = {
  id: string
  name: string
  category: MaterialCategory
  /** 基础色，#rrggbb。家具材质是表面处理，颜色由家具自身颜色决定。 */
  color: string
  texture: MaterialTexture
  roughness: number
  metalness: number
}

export const WALL_MATERIALS: MaterialDefinition[] = [
  { id: 'wall-white', name: '暖白乳胶漆', category: 'wall', color: '#f5f2ec', texture: 'solid', roughness: 0.92, metalness: 0 },
  { id: 'wall-cream', name: '奶油色乳胶漆', category: 'wall', color: '#e9d9c3', texture: 'solid', roughness: 0.92, metalness: 0 },
  { id: 'wall-sage', name: '鼠尾草绿', category: 'wall', color: '#c9d8c4', texture: 'solid', roughness: 0.9, metalness: 0 },
  { id: 'wall-sky', name: '雾蓝', category: 'wall', color: '#cfe2ea', texture: 'solid', roughness: 0.9, metalness: 0 },
  { id: 'wall-concrete', name: '水泥灰', category: 'wall', color: '#c2c4bf', texture: 'solid', roughness: 0.95, metalness: 0 },
  { id: 'wall-oak', name: '橡木饰面', category: 'wall', color: '#b98f5f', texture: 'wood', roughness: 0.78, metalness: 0 },
]

export const FLOOR_MATERIALS: MaterialDefinition[] = [
  { id: 'floor-light', name: '浅色木地板', category: 'floor', color: '#e8d8bf', texture: 'wood', roughness: 0.72, metalness: 0 },
  { id: 'floor-oak', name: '橡木地板', category: 'floor', color: '#c9a06e', texture: 'wood', roughness: 0.7, metalness: 0 },
  { id: 'floor-walnut', name: '胡桃木地板', category: 'floor', color: '#7d5a3c', texture: 'wood', roughness: 0.68, metalness: 0 },
  { id: 'floor-tile', name: '浅灰瓷砖', category: 'floor', color: '#d7dde0', texture: 'tile', roughness: 0.45, metalness: 0 },
  { id: 'floor-marble', name: '大理石', category: 'floor', color: '#eef1f2', texture: 'marble', roughness: 0.3, metalness: 0.05 },
  { id: 'floor-grey', name: '深灰地砖', category: 'floor', color: '#9aa3a8', texture: 'tile', roughness: 0.5, metalness: 0 },
]

export const FURNITURE_MATERIALS: MaterialDefinition[] = [
  { id: 'furniture-fabric', name: '布艺', category: 'furniture', color: '#ffffff', texture: 'fabric', roughness: 0.95, metalness: 0 },
  { id: 'furniture-leather', name: '皮革', category: 'furniture', color: '#ffffff', texture: 'leather', roughness: 0.55, metalness: 0 },
  { id: 'furniture-wood', name: '实木', category: 'furniture', color: '#ffffff', texture: 'wood', roughness: 0.7, metalness: 0 },
  { id: 'furniture-metal', name: '金属', category: 'furniture', color: '#ffffff', texture: 'metal', roughness: 0.28, metalness: 0.72 },
]

export const MATERIALS_BY_CATEGORY: Record<MaterialCategory, MaterialDefinition[]> = {
  wall: WALL_MATERIALS,
  floor: FLOOR_MATERIALS,
  furniture: FURNITURE_MATERIALS,
}

export function materialsOf(category: MaterialCategory): MaterialDefinition[] {
  return MATERIALS_BY_CATEGORY[category]
}

export function findMaterial(id: string | undefined | null): MaterialDefinition | undefined {
  if (!id) return undefined
  return [...WALL_MATERIALS, ...FLOOR_MATERIALS, ...FURNITURE_MATERIALS].find((material) => material.id === id)
}

export function resolveWallMaterial(
  wall: { materialId?: string },
  settings: { defaultWallMaterialId: string },
): MaterialDefinition {
  const own = findMaterial(wall.materialId)
  if (own?.category === 'wall') return own
  const fallback = findMaterial(settings.defaultWallMaterialId)
  return fallback?.category === 'wall' ? fallback : WALL_MATERIALS[0]
}

export function resolveFloorMaterial(
  room: { floorMaterialId?: string },
  settings: { defaultFloorMaterialId: string },
): MaterialDefinition {
  const own = findMaterial(room.floorMaterialId)
  if (own?.category === 'floor') return own
  const fallback = findMaterial(settings.defaultFloorMaterialId)
  return fallback?.category === 'floor' ? fallback : FLOOR_MATERIALS[0]
}

export function resolveFurnitureMaterial(furniture: { materialId?: string }): MaterialDefinition | undefined {
  const material = findMaterial(furniture.materialId)
  return material?.category === 'furniture' ? material : undefined
}

/** 十六进制颜色线性混合；ratio 是 target 的占比（0~1）。 */
export function mixHex(base: string, target: string, ratio: number): string {
  const parse = (hex: string) => {
    const value = hex.replace('#', '')
    return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)]
  }
  const [br, bg, bb] = parse(base)
  const [tr, tg, tb] = parse(target)
  const channel = (from: number, to: number) => Math.round(from + (to - from) * Math.max(0, Math.min(1, ratio)))
  return `#${[channel(br, tr), channel(bg, tg), channel(bb, tb)]
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')}`
}
