import { Types } from 'mongoose';
import { ProductsService } from './products.service';

describe('Public stores list (stores & studios page)', () => {
  const withPackage = new Types.ObjectId();
  const withPortfolio = new Types.ObjectId();
  const empty = new Types.ObjectId();
  const rentalOnly = new Types.ObjectId();

  function createService() {
    const lean = (value: unknown) => ({
      select: () => ({ lean: () => ({ exec: () => Promise.resolve(value) }) }),
    });
    const models: Record<string, any> = {
      Provider: {
        find: jest.fn(() =>
          lean([
            { _id: withPackage, businessName: 'Studio có gói', capabilities: ['PHOTOGRAPHY'] },
            { _id: withPortfolio, businessName: 'Studio có portfolio', capabilities: ['PHOTOGRAPHY'] },
            { _id: empty, businessName: 'Studio trống', capabilities: ['PHOTOGRAPHY'] },
            { _id: rentalOnly, businessName: 'Tiệm áo dài', capabilities: ['AODAI_RENTAL'] },
          ]),
        ),
      },
      Product: { aggregate: jest.fn().mockResolvedValue([]) },
      PhotographyPackage: { distinct: jest.fn().mockResolvedValue([withPackage]) },
      PortfolioItem: { distinct: jest.fn().mockResolvedValue([withPortfolio]) },
    };
    const connection = { model: jest.fn((name: string) => models[name]) };
    const service = new ProductsService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      connection as any,
      {} as any,
      {} as any,
      {} as any,
    );
    return { service, models };
  }

  it('flags which studios have a public photographer page (active package or approved portfolio)', async () => {
    const { service, models } = createService();

    const stores = await service.listPublicStores();
    const flag = (id: Types.ObjectId) =>
      stores.find((s) => String(s._id) === String(id))?.hasPublicPhotography;

    expect(flag(withPackage)).toBe(true);
    expect(flag(withPortfolio)).toBe(true);
    expect(flag(empty)).toBe(false);
    expect(flag(rentalOnly)).toBe(false);
    expect(models.PhotographyPackage.distinct).toHaveBeenCalledWith('providerId', { status: 'ACTIVE' });
    expect(models.PortfolioItem.distinct).toHaveBeenCalledWith('providerId', { moderationStatus: 'APPROVED' });
  });

  it('falls back to approved product images when a store has not uploaded cover media', async () => {
    const { service, models } = createService();
    models.Product.aggregate.mockResolvedValueOnce([
      {
        _id: rentalOnly,
        productCount: 2,
        sampleImageArrays: [
          ['https://cdn.example.com/aodai-1.jpg'],
          ['https://cdn.example.com/aodai-2.jpg', 'https://cdn.example.com/aodai-1.jpg'],
        ],
      },
    ]);

    const stores = await service.listPublicStores();
    const store = stores.find((s) => String(s._id) === String(rentalOnly));

    expect(store?.productCount).toBe(2);
    expect(store?.media?.coverUrl).toBe('https://cdn.example.com/aodai-1.jpg');
    expect(store?.media?.images).toEqual([
      'https://cdn.example.com/aodai-1.jpg',
      'https://cdn.example.com/aodai-2.jpg',
    ]);
  });
});
