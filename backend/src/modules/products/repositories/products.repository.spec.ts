import { Types } from 'mongoose';
import {
  ProductCustomTagStatus,
  ProductModerationStatus,
  ProductStatus,
} from '../schemas/product.schema';
import { ProductsRepository } from './products.repository';

describe('ProductsRepository public custom-tag search', () => {
  it('matches only approved custom tags in public search', async () => {
    const exec = jest.fn().mockResolvedValue([]);
    const queryBuilder: any = {
      populate: jest.fn().mockReturnThis(),
      sort: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      exec,
    };
    const productModel = {
      find: jest.fn().mockReturnValue(queryBuilder),
    };
    const providerModel = {
      find: jest.fn().mockReturnValue({
        distinct: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue([]),
        }),
      }),
    };
    const repository = new ProductsRepository(
      productModel as any,
      providerModel as any,
    );

    await repository.findAllActive({ search: 'nàng thơ' });

    const query = productModel.find.mock.calls[0][0];
    expect(query.$or).toEqual(
      expect.arrayContaining([
        {
          customTags: {
            $elemMatch: {
              status: ProductCustomTagStatus.Approved,
              label: expect.any(RegExp),
            },
          },
        },
      ]),
    );
    const customTagCondition = query.$or.find(
      (condition: any) => condition.customTags,
    );
    expect(
      customTagCondition.customTags.$elemMatch.label.test('Nàng thơ'),
    ).toBe(true);
  });
});

describe('ProductsRepository provider catalogue', () => {
  it('paginates every provider product and returns global status totals', async () => {
    const providerId = new Types.ObjectId();
    const items = [{ _id: new Types.ObjectId(), status: ProductStatus.Inactive }];
    const queryBuilder: any = {
      populate: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      sort: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue(items),
    };
    const productModel = {
      countDocuments: jest
        .fn()
        .mockResolvedValueOnce(9)
        .mockResolvedValueOnce(9)
        .mockResolvedValueOnce(1)
        .mockResolvedValueOnce(3),
      find: jest.fn().mockReturnValue(queryBuilder),
    };
    const repository = new ProductsRepository(productModel as any, {} as any);

    const result = await repository.findByProvider(
      providerId,
      undefined,
      undefined,
      2,
      6,
    );

    expect(productModel.find).toHaveBeenCalledWith({ providerId });
    expect(queryBuilder.skip).toHaveBeenCalledWith(6);
    expect(result).toEqual({
      items,
      total: 9,
      summary: { total: 9, active: 1, pending: 3, hidden: 8 },
    });
    expect(productModel.countDocuments).toHaveBeenNthCalledWith(3, {
      providerId,
      status: ProductStatus.Active,
      moderationStatus: ProductModerationStatus.Approved,
    });
    expect(productModel.countDocuments).toHaveBeenNthCalledWith(4, {
      providerId,
      moderationStatus: ProductModerationStatus.PendingReview,
    });
  });
});
