jest.mock('../../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { ConflictException, ForbiddenException } from '@nestjs/common';
import { PaginationService } from '../../common/services/pagination.service';
import { BrandService } from './brand.service';

describe('BrandService.deleteBrand', () => {
  function setup(productCount: number, sellerId = 'seller-id') {
    const prisma = {
      brand: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'brand-id', seller_id: sellerId }),
        delete: jest.fn().mockResolvedValue({ id: 'brand-id' }),
      },
      product: { count: jest.fn().mockResolvedValue(productCount) },
    };
    const service = new BrandService(
      prisma as never,
      new PaginationService(),
    );
    return { service, prisma };
  }

  it('deletes a brand that no product uses', async () => {
    const { service, prisma } = setup(0);

    await expect(
      service.deleteBrand('brand-id', 'seller-id', 'SELLER'),
    ).resolves.toEqual({ message: expect.any(String) });
    expect(prisma.brand.delete).toHaveBeenCalledWith({
      where: { id: 'brand-id' },
    });
  });

  it('refuses with 409 while products still use the brand', async () => {
    const { service, prisma } = setup(3);

    const attempt = service.deleteBrand('brand-id', 'seller-id', 'SELLER');
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    await expect(attempt).rejects.toThrow('This brand is used by 3 products');
    expect(prisma.brand.delete).not.toHaveBeenCalled();
  });

  it("does not let a seller delete another seller's brand", async () => {
    const { service, prisma } = setup(0, 'other-seller');

    await expect(
      service.deleteBrand('brand-id', 'seller-id', 'SELLER'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.brand.delete).not.toHaveBeenCalled();
  });
});
