jest.mock('../../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));
jest.mock('stripe', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({
    accounts: { retrieve: jest.fn().mockResolvedValue({
      details_submitted: true, charges_enabled: true, payouts_enabled: true,
    }) },
  })),
}));

import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PaginationService } from '../../common/services/pagination.service';
import { ProductService } from './product.service';
import Stripe from 'stripe';

// Active platform "env"; sellers without a stripe_config_id belong to it.
const stripeClients = {
  findActiveConfig: jest.fn().mockResolvedValue({ id: 'env' }),
  resolveId: (id?: string | null) => id || 'env',
  clientFor: () => new (Stripe as unknown as new (key: string) => unknown)('sk_test_example'),
} as never;

describe('ProductService', () => {
  type ProductWhere = {
    is_published?: boolean;
    category_id?: string;
    OR?: unknown[];
  };

  const product = (id: string, createdAt: Date) => ({
    id,
    title: `Product ${id}`,
    description: 'Description',
    image_urls: [],
    price: 20,
    sizes: 'M',
    is_published: true,
    stock: 5,
    average_rating: 0,
    review_count: 0,
    brand_id: 'brand-id',
    category_id: 'category-id',
    seller_id: 'seller-id',
    brand: { id: 'brand-id', title: 'Brand', image_url: null },
    category: { id: 'category-id', title: 'Category', icon: null },
    seller: {
      id: 'seller-id',
      full_name: 'Seller',
      avatar_url: null,
      address: null,
    },
    createdAt,
    updatedAt: createdAt,
  });

  it('prevents an unapproved seller from creating products', async () => {
    const prisma = {
      businessProfile: {
        findUnique: jest.fn().mockResolvedValue({ status: 'PENDING' }),
      },
    };
    const service = new ProductService(
      prisma as never,
      new PaginationService(),
      stripeClients,
    );

    await expect(
      service.createProduct('seller-id', {
        title: 'Product',
        description: 'Product description',
        image_urls: ['https://example.com/product.jpg'],
        price: 20,
        sizes: 'M',
        stock: 5,
        brand_id: 'brand-id',
        category_id: 'category-id',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('publishes a new product immediately while retaining its proof document', async () => {
    const previousStripeKey = process.env.STRIPE_SECRET_KEY;
    process.env.STRIPE_SECRET_KEY = 'sk_test_example';
    const createdAt = new Date('2026-10-04T00:00:00Z');
    const proofUrl = 'https://example.com/product-proof.pdf';
    const createdProduct = {
      ...product('product-id', createdAt),
      verification_document_url: proofUrl,
    };
    const prisma = {
      businessProfile: {
        findUnique: jest.fn().mockResolvedValue({ status: 'APPROVED' }),
      },
      user: { findUnique: jest.fn().mockResolvedValue({ stripe_account_id: 'acct_test' }) },
      product: {
        create: jest.fn().mockResolvedValue(createdProduct),
      },
    };
    const service = new ProductService(
      prisma as never,
      new PaginationService(),
      stripeClients,
    );

    const result = await service.createProduct('seller-id', {
      title: 'Product',
      description: 'Product description',
      image_urls: ['https://example.com/product.jpg'],
      price: 20,
      sizes: 'M',
      stock: 5,
      brand_id: 'brand-id',
      category_id: 'category-id',
      verification_document_url: proofUrl,
    });
    if (previousStripeKey === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = previousStripeKey;

    expect(prisma.product.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          is_published: true,
          verification_document_url: proofUrl,
        }),
      }),
    );
    expect(result).toEqual(
      expect.objectContaining({
        is_published: true,
        verification_document_url: proofUrl,
      }),
    );
  });

  it('applies a case-insensitive search to the published catalog', async () => {
    const prisma = {
      product: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
    };
    const service = new ProductService(
      prisma as never,
      new PaginationService(),
      stripeClients,
    );

    await service.getAllProducts({
      page: 1,
      limit: 20,
      search: 'headphones',
    });

    const [findManyArgs] = prisma.product.findMany.mock.calls[0] as unknown as [
      { where: ProductWhere },
    ];
    const where = findManyArgs.where;
    expect(where.is_published).toBe(true);
    expect(where.OR).toEqual(
      expect.arrayContaining([
        { title: { contains: 'headphones', mode: 'insensitive' } },
        { description: { contains: 'headphones', mode: 'insensitive' } },
      ]),
    );
    expect(prisma.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
  });

  it('returns a proper 404 when a product detail does not exist', async () => {
    const prisma = {
      product: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const service = new ProductService(
      prisma as never,
      new PaginationService(),
      stripeClients,
    );

    await expect(service.getProductById('missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('hides unpublished products from public seller listings', async () => {
    const prisma = {
      product: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
    };
    const service = new ProductService(
      prisma as never,
      new PaginationService(),
      stripeClients,
    );

    await service.getProductsBySeller('seller-id', { page: 1, limit: 20 });

    expect(prisma.product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          seller_id: 'seller-id',
          is_published: true,
        }),
      }),
    );
  });

  it('allows a seller to list their own unpublished products', async () => {
    const prisma = {
      product: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
    };
    const service = new ProductService(
      prisma as never,
      new PaginationService(),
      stripeClients,
    );

    await service.getProductsBySeller(
      'seller-id',
      { page: 1, limit: 20 },
      true,
    );

    expect(prisma.product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { seller_id: 'seller-id' },
      }),
    );
  });

  it('preserves authorization errors when another seller updates a product', async () => {
    const prisma = {
      businessProfile: {
        findUnique: jest.fn().mockResolvedValue({ status: 'APPROVED' }),
      },
      product: {
        findUnique: jest.fn().mockResolvedValue({ seller_id: 'other-seller' }),
      },
    };
    const service = new ProductService(
      prisma as never,
      new PaginationService(),
      stripeClients,
    );

    await expect(
      service.updateProduct('product-id', {}, 'seller-id', 'SELLER'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('returns only published products for an existing category', async () => {
    const prisma = {
      productCategory: {
        findUnique: jest.fn().mockResolvedValue({ id: 'category-id' }),
      },
      product: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
    };
    const service = new ProductService(
      prisma as never,
      new PaginationService(),
      stripeClients,
    );

    await service.getProductsByCategory('category-id', {
      page: 1,
      limit: 10,
      category_id: 'another-category-id',
    });

    const [findManyArgs] = prisma.product.findMany.mock.calls[0] as unknown as [
      { where: ProductWhere },
    ];
    expect(findManyArgs.where).toEqual(
      expect.objectContaining({
        category_id: 'category-id',
        is_published: true,
      }),
    );
  });

  it('returns active promoted products with newly added products first', async () => {
    const older = product('older', new Date('2026-01-01T00:00:00Z'));
    const newer = product('newer', new Date('2026-02-01T00:00:00Z'));
    const prisma = {
      product: { findMany: jest.fn().mockResolvedValue([
        { ...older, is_exclusive: true }, { ...newer, is_exclusive: true },
      ]) },
      favorite: { groupBy: jest.fn().mockResolvedValue([]) },
      orderItem: { findMany: jest.fn().mockResolvedValue([]) },
      promotionSubscription: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'promotion-id',
            plan: 'PREMIUM',
            startsAt: new Date('2026-02-01T00:00:00Z'),
            endsAt: new Date('2026-06-01T00:00:00Z'),
            products: [{ product_id: older.id }, { product_id: newer.id }],
          },
        ]),
      },
    };
    const service = new ProductService(
      prisma as never,
      new PaginationService(),
      stripeClients,
    );

    const result = await service.getExclusiveProducts({ page: 1, limit: 10 });

    expect(result.data.map((item) => item.id)).toEqual(['newer', 'older']);
    expect(result.data[0]?.is_exclusive).toBe(true);
    expect(result.data[0]?.promotion?.plan).toBe('PREMIUM');
  });

  it('ranks featured products by total ordered quantity', async () => {
    const first = product('first', new Date('2026-01-01T00:00:00Z'));
    const second = product('second', new Date('2026-02-01T00:00:00Z'));
    const prisma = {
      product: { findMany: jest.fn().mockResolvedValue([first, second]) },
      favorite: { groupBy: jest.fn().mockResolvedValue([]) },
      promotionSubscription: { findMany: jest.fn().mockResolvedValue([]) },
      orderItem: {
        findMany: jest.fn().mockResolvedValue([
          {
            order_id: 'order-1',
            product_id: first.id,
            item_quantity: '2',
            item_unit_price: 20,
            product: first,
          },
          {
            order_id: 'order-2',
            product_id: first.id,
            item_quantity: '3',
            item_unit_price: 20,
            product: first,
          },
          {
            order_id: 'order-3',
            product_id: second.id,
            item_quantity: '4',
            item_unit_price: 20,
            product: second,
          },
        ]),
      },
    };
    const service = new ProductService(
      prisma as never,
      new PaginationService(),
      stripeClients,
    );

    const result = await service.getFeaturedProducts({ page: 1, limit: 10 });

    expect(result.data.map((item) => item.id)).toEqual(['first', 'second']);
    expect(result.data[0]).toEqual(
      expect.objectContaining({
        units_ordered: 5,
        order_count: 2,
        order_value: 100,
      }),
    );
  });

  it('removes cart items before deleting a product that is in carts', async () => {
    const tx = {
      cartItem: { deleteMany: jest.fn().mockResolvedValue({ count: 2 }) },
      product: { delete: jest.fn().mockResolvedValue({ id: 'product-id' }) },
    };
    const prisma = {
      product: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'product-id', seller_id: 'seller-id' }),
      },
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
        callback(tx),
      ),
    };
    const service = new ProductService(
      prisma as never,
      new PaginationService(),
      stripeClients,
    );

    await expect(
      service.deleteProduct('product-id', 'seller-id', 'SELLER'),
    ).resolves.toEqual({ message: 'Product deleted successfully' });
    expect(tx.cartItem.deleteMany).toHaveBeenCalledWith({
      where: { product_id: 'product-id' },
    });
    expect(tx.product.delete).toHaveBeenCalledWith({
      where: { id: 'product-id' },
    });
    expect(tx.cartItem.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
      tx.product.delete.mock.invocationCallOrder[0],
    );
  });

  it('does not delete another seller\'s product', async () => {
    const prisma = {
      product: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'product-id', seller_id: 'other-seller' }),
      },
      $transaction: jest.fn(),
    };
    const service = new ProductService(
      prisma as never,
      new PaginationService(),
      stripeClients,
    );

    await expect(
      service.deleteProduct('product-id', 'seller-id', 'SELLER'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
