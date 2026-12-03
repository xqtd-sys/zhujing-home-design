import { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * 扩充家具素材目录到 25 件（覆盖客厅/卧室/餐厅/厨房/卫浴/玄关）。
 *
 * 与前端 apps/web/src/editor/furniture-assets.ts 的 FALLBACK_FURNITURE_ASSETS 保持一致：
 * 旧方案里已经引用的 4 个素材 id 保持不变，只补充名称、缩略图与 3D 造型字段。
 */
const CATEGORY_SQL = [
  {
    id: 'b1111111-1111-4111-8111-111111111111',
    name: '客厅',
    sortOrder: 10,
  },
  {
    id: 'b2222222-2222-4222-8222-222222222222',
    name: '卧室',
    sortOrder: 20,
  },
  {
    id: 'b3333333-3333-4333-8333-333333333333',
    name: '餐厅',
    sortOrder: 30,
  },
  {
    id: 'b4444444-4444-4444-8444-444444444444',
    name: '玄关/其他',
    sortOrder: 40,
  },
  {
    id: 'b5555555-5555-4555-8555-555555555555',
    name: '厨房',
    sortOrder: 50,
  },
  {
    id: 'b6666666-6666-4666-8666-666666666666',
    name: '卫浴',
    sortOrder: 60,
  },
]

type AssetSeed = {
  id: string
  categoryId: string
  name: string
  iconUrl: string
  modelUrl?: string
  primitiveType: string
  width: number
  depth: number
  height: number
  color: string
  sortOrder: number
}

const ASSET_SQL: AssetSeed[] = [
  // 客厅
  { id: 'a1111111-1111-4111-8111-111111111111', categoryId: 'b1111111-1111-4111-8111-111111111111', name: '三人沙发', iconUrl: '/furniture/sofa-3seat.png', primitiveType: 'sofa', width: 200, depth: 90, height: 85, color: '#94b5a5', sortOrder: 10 },
  { id: 'a5555555-5555-4555-8555-555555555555', categoryId: 'b1111111-1111-4111-8111-111111111111', name: '单人沙发', iconUrl: '/furniture/sofa-1seat.png', primitiveType: 'sofa', width: 90, depth: 85, height: 80, color: '#8fb0a2', sortOrder: 20 },
  { id: 'a6666666-6666-4666-8666-666666666666', categoryId: 'b1111111-1111-4111-8111-111111111111', name: '茶几', iconUrl: '/furniture/coffee-table.png', modelUrl: '/models/coffee-table.glb', primitiveType: 'table', width: 120, depth: 60, height: 45, color: '#b79b7c', sortOrder: 30 },
  { id: 'a7777777-7777-4777-8777-777777777777', categoryId: 'b1111111-1111-4111-8111-111111111111', name: '电视柜', iconUrl: '/furniture/tv-cabinet.png', primitiveType: 'cabinet', width: 180, depth: 40, height: 50, color: '#8c9aa3', sortOrder: 40 },
  { id: 'a8888888-8888-4888-8888-888888888888', categoryId: 'b1111111-1111-4111-8111-111111111111', name: '边几', iconUrl: '/furniture/side-table.png', primitiveType: 'table', width: 50, depth: 50, height: 55, color: '#c2a98e', sortOrder: 50 },
  { id: 'a9999999-9999-4999-8999-999999999999', categoryId: 'b1111111-1111-4111-8111-111111111111', name: '落地灯', iconUrl: '/furniture/floor-lamp.png', primitiveType: 'lamp', width: 40, depth: 40, height: 160, color: '#d8c9a8', sortOrder: 60 },
  { id: 'aa111111-1111-4111-8111-111111111111', categoryId: 'b1111111-1111-4111-8111-111111111111', name: '地毯', iconUrl: '/furniture/rug.png', primitiveType: 'rug', width: 200, depth: 140, height: 1, color: '#c9b8a4', sortOrder: 70 },
  // 卧室
  { id: 'a2222222-2222-4222-8222-222222222222', categoryId: 'b2222222-2222-4222-8222-222222222222', name: '双人床', iconUrl: '/furniture/bed-double.png', primitiveType: 'bed', width: 180, depth: 200, height: 55, color: '#b8aa91', sortOrder: 10 },
  { id: 'aa222222-2222-4222-8222-222222222222', categoryId: 'b2222222-2222-4222-8222-222222222222', name: '单人床', iconUrl: '/furniture/bed-single.png', primitiveType: 'bed', width: 120, depth: 200, height: 55, color: '#c4b49a', sortOrder: 20 },
  { id: 'aa333333-3333-4333-8333-333333333333', categoryId: 'b2222222-2222-4222-8222-222222222222', name: '床头柜', iconUrl: '/furniture/nightstand.png', primitiveType: 'cabinet', width: 45, depth: 40, height: 50, color: '#a58f74', sortOrder: 30 },
  { id: 'a4444444-4444-4444-8444-444444444444', categoryId: 'b2222222-2222-4222-8222-222222222222', name: '衣柜', iconUrl: '/furniture/wardrobe.png', primitiveType: 'cabinet', width: 200, depth: 60, height: 220, color: '#8d9b91', sortOrder: 40 },
  { id: 'aa444444-4444-4444-8444-444444444444', categoryId: 'b2222222-2222-4222-8222-222222222222', name: '梳妆台', iconUrl: '/furniture/dressing-table.png', primitiveType: 'desk', width: 100, depth: 40, height: 75, color: '#c0a487', sortOrder: 50 },
  // 餐厅
  { id: 'a3333333-3333-4333-8333-333333333333', categoryId: 'b3333333-3333-4333-8333-333333333333', name: '餐桌', iconUrl: '/furniture/dining-table.png', primitiveType: 'table', width: 140, depth: 80, height: 75, color: '#a88e72', sortOrder: 10 },
  { id: 'aa555555-5555-4555-8555-555555555555', categoryId: 'b3333333-3333-4333-8333-333333333333', name: '餐椅', iconUrl: '/furniture/dining-chair.png', primitiveType: 'chair', width: 45, depth: 45, height: 90, color: '#b09a7f', sortOrder: 20 },
  { id: 'aa666666-6666-4666-8666-666666666666', categoryId: 'b3333333-3333-4333-8333-333333333333', name: '餐边柜', iconUrl: '/furniture/sideboard.png', primitiveType: 'cabinet', width: 120, depth: 40, height: 85, color: '#9aa8ae', sortOrder: 30 },
  // 厨房
  { id: 'aa777777-7777-4777-8777-777777777777', categoryId: 'b5555555-5555-4555-8555-555555555555', name: '橱柜', iconUrl: '/furniture/kitchen-cabinet.png', primitiveType: 'cabinet', width: 200, depth: 60, height: 85, color: '#9fb3ae', sortOrder: 10 },
  { id: 'aa888888-8888-4888-8888-888888888888', categoryId: 'b5555555-5555-4555-8555-555555555555', name: '冰箱', iconUrl: '/furniture/fridge.png', primitiveType: 'fridge', width: 70, depth: 70, height: 180, color: '#c5ccd1', sortOrder: 20 },
  { id: 'aa999999-9999-4999-8999-999999999999', categoryId: 'b5555555-5555-4555-8555-555555555555', name: '洗衣机', iconUrl: '/furniture/washer.png', primitiveType: 'washer', width: 60, depth: 60, height: 85, color: '#d3d8dc', sortOrder: 30 },
  // 卫浴
  { id: 'bb111111-1111-4111-8111-111111111111', categoryId: 'b6666666-6666-4666-8666-666666666666', name: '马桶', iconUrl: '/furniture/toilet.png', primitiveType: 'toilet', width: 40, depth: 70, height: 75, color: '#e2e6e8', sortOrder: 10 },
  { id: 'bb222222-2222-4222-8222-222222222222', categoryId: 'b6666666-6666-4666-8666-666666666666', name: '洗手台', iconUrl: '/furniture/sink.png', primitiveType: 'sink', width: 80, depth: 50, height: 85, color: '#dfe4e6', sortOrder: 20 },
  { id: 'bb333333-3333-4333-8333-333333333333', categoryId: 'b6666666-6666-4666-8666-666666666666', name: '淋浴房', iconUrl: '/furniture/shower.png', primitiveType: 'shower', width: 90, depth: 90, height: 200, color: '#cfe3e6', sortOrder: 30 },
  { id: 'bb444444-4444-4444-8444-444444444444', categoryId: 'b6666666-6666-4666-8666-666666666666', name: '浴缸', iconUrl: '/furniture/bathtub.png', primitiveType: 'bathtub', width: 170, depth: 80, height: 60, color: '#e6eaec', sortOrder: 40 },
  // 玄关/其他
  { id: 'bb555555-5555-4555-8555-555555555555', categoryId: 'b4444444-4444-4444-8444-444444444444', name: '鞋柜', iconUrl: '/furniture/shoe-cabinet.png', primitiveType: 'cabinet', width: 100, depth: 35, height: 120, color: '#a89a86', sortOrder: 10 },
  { id: 'bb666666-6666-4666-8666-666666666666', categoryId: 'b4444444-4444-4444-8444-444444444444', name: '书桌', iconUrl: '/furniture/desk.png', primitiveType: 'desk', width: 120, depth: 60, height: 75, color: '#b59a7d', sortOrder: 20 },
  { id: 'bb777777-7777-4777-8777-777777777777', categoryId: 'b4444444-4444-4444-8444-444444444444', name: '书柜', iconUrl: '/furniture/bookshelf.png', primitiveType: 'shelf', width: 90, depth: 30, height: 200, color: '#93a09a', sortOrder: 30 },
]

const LEGACY_IDS = [
  'a1111111-1111-4111-8111-111111111111',
  'a2222222-2222-4222-8222-222222222222',
  'a3333333-3333-4333-8333-333333333333',
  'a4444444-4444-4444-8444-444444444444',
]

const NEW_IDS = ASSET_SQL.map((asset) => asset.id).filter((id) => !LEGACY_IDS.includes(id))

export class ExpandFurnitureCatalog1790222400000 implements MigrationInterface {
  name = 'ExpandFurnitureCatalog1790222400000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const category of CATEGORY_SQL) {
      await queryRunner.query(
        `INSERT INTO furniture_categories (id, name, sort_order, enabled) VALUES (?, ?, ?, 1)
         ON DUPLICATE KEY UPDATE name = VALUES(name), sort_order = VALUES(sort_order), enabled = 1`,
        [category.id, category.name, category.sortOrder],
      )
    }

    for (const asset of ASSET_SQL) {
      await queryRunner.query(
        `INSERT INTO furniture_assets
           (id, category_id, name, icon_url, model_url, primitive_type,
            base_width, base_depth, base_height, default_color, sort_order, enabled)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
         ON DUPLICATE KEY UPDATE
           category_id = VALUES(category_id),
           name = VALUES(name),
           icon_url = VALUES(icon_url),
           model_url = VALUES(model_url),
           primitive_type = VALUES(primitive_type),
           base_width = VALUES(base_width),
           base_depth = VALUES(base_depth),
           base_height = VALUES(base_height),
           default_color = VALUES(default_color),
           sort_order = VALUES(sort_order),
           enabled = 1`,
        [
          asset.id,
          asset.categoryId,
          asset.name,
          asset.iconUrl,
          asset.modelUrl ?? null,
          asset.primitiveType,
          asset.width,
          asset.depth,
          asset.height,
          asset.color,
          asset.sortOrder,
        ],
      )
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const id of NEW_IDS) {
      await queryRunner.query('DELETE FROM furniture_assets WHERE id = ?', [id])
    }
    // 旧 4 件的原始状态（CreateFurnitureCatalog 里的 seed 值）
    await queryRunner.query(
      `UPDATE furniture_assets SET category_id = ?, name = '沙发', icon_url = NULL, primitive_type = 'box',
         base_width = 200, base_depth = 90, base_height = 85, default_color = '#94b5a5', sort_order = 10
       WHERE id = ?`,
      ['b1111111-1111-4111-8111-111111111111', 'a1111111-1111-4111-8111-111111111111'],
    )
    await queryRunner.query(
      `UPDATE furniture_assets SET category_id = ?, name = '床', icon_url = NULL, primitive_type = 'box',
         base_width = 180, base_depth = 200, base_height = 55, default_color = '#b8aa91', sort_order = 10
       WHERE id = ?`,
      ['b2222222-2222-4222-8222-222222222222', 'a2222222-2222-4222-8222-222222222222'],
    )
    await queryRunner.query(
      `UPDATE furniture_assets SET category_id = ?, name = '餐桌', icon_url = NULL, primitive_type = 'box',
         base_width = 140, base_depth = 80, base_height = 75, default_color = '#a88e72', sort_order = 10
       WHERE id = ?`,
      ['b3333333-3333-4333-8333-333333333333', 'a3333333-3333-4333-8333-333333333333'],
    )
    await queryRunner.query(
      `UPDATE furniture_assets SET category_id = ?, name = '柜子', icon_url = NULL, primitive_type = 'box',
         base_width = 120, base_depth = 45, base_height = 200, default_color = '#8d9b91', sort_order = 10
       WHERE id = ?`,
      ['b4444444-4444-4444-8444-444444444444', 'a4444444-4444-4444-8444-444444444444'],
    )
    await queryRunner.query("UPDATE furniture_categories SET name = '收纳' WHERE id = 'b4444444-4444-4444-8444-444444444444'")
    for (const id of ['b5555555-5555-4555-8555-555555555555', 'b6666666-6666-4666-8666-666666666666']) {
      await queryRunner.query('DELETE FROM furniture_categories WHERE id = ?', [id])
    }
  }
}
