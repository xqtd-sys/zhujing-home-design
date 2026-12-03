import { defineStore } from 'pinia'
import { ref } from 'vue'
import * as assetsApi from '../api/assets'
import {
  FALLBACK_FURNITURE_ASSETS,
  FALLBACK_FURNITURE_CATEGORIES,
  type FurnitureAsset,
  type FurnitureCategory,
} from '../editor/furniture-assets'

export type FurnitureQuery = { categoryId?: string; keyword?: string }

export const useAssetsStore = defineStore('assets', () => {
  const categories = ref<FurnitureCategory[]>(structuredClone(FALLBACK_FURNITURE_CATEGORIES))
  const items = ref<FurnitureAsset[]>(structuredClone(FALLBACK_FURNITURE_ASSETS))
  const loading = ref(false)
  const loaded = ref(false)
  /** 请求进行中又来了新条件时，等当前请求结束再跑最后一次，避免搜索被吞。 */
  let pendingQuery: FurnitureQuery | undefined

  /** 全量索引：素材列表可能被分类/搜索过滤，但画布和 3D 仍要能按 id 找到素材。 */
  const index = new Map<string, FurnitureAsset>()
  function absorb(list: FurnitureAsset[]) {
    for (const asset of list) index.set(asset.id, asset)
  }
  absorb(FALLBACK_FURNITURE_ASSETS)

  function getById(assetId: string) {
    return index.get(assetId)
  }

  function filterFallback(query?: FurnitureQuery) {
    const keyword = query?.keyword?.trim().toLowerCase()
    return structuredClone(FALLBACK_FURNITURE_ASSETS).filter((asset) => {
      if (query?.categoryId && asset.categoryId !== query.categoryId) return false
      if (keyword && !asset.name.toLowerCase().includes(keyword)) return false
      return true
    })
  }

  /**
   * 加载素材。带 categoryId / keyword 时走后端过滤（GET /furniture-assets 已支持）；
   * 后端不可用时退回内置目录，并在本地按同样条件过滤，保证离线也能用。
   */
  async function load(query?: FurnitureQuery) {
    if (loading.value) {
      pendingQuery = query
      return
    }
    loading.value = true
    try {
      if (!loaded.value) {
        try {
          const nextCategories = await assetsApi.listFurnitureCategories()
          if (nextCategories.length) categories.value = nextCategories
        } catch {
          // 后端不可用：保留内置分类
        }
      }
      const nextAssets = await assetsApi.listFurnitureAssets(query)
      const mapped = nextAssets.map((asset) => ({
        id: asset.id,
        categoryId: asset.categoryId,
        name: asset.name,
        width: asset.baseWidth,
        depth: asset.baseDepth,
        height: asset.baseHeight,
        color: asset.defaultColor,
        iconUrl: asset.iconUrl ?? null,
        modelUrl: asset.modelUrl ?? null,
        primitiveType: asset.primitiveType ?? 'box',
      }))
      absorb(mapped)
      items.value = mapped
      loaded.value = true
    } catch {
      const fallback = filterFallback(query)
      absorb(fallback)
      items.value = fallback
    } finally {
      loading.value = false
      if (pendingQuery !== undefined) {
        const next = pendingQuery
        pendingQuery = undefined
        void load(next)
      }
    }
  }

  return { categories, items, loading, loaded, getById, load }
})
