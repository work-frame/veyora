import type { ProductOption } from '../../db/schema.ts';
import { AppError } from '../../lib/errors.ts';

function invalid(index: number, field: string, message: string): AppError {
  return new AppError('VALIDATION_ERROR', message, { [`variants.${index}.${field}`]: message });
}

/** Checks one variant has exactly one listed value for every option. */
export function assertOptionsMatch(definition: ProductOption[], options: Record<string, string>, index: number): void {
  for (const option of definition) {
    const value = Object.hasOwn(options, option.name) ? options[option.name] : undefined;
    if (value === undefined) throw invalid(index, 'options', `Choose a value for ${option.name}.`);
    if (!option.values.includes(value)) throw invalid(index, 'options', `"${value}" is not one of the values for ${option.name}.`);
  }
  const extra = Object.keys(options).find((key) => !definition.some((o) => o.name === key));
  if (extra !== undefined) throw invalid(index, 'options', `"${extra}" is not an option of this product.`);
}

export function assertPrices(price: number, compareAt: number | null, index: number | null): void {
  if (compareAt === null || compareAt > price) return;
  const message = 'The compare-at price must be higher than the price.';
  if (index !== null) throw invalid(index, 'compareAtPriceKobo', message);
  throw new AppError('VALIDATION_ERROR', message, { compareAtPriceKobo: message });
}

const combinationKey = (options: Record<string, string>) =>
  JSON.stringify(Object.entries(options).sort(([a], [b]) => (a < b ? -1 : 1))).toLowerCase();

/** Friendly versions of the database's unique constraints, naming the row at fault. */
export function assertNoDuplicates(variants: { sku: string; options: Record<string, string> }[]): void {
  const skus = new Set<string>();
  const combinations = new Set<string>();
  variants.forEach((variant, index) => {
    const sku = variant.sku.toLowerCase();
    if (skus.has(sku)) throw invalid(index, 'sku', `SKU ${variant.sku} is used twice.`);
    skus.add(sku);
    const key = combinationKey(variant.options);
    if (combinations.has(key)) {
      const label = Object.values(variant.options).join(' / ');
      throw invalid(index, 'options', label ? `${label} is listed twice.` : 'A product without options can have only one variant.');
    }
    combinations.add(key);
  });
}
