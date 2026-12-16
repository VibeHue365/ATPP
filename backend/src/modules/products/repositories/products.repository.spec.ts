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
    // Wizard drafts carry PENDING_REVIEW by default but were never submitted.
    expect(productModel.countDocuments).toHaveBeenNthCalledWith(4, {
      providerId,
      moderationStatus: ProductModerationStatus.PendingReview,
      $nor: [
        {
          status: ProductStatus.Draft,
          moderationStatus: ProductModerationStatus.PendingReview,
        },
      ],
    });
  });

  it('never activates wizard drafts and keeps them out of the review queue', async () => {
    const exec = jest.fn().mockResolvedValue([]);
    const chain: any = { select: () => chain, sort: () => chain, populate: () => chain, exec };
    const productModel = {
      updateMany: jest.fn().mockResolvedValue({}),
      find: jest.fn().mockReturnValue(chain),
    };
    const repository = new ProductsRepository(productModel as any, {} as any, {} as any);

    await repository.moveLegacyProductsToPendingReview();
    expect(productModel.updateMany).toHaveBeenCalledTimes(2);
    expect(productModel.updateMany).not.toHaveBeenCalledWith(
      { status: ProductStatus.Draft },
      expect.anything(),
    );
    // Only script/legacy drafts (no policy marker) and products the old moderation code moved
    // to DRAFT are activated; a wizard draft (marker + PENDING_REVIEW) matches neither branch.
    expect(productModel.updateMany).toHaveBeenLastCalledWith(
      {
        status: ProductStatus.Draft,
        $or: [
          { sizeChartPolicyVersion: { $exists: false } },
          { moderationStatus: { $ne: ProductModerationStatus.PendingReview } },
        ],
      },
      { $set: { status: ProductStatus.Active } },
    );

    await repository.findModerationQueue(ProductModerationStatus.PendingReview);
    expect(productModel.find).toHaveBeenCalledWith({
      moderationStatus: ProductModerationStatus.PendingReview,
      $nor: [
        {
          status: ProductStatus.Draft,
          moderationStatus: ProductModerationStatus.PendingReview,
        },
      ],
    });
  });
});
