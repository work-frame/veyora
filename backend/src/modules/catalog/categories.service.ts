import { sql } from 'kysely';
import type { z } from 'zod';
import { translateViolations } from '../../db/constraints.ts';
import type { Database } from '../../db/pool.ts';
import type { CategoryRow } from '../../db/schema.ts';
import { AppError } from '../../lib/errors.ts';
import type { categoryResponse, createCategoryBody, updateCategoryBody } from './catalog.schemas.ts';
import { slugFrom } from './slugs.ts';

type Category = z.infer<typeof categoryResponse>;

const VIOLATIONS = {
  categories_slug_key: { field: 'slug', message: 'Another category already uses this web address.' },
  products_category_id_fkey: { message: 'Products still belong to this category. Move them first.' },
};

const toCategory = (row: CategoryRow, productCount: number, audience: 'customer' | 'admin' = 'admin'): Category => ({
  id: row.id,
  name: row.name,
  slug: row.slug,
  description: row.description,
  imageUrl: row.image_url,
  sortOrder: row.sort_order,
  isActive: row.is_active,
  productCount,
  ...(audience === 'admin' ? { version: row.version } : {}),
});

export function createCategoryService(db: Database) {
  const countProducts = async (id: string) =>
    (await db.selectFrom('products').select(sql<number>`count(*)`.as('n')).where('category_id', '=', id).executeTakeFirstOrThrow()).n;

  return {
    /** Customers get active categories, counting only products on sale. */
    async list(audience: 'customer' | 'admin'): Promise<Category[]> {
      const onSale = sql`AND p.status = 'active' AND EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id AND v.is_active)`;
      const rows = await db
        .selectFrom('categories as c')
        .selectAll()
        .select(sql<number>`(SELECT count(*) FROM products p WHERE p.category_id = c.id ${audience === 'customer' ? onSale : sql``})`.as('product_count'))
        .$if(audience === 'customer', (qb) => qb.where('c.is_active', '=', true))
        .orderBy('c.sort_order')
        .orderBy('c.name')
        .execute();
      return rows.map((row) => toCategory(row, row.product_count, audience));
    },

    async create(input: z.output<typeof createCategoryBody>): Promise<Category> {
      return translateViolations(VIOLATIONS, async () => {
        const row = await db
          .insertInto('categories')
          .values({
            name: input.name,
            slug: input.slug ?? slugFrom(input.name),
            description: input.description,
            image_url: input.imageUrl,
            sort_order: input.sortOrder ?? sql<number>`(SELECT coalesce(max(sort_order), 0) + 1 FROM categories)`,
            is_active: input.isActive,
          })
          .returningAll()
          .executeTakeFirstOrThrow();
        return toCategory(row, 0);
      });
    },

    async update(id: string, input: z.output<typeof updateCategoryBody>): Promise<Category> {
      return translateViolations(VIOLATIONS, async () => {
        const row = await db
          .updateTable('categories')
          .set((eb) => ({
            name: input.name ?? eb.ref('name'),
            slug: input.slug ?? eb.ref('slug'),
            description: input.description ?? eb.ref('description'),
            image_url: input.imageUrl === undefined ? eb.ref('image_url') : input.imageUrl,
            sort_order: input.sortOrder ?? eb.ref('sort_order'),
            is_active: input.isActive ?? eb.ref('is_active'),
          }))
          .where('id', '=', id)
          .$if(input.version !== undefined, (qb) => qb.where('version', '=', input.version as number))
          .returningAll()
          .executeTakeFirst();
        if (!row) {
          const exists = await db.selectFrom('categories').select('id').where('id', '=', id).executeTakeFirst();
          if (exists) throw new AppError('CONFLICT', 'Someone else has changed this category since you opened it. Close this window, reload the page and make your changes again.');
          throw new AppError('NOT_FOUND', 'Category not found.');
        }
        return toCategory(row, await countProducts(id));
      });
    },

    async remove(id: string): Promise<void> {
      // The foreign key decides, so a product added at the same moment is safe.
      const result = await translateViolations(VIOLATIONS, () => db.deleteFrom('categories').where('id', '=', id).executeTakeFirst());
      if (result.numDeletedRows === 0n) throw new AppError('NOT_FOUND', 'Category not found.');
    },
  };
}
