import { BadRequestException } from '@nestjs/common';

/**
 * Per-size stock helpers shared by products, cart and orders.
 *
 * A product with an empty `size_stocks` list is a legacy product: `sizes` is
 * free text and `stock` is the only stock counter. A product with entries
 * tracks stock per size; the server derives `sizes` (joined with ", ") and
 * `stock` (the sum) from the entries and keeps them in sync.
 */
export type SizeStockEntry = { size: string; stock: number };

/** Separators accepted in the legacy free-text `sizes` field. */
export const SIZE_SEPARATORS = /[,|/]/;
export const MAX_SIZE_STOCK_ENTRIES = 50;
export const PER_SIZE_STOCK_UPDATE_MESSAGE =
  'This product tracks stock per size. Update size_stocks instead.';

/**
 * Documents written before `size_stocks` existed have no such field; Prisma
 * reads a missing composite list as [], but never trust that blindly.
 */
export function sizeStocksOf(product: {
  size_stocks?: SizeStockEntry[] | null;
}): SizeStockEntry[] {
  return Array.isArray(product.size_stocks)
    ? product.size_stocks.map((entry) => ({
        size: entry.size,
        stock: entry.stock,
      }))
    : [];
}

export function tracksSizeStock(product: {
  size_stocks?: SizeStockEntry[] | null;
}) {
  return sizeStocksOf(product).length > 0;
}

export function parseSizes(sizes: string | null | undefined) {
  return (sizes ?? '')
    .split(SIZE_SEPARATORS)
    .map((size) => size.trim())
    .filter(Boolean);
}

/** Sizes a buyer can pick: the per-size entries, else the free-text list. */
export function availableSizes(product: {
  sizes: string;
  size_stocks?: SizeStockEntry[] | null;
}) {
  const entries = sizeStocksOf(product);
  return entries.length
    ? entries.map((entry) => entry.size)
    : parseSizes(product.sizes);
}

export function findSizeStock(
  entries: SizeStockEntry[],
  size: string | null | undefined,
) {
  const wanted = size?.trim().toLowerCase();
  if (!wanted) return undefined;
  return entries.find((entry) => entry.size.toLowerCase() === wanted);
}

/**
 * Trims and validates seller input (the DTO validates too; this keeps the
 * service safe for other callers). Returns the canonical list.
 */
export function normalizeSizeStocks(input: SizeStockEntry[]) {
  if (input.length > MAX_SIZE_STOCK_ENTRIES) {
    throw new BadRequestException(
      `A product can have at most ${MAX_SIZE_STOCK_ENTRIES} sizes`,
    );
  }
  const seen = new Set<string>();
  return input.map((entry) => {
    const size = String(entry.size ?? '').trim();
    if (!size || size.length > 50 || SIZE_SEPARATORS.test(size)) {
      throw new BadRequestException(
        'Each size must be 1-50 characters and must not contain , | or /',
      );
    }
    if (!Number.isInteger(entry.stock) || entry.stock < 0) {
      throw new BadRequestException(
        'Each size stock must be a whole number of 0 or more',
      );
    }
    const key = size.toLowerCase();
    if (seen.has(key)) {
      throw new BadRequestException(`Size ${size} is listed more than once`);
    }
    seen.add(key);
    return { size, stock: entry.stock };
  });
}

export function deriveFromSizeStocks(entries: SizeStockEntry[]) {
  return {
    sizes: entries.map((entry) => entry.size).join(', '),
    stock: entries.reduce((sum, entry) => sum + entry.stock, 0),
  };
}

/**
 * Resolves a requested size to the product's canonical spelling.
 * Returns '' for products without sizes. With `requireChoice`, a product
 * offering several sizes needs an explicit choice; otherwise the first size
 * is used (the cart's historical behaviour).
 */
export function resolveProductSize(
  product: { sizes: string; size_stocks?: SizeStockEntry[] | null },
  requested?: string | null,
  options: { requireChoice?: boolean } = {},
) {
  const sizes = availableSizes(product);
  if (!sizes.length) return '';
  const wanted = requested?.trim();
  if (!wanted) {
    if (options.requireChoice && sizes.length > 1) {
      throw new BadRequestException('Please select a size');
    }
    return sizes[0];
  }
  const match = sizes.find(
    (size) => size.toLowerCase() === wanted.toLowerCase(),
  );
  if (!match) throw new BadRequestException('Selected size is not available');
  return match;
}

/**
 * For per-size products, rejects a line whose quantity exceeds the stock of
 * its size. Legacy products are not checked here (callers check `stock`).
 */
export function assertSizeStockAvailable(
  product: { size_stocks?: SizeStockEntry[] | null },
  size: string | null | undefined,
  quantity: number,
) {
  const entries = sizeStocksOf(product);
  if (!entries.length) return;
  const entry = findSizeStock(entries, size);
  if (!entry) throw new BadRequestException('Selected size is not available');
  if (quantity > entry.stock) {
    throw new BadRequestException(
      `Only ${Math.max(entry.stock, 0)} left in size ${entry.size}`,
    );
  }
}
