import { z } from 'zod';

export const pageQuery = {
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export const pageOf = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), total: z.int(), page: z.int(), pageSize: z.int(), totalPages: z.int() });

/** Like the existing frontend, a page past the end shows the last page. */
export async function paginate<T>(
  query: { page: number; pageSize: number },
  count: () => Promise<number>,
  load: (limit: number, offset: number) => Promise<T[]>,
): Promise<Page<T>> {
  const total = await count();
  const totalPages = Math.max(1, Math.ceil(total / query.pageSize));
  const page = Math.min(query.page, totalPages);
  const items = total === 0 ? [] : await load(query.pageSize, (page - 1) * query.pageSize);
  return { items, total, page, pageSize: query.pageSize, totalPages };
}

/** Matches the text literally: % and _ are not wildcards. */
export function containsPattern(search: string): string {
  return `%${search.replace(/[\\%_]/g, '\\$&')}%`;
}
