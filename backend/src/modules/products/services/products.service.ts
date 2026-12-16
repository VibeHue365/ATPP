import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { InjectModel } from '@nestjs/mongoose';
import { Connection, Model, Types } from 'mongoose';
import { ProductsRepository } from '../repositories/products.repository';
import { isSizeChartReady } from './size-chart.rules';
import { UsersRepository } from '../../users/repositories/users.repository';
import {
  Product,
  ProductCustomTag,
  ProductCustomTagStatus,
  ProductDocument,
  ProductModerationStatus,
  ProductStatus,
} from '../schemas/product.schema';
import { CreateProductDto } from '../dto/create-product.dto';
import { UpdateProductDto } from '../dto/update-product.dto';
import { DiscountCampaignService } from './discount-campaign.service';
import { CategoriesService } from '../../categories/services/categories.service';
import { ServiceCategoryType } from '../../categories/schemas/category.schema';
import { PhotographersService } from '../../photographers/services/photographers.service';
import {
  ModerateProductDto,
  QueryModerationProductsDto,
} from '../dto/product-moderation.dto';
import { SmartTagPublicProjectionService } from '../../smart-tagging/services/smart-tag-public-projection.service';
import { SmartTaggingService } from '../../smart-tagging/services/smart-tagging.service';
import { SmartTagEntityType } from '../../smart-tagging/constants/smart-tag.constants';
import { PublicMediaService } from '../../storage/services/public-media.service';
import { normalizeColor } from '../utils/color.util';
import {
  PriceTargetType,
  PriceVersion,
} from '../schemas/price-version.schema';
import { buildRentalPriceSuggestion, RentalCondition } from './rental-price-suggestion';
import { applyCampaignToRate, toPublicCampaign } from '../utils/campaign-pricing.util';
import { DiscountCampaign } from '../schemas/discount-campaign.schema';

@Injectable()
export class ProductsService implements OnModuleInit {
  constructor(
    private readonly productsRepository: ProductsRepository,
    private readonly usersRepository: UsersRepository,
    private readonly categoriesService: CategoriesService,
    private readonly smartTagPublicProjectionService: SmartTagPublicProjectionService,
    private readonly smartTaggingService: SmartTaggingService,
    @InjectConnection() private readonly connection: Connection,
    private readonly campaignService: DiscountCampaignService,
    private readonly publicMedia: PublicMediaService,
    @InjectModel(PriceVersion.name)
    private readonly priceVersionModel: Model<PriceVersion>,
  ) {}

  async onModuleInit() {
    try {
      await this.productsRepository.moveLegacyProductsToPendingReview();
    } catch (e) {
      console.error('Failed to move legacy products to pending review on startup:', e);
    }
    try {
      // Complete the first public page warm-up before the app starts serving
      // traffic, so the landing page does not race the cache initialization.
      await this.getActiveProductsPage({}, 1, 24, 'newest');
    } catch {
      // Cache warm-up is best-effort; it must not prevent the API from starting.
    }
  }

  private publicProductsCache = new Map<
    string,
    { data: any[]; expiresAt: number }
  >();
  private publicProductPagesCache = new Map<
    string,
    { data: any; expiresAt: number }
  >();
  private publicProductPagesInFlight = new Map<string, Promise<any>>();

  /** Public APIs must never expose pending/rejected provider-proposed tags. */
  private projectPublicCustomTags(product: any): any {
    const plain =
      typeof product?.toObject === 'function'
        ? product.toObject()
        : { ...product };
    plain.customTags = (plain.customTags ?? [])
      .filter(
        (tag: ProductCustomTag) =>
          tag.status === ProductCustomTagStatus.Approved,
      )
      .map((tag: ProductCustomTag) => ({
        label: tag.label,
        normalizedLabel: tag.normalizedLabel,
        mappedTagCode: tag.mappedTagCode ?? null,
      }));
    return plain;
  }

  /**
   * Gắn chiến dịch giá của shop vào sản phẩm. Chiến dịch áp theo ngày thuê nên `discountedPrice`
   * chỉ là giá nếu thuê HÔM NAY; giá thật được tính lại khi khách chọn ngày.
   */
  private attachCampaign(
    plain: any,
    campaign: DiscountCampaign | null | undefined,
  ): any {
    plain.activeCampaign = campaign ? toPublicCampaign(campaign) : null;
    plain.discountedPrice = applyCampaignToRate(
      plain.basePrice,
      campaign,
      new Date(),
    );
    return plain;
  }

  async getAllActiveProducts(options?: {
    search?: string;
    minPrice?: number;
    maxPrice?: number;
    minRating?: number;
    colors?: string[];
    sizes?: string[];
    materials?: string[];
    categoryId?: string;
    styleCategoryIds?: string[];
    eventCategoryIds?: string[];
    providerId?: string;
    providerLocation?: string;
    productTypes?: string[];
    limit?: number;
  }): Promise<any[]> {
    const cacheKey = `products:${JSON.stringify(options || {})}`;
    const now = Date.now();
    const cached = this.publicProductsCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.data;
    }

    const products = await this.productsRepository.findAllActive(options);
    // Badge projection and campaign lookup are independent remote queries.
    // Run them together so their latency does not stack on public listing.
    const providerIds = [
      ...new Set(
        products.map((p) => {
          return typeof p.providerId === 'object' && p.providerId
            ? p.providerId._id
            : p.providerId;
        }),
      ),
    ];
    const [productsWithBadges, campaigns] = await Promise.all([
      this.attachPublicBadges(products),
      this.campaignService.getActiveCampaignsForProviders(providerIds),
    ]);

    const result = productsWithBadges.map((product: any) => {
      const plain = this.projectPublicCustomTags(product);
      const pId =
        typeof plain.providerId === 'object' && plain.providerId
          ? plain.providerId._id.toString()
          : plain.providerId.toString();
      return this.attachCampaign(plain, campaigns[pId]);
    });

    this.publicProductsCache.set(cacheKey, {
      data: result,
      expiresAt: now + 5 * 60 * 1000,
    }); // 5 mins TTL
    return result;
  }

  async getActiveProductsPage(
    options: {
      search?: string;
      minPrice?: number;
      maxPrice?: number;
      minRating?: number;
      colors?: string[];
      sizes?: string[];
      materials?: string[];
      categoryId?: string;
      styleCategoryIds?: string[];
      eventCategoryIds?: string[];
      providerId?: string;
      providerLocation?: string;
      productTypes?: string[];
      ids?: string[];
      startDate?: string;
      endDate?: string;
      rentalType?: string;
    },
    page: number,
    limit: number,
    sort: 'newest' | 'price_asc' | 'price_desc' | 'rating_desc' = 'newest',
  ) {
    const cacheKey = `products-page:${JSON.stringify({ options, page, limit, sort })}`;
    const cached = this.publicProductPagesCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.data;
    const inFlight = this.publicProductPagesInFlight.get(cacheKey);
    if (inFlight) return inFlight;

    const request = this.loadActiveProductsPage(options, page, limit, sort);
    this.publicProductPagesInFlight.set(cacheKey, request);
    request.then(
      (data) => {
        this.publicProductPagesCache.set(cacheKey, {
          data,
          expiresAt: Date.now() + 5 * 60 * 1000,
        });
        if (this.publicProductPagesInFlight.get(cacheKey) === request)
          this.publicProductPagesInFlight.delete(cacheKey);
      },
      () => {
        if (this.publicProductPagesInFlight.get(cacheKey) === request)
          this.publicProductPagesInFlight.delete(cacheKey);
      },
    );
    return request;
  }

  private async loadActiveProductsPage(
    options: {
      search?: string;
      minPrice?: number;
      maxPrice?: number;
      minRating?: number;
      colors?: string[];
      sizes?: string[];
      materials?: string[];
      categoryId?: string;
      styleCategoryIds?: string[];
      eventCategoryIds?: string[];
      providerId?: string;
      providerLocation?: string;
      productTypes?: string[];
      startDate?: string;
      endDate?: string;
      rentalType?: string;
    },
    page: number,
    limit: number,
    sort: 'newest' | 'price_asc' | 'price_desc' | 'rating_desc',
  ) {
    const result = await this.productsRepository.findActivePage(
      options,
      page,
      limit,
      sort,
    );
    const providerIds = [
      ...new Set(
        result.items.map((product) =>
          typeof product.providerId === 'object' && product.providerId
            ? product.providerId._id
            : product.providerId,
        ),
      ),
    ];
    const [productsWithBadges, campaigns] = await Promise.all([
      this.attachPublicBadges(result.items),
      this.campaignService.getActiveCampaignsForProviders(providerIds),
    ]);
    const data = productsWithBadges.map((product: any) => {
      const plain = this.projectPublicCustomTags(product);
      const providerId =
        typeof plain.providerId === 'object' && plain.providerId
          ? plain.providerId._id.toString()
          : plain.providerId.toString();
      return this.attachCampaign(plain, campaigns[providerId]);
    });
    const safeLimit = Math.min(Math.max(limit, 1), 24);
    const response = {
      data,
      meta: {
        page: Math.max(page, 1),
        limit: safeLimit,
        total: result.total,
        totalPages: Math.max(1, Math.ceil(result.total / safeLimit)),
      },
    };
    return response;
  }

  private publicFacetsCache: {
    data: {
      colors: string[];
      sizes: string[];
      materials: string[];
      categoryCounts: Array<{ categoryId: string; count: number }>;
    };
    expiresAt: number;
  } | null = null;

  clearPublicFacetsCache(): void {
    this.publicFacetsCache = null;
    this.publicProductsCache.clear();
    this.publicProductPagesCache.clear();
  }

  async getPublicFilterFacets() {
    const now = Date.now();
    if (this.publicFacetsCache && this.publicFacetsCache.expiresAt > now) {
      return this.publicFacetsCache.data;
    }
    const data = await this.productsRepository.getPublicFilterFacets();
    this.publicFacetsCache = {
      data,
      expiresAt: now + 5 * 60 * 1000, // 5 minutes TTL
    };
    return data;
  }

  /**
   * Marketplace-wide figures for the public ao dai listing.  These must not be
   * derived from the current page because filtering/pagination would make the
   * hero look like it contains mock or inconsistent data.
   */
  async getPublicAoDaiStats(): Promise<{
    productCount: number;
    storeCount: number;
    averageRating: number | null;
    ratedProductCount: number;
  }> {
    const productModel = this.connection.model(Product.name);
    const [row] = await productModel.aggregate([
      { $match: { status: ProductStatus.Active, moderationStatus: ProductModerationStatus.Approved } },
      {
        $group: {
          _id: null,
          productCount: { $sum: 1 },
          providerIds: { $addToSet: '$providerId' },
          ratingSum: {
            $sum: {
              $cond: [
                { $gt: [{ $ifNull: ['$rating.totalReviews', 0] }, 0] },
                { $ifNull: ['$rating.averageRating', 0] },
                0,
              ],
            },
          },
          ratedProductCount: {
            $sum: {
              $cond: [{ $gt: [{ $ifNull: ['$rating.totalReviews', 0] }, 0] }, 1, 0],
            },
          },
        },
      },
      {
        $project: {
          _id: 0,
          productCount: 1,
          storeCount: { $size: '$providerIds' },
          ratedProductCount: 1,
          averageRating: {
            $cond: [
              { $gt: ['$ratedProductCount', 0] },
              { $divide: ['$ratingSum', '$ratedProductCount'] },
              null,
            ],
          },
        },
      },
    ]).exec();

    return {
      productCount: Number(row?.productCount) || 0,
      storeCount: Number(row?.storeCount) || 0,
      averageRating: typeof row?.averageRating === 'number' ? row.averageRating : null,
      ratedProductCount: Number(row?.ratedProductCount) || 0,
    };
  }
  async getFeaturedProducts(limit = 8): Promise<any[]> {
    // Engagement metrics are not persisted yet, so newest public listings are
    // the deterministic fallback for the landing featured section.
    // Reuse the warmed public page cache instead of creating a cold limit=8
    // cache entry for the landing page.
    const cacheLimit = Math.max(limit, 24);
    const result = await this.getActiveProductsPage(
      {},
      1,
      cacheLimit,
      'newest',
    );
    return result.data.slice(0, limit);
  }

  async getCategories(): Promise<any[]> {
    return this.categoriesService.listActiveCategoriesForProducts();
  }

  async getPublicProviderProfile(providerId: string): Promise<any> {
    if (!Types.ObjectId.isValid(providerId)) {
      throw new NotFoundException('ID nhà cung cấp không hợp lệ');
    }
    const providerModel = this.connection.model('Provider');
    const provider: any = await providerModel
      .findById(providerId)
      .lean()
      .exec();
    if (!provider) {
      throw new NotFoundException('Không tìm thấy nhà cung cấp');
    }
    const campaign = await this.campaignService.getActiveCampaign(
      new Types.ObjectId(providerId),
    );
    return {
      _id: provider._id,
      userId: provider.userId,
      businessName: provider.businessName,
      capabilities: provider.capabilities,
      contact: provider.contact,
      address: provider.address,
      media: provider.media,
      rating: provider.rating,
      policies: provider.policies,
      rentalSettings: provider.rentalSettings,
      comboDiscountPercent: provider.comboDiscountPercent,
      activeCampaign: campaign ? toPublicCampaign(campaign) : null,
    };
  }

  async listPublicStores(): Promise<any[]> {
    const providerModel = this.connection.model('Provider');
    const providers = await providerModel
      .find({
        status: { $in: ['ACTIVE', 'Active', 'approved', 'APPROVED'] },
      })
      .select(
        'businessName capabilities contact address media rating policies comboDiscountPercent',
      )
      .lean()
      .exec();

    let countMap = new Map<string, number>();
    const productImagesMap = new Map<string, string[]>();
    try {
      const productModel = this.connection.model(Product.name);
      const counts = await productModel.aggregate([
        { $match: { status: 'ACTIVE', moderationStatus: 'APPROVED' } },
        {
          $group: {
            _id: '$providerId',
            productCount: { $sum: 1 },
            sampleImageArrays: { $push: '$images' },
          },
        },
      ]);
      countMap = new Map(
        counts.map((c: any) => [c._id?.toString(), c.productCount]),
      );
      for (const row of counts) {
        const key = row._id?.toString();
        if (!key || !Array.isArray(row.sampleImageArrays)) continue;
        const flat = row.sampleImageArrays
          .flat()
          .filter(
            (img: unknown): img is string =>
              typeof img === 'string' && img.trim().length > 0,
          );
        if (flat.length > 0) {
          productImagesMap.set(key, Array.from(new Set<string>(flat)).slice(0, 4));
        }
      }
    } catch {
      // Ignore aggregate error if product collection is empty
    }

    // Same rule as the public photographer page (PhotographersService.findOne): it only opens for a
    // studio with an active package or an approved portfolio item. The stores page uses this flag
    // so it does not link studios without either to a "not found" page.
    const publicPhotographyIds = new Set<string>();
    const packageCountMap = new Map<string, number>();
    const packageImagesMap = new Map<string, string[]>();
    try {
      const [packageOwners, portfolioOwners] = await Promise.all([
        this.connection.model('PhotographyPackage').distinct('providerId', { status: 'ACTIVE' }),
        this.connection.model('PortfolioItem').distinct('providerId', { moderationStatus: 'APPROVED' }),
      ]);
      [...packageOwners, ...portfolioOwners].forEach((id: any) => publicPhotographyIds.add(String(id)));
    } catch {
      // Models missing (e.g. isolated tests): leave the flag false.
    }

    try {
      const pkgModel = this.connection.model('PhotographyPackage');
      if (typeof pkgModel?.aggregate === 'function') {
        const pkgRows = await pkgModel.aggregate([
          { $match: { status: 'ACTIVE' } },
          {
            $group: {
              _id: '$providerId',
              packageCount: { $sum: 1 },
              sampleImageArrays: { $push: '$images' },
            },
          },
        ]);
        for (const row of pkgRows) {
          const key = row._id?.toString();
          if (!key) continue;
          packageCountMap.set(key, row.packageCount || 0);
          const flat = (row.sampleImageArrays || [])
            .flat()
            .filter(
              (img: unknown): img is string =>
                typeof img === 'string' && img.trim().length > 0,
            );
          if (flat.length > 0) {
            packageImagesMap.set(key, Array.from(new Set<string>(flat)).slice(0, 4));
          }
        }
      }
    } catch {
      // Ignore if PhotographyPackage model is missing or mocked without aggregate.
    }

    return providers.map((p: any) => {
      const providerKey = p._id?.toString() || '';
      const existingMedia = p.media || {};
      const existingCover =
        typeof existingMedia.coverUrl === 'string' && existingMedia.coverUrl.trim()
          ? existingMedia.coverUrl.trim()
          : null;
      const existingImages = Array.isArray(existingMedia.images)
        ? existingMedia.images.filter(
            (img: unknown): img is string =>
              typeof img === 'string' && img.trim().length > 0,
          )
        : [];
      const fallbackImages = Array.from(
        new Set([
          ...(productImagesMap.get(providerKey) || []),
          ...(packageImagesMap.get(providerKey) || []),
        ]),
      ).slice(0, 4);

      const resolvedCover = existingCover || existingImages[0] || fallbackImages[0] || null;
      const resolvedImages =
        existingImages.length > 0
          ? existingImages
          : existingCover
            ? [existingCover, ...fallbackImages.filter((img) => img !== existingCover)].slice(0, 4)
            : fallbackImages;

      return {
        _id: p._id,
        businessName: p.businessName,
        capabilities: p.capabilities || [],
        contact: p.contact,
        address: p.address,
        media:
          existingMedia.logoUrl || resolvedCover || resolvedImages.length > 0
            ? {
                ...existingMedia,
                coverUrl: resolvedCover,
                images: resolvedImages,
              }
            : p.media,
        rating: p.rating,
        comboDiscountPercent: p.comboDiscountPercent,
        productCount: countMap.get(providerKey) || 0,
        packageCount: packageCountMap.get(providerKey) || 0,
        hasPublicPhotography: publicPhotographyIds.has(String(p._id)),
      };
    });
  }

  async getProductById(productId: string): Promise<any | null> {
    if (!Types.ObjectId.isValid(productId)) return null;
    const product = await this.productsRepository.findPublicById(
      new Types.ObjectId(productId),
    );
    if (!product) return null;
    const plain = this.projectPublicCustomTags(product);
    const pId =
      typeof plain.providerId === 'object' && plain.providerId
        ? plain.providerId._id
        : plain.providerId;
    const campaign = await this.campaignService.getActiveCampaign(pId);
    this.attachCampaign(plain, campaign);
    const [withBadges] = await this.attachPublicBadges([product]);
    plain.badges = withBadges.badges;
    return plain;
  }

  async getMyProducts(
    userId: string,
    search?: string,
    sortBy?: string,
    page: number = 1,
    limit: number = 10,
    sizes?: string,
    colors?: string,
  ): Promise<{
    items: any[];
    total: number;
    summary: { total: number; active: number; hidden: number; pending: number };
  }> {
    const user = await this.usersRepository.findUserById(
      new Types.ObjectId(userId),
    );
    if (!user || !user.provider || !user.provider.providerId) {
      throw new BadRequestException(
        'User is not a provider or lacks provider ID',
      );
    }
    const result = await this.productsRepository.findByProvider(
      user.provider.providerId,
      search,
      sortBy,
      page,
      limit,
      sizes,
      colors,
    );

    const campaign = await this.campaignService.getActiveCampaign(
      user.provider.providerId,
    );

    const insights = await this.getRentalPriceInsights(result.items.map((product) => product._id));
    const items = result.items.map((product) => {
      const plain = product.toObject() as any;
      const insight = insights.get(product._id.toString());
      plain.rentalPriceSuggestion = this.buildProviderRentalPriceSuggestion(
        plain,
        insight?.rentalCount ?? 0,
        insight?.condition ?? null,
      );
      return this.attachCampaign(plain, campaign);
    });

    return { items, total: result.total, summary: result.summary };
  }

  async getMyProduct(userId: string, productId: string): Promise<any> {
    if (!Types.ObjectId.isValid(productId)) {
      throw new NotFoundException('Product not found');
    }
    const user = await this.usersRepository.findUserById(
      new Types.ObjectId(userId),
    );
    if (!user?.provider?.providerId) {
      throw new BadRequestException('User is not a provider');
    }

    const product = await this.productsRepository.findById(
      new Types.ObjectId(productId),
    );
    if (!product) throw new NotFoundException('Product not found');
    const plain = product.toObject() as any;
    const ownerId = (plain.providerId?._id ?? plain.providerId)?.toString();
    if (ownerId !== user.provider.providerId.toString()) {
      throw new NotFoundException('Product not found');
    }

    const insights = await this.getRentalPriceInsights([product._id]);
    const insight = insights.get(product._id.toString());
    plain.rentalPriceSuggestion = this.buildProviderRentalPriceSuggestion(
      plain,
      insight?.rentalCount ?? 0,
      insight?.condition ?? null,
    );
    const campaign = await this.campaignService.getActiveCampaign(
      user.provider.providerId,
    );
    return this.attachCampaign(plain, campaign);
  }

  async getRentalPriceSuggestionEntries(productIds: Types.ObjectId[]) {
    const uniqueIds = [
      ...new Map(productIds.map((id) => [id.toString(), id])).values(),
    ];
    if (!uniqueIds.length) return [];
    const [products, insights] = await Promise.all([
      Promise.all(uniqueIds.map((id) => this.productsRepository.findById(id))),
      this.getRentalPriceInsights(uniqueIds),
    ]);

    return products.filter(Boolean).map((product) => {
      const plain = product!.toObject() as any;
      const productId = product!._id.toString();
      const insight = insights.get(productId);
      return {
        productId,
        providerId: (plain.providerId?._id ?? plain.providerId)?.toString(),
        name: plain.name,
        suggestion: this.buildProviderRentalPriceSuggestion(
          plain,
          insight?.rentalCount ?? 0,
          insight?.condition ?? null,
        ),
      };
    });
  }

  private buildProviderRentalPriceSuggestion(
    product: any,
    rentalCount: number,
    condition: RentalCondition | null,
  ) {
    const suggestion = buildRentalPriceSuggestion(
      product.basePrice,
      rentalCount,
      condition,
    );
    const reviewedMilestones = Array.isArray(
      product.rentalPriceReviewedMilestones,
    )
      ? product.rentalPriceReviewedMilestones.map(Number)
      : [];
    return reviewedMilestones.includes(rentalCount)
      ? { ...suggestion, eligible: false }
      : suggestion;
  }

  private async getRentalPriceInsights(productIds: Types.ObjectId[]) {
    const result = new Map<string, { rentalCount: number; condition: RentalCondition | null }>();
    if (productIds.length === 0 || !this.connection.db) return result;
    const [rentalRows, conditionRows] = await Promise.all([
      this.connection.db.collection('booking_items').aggregate([
        { $match: { productId: { $in: productIds }, itemType: 'PRODUCT' } },
        { $lookup: { from: 'bookings', localField: 'bookingId', foreignField: '_id', as: 'booking' } },
        { $unwind: '$booking' },
        { $match: { 'booking.status': { $in: ['PICKED_UP', 'RETURN_PENDING', 'RETURNED', 'COMPLETED'] } } },
        { $group: { _id: '$productId', rentalCount: { $sum: { $ifNull: ['$quantity', 1] } } } },
      ]).toArray(),
      this.connection.db.collection('inventory_items').aggregate([
        { $match: { productId: { $in: productIds }, variantRemovedAt: null } },
        { $addFields: { conditionRank: { $switch: { branches: [
          { case: { $eq: ['$conditionStatus', 'RETIRED'] }, then: 5 },
          { case: { $eq: ['$conditionStatus', 'LOCKED'] }, then: 4 },
          { case: { $eq: ['$conditionStatus', 'MINOR_DAMAGE'] }, then: 3 },
          { case: { $eq: ['$conditionStatus', 'GOOD'] }, then: 2 },
        ], default: 1 } } } },
        { $sort: { conditionRank: -1 } },
        {
          $group: {
            _id: '$productId',
            condition: { $first: '$conditionStatus' },
            itemCount: { $sum: 1 },
          },
        },
      ]).toArray(),
    ]);
    for (const row of rentalRows) result.set(row._id.toString(), { rentalCount: row.rentalCount, condition: null });
    for (const row of conditionRows) {
      const key = row._id.toString();
      const current = result.get(key) ?? { rentalCount: 0, condition: null };
      const itemCount = typeof row.itemCount === 'number' && row.itemCount > 0 ? row.itemCount : 1;
      current.rentalCount = Math.floor(current.rentalCount / itemCount);
      current.condition = row.condition as RentalCondition;
      result.set(key, current);
    }
    return result;
  }

  async getMyProductPriceHistory(
    userId: string,
    productId: string,
    requestedPage = 1,
    requestedLimit = 10,
  ) {
    if (!Types.ObjectId.isValid(productId)) {
      throw new NotFoundException('Product not found');
    }

    const user = await this.usersRepository.findUserById(
      new Types.ObjectId(userId),
    );
    if (!user?.provider?.providerId) {
      throw new BadRequestException('User is not a provider');
    }

    const product = await this.productsRepository.findById(
      new Types.ObjectId(productId),
    );
    if (!product) throw new NotFoundException('Product not found');

    const ownerId =
      product.providerId &&
      typeof product.providerId === 'object' &&
      '_id' in product.providerId
        ? (product.providerId as any)._id
        : product.providerId;
    if (ownerId.toString() !== user.provider.providerId.toString()) {
      throw new BadRequestException('You do not own this product');
    }

    await this.ensureCurrentProductPriceVersion(product);

    const page = Math.max(1, requestedPage || 1);
    const limit = Math.min(50, Math.max(1, requestedLimit || 10));
    const filter = {
      targetType: PriceTargetType.Product,
      targetId: product._id,
    };
    const [versions, total] = await Promise.all([
      this.priceVersionModel
        .find(filter)
        .sort({ effectiveFrom: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean()
        .exec(),
      this.priceVersionModel.countDocuments(filter).exec(),
    ]);

    return {
      data: versions.map((version: any) => ({
        id: version._id,
        price: version.price,
        depositAmount: version.depositAmount,
        effectiveFrom: version.effectiveFrom,
        effectiveTo: version.effectiveTo ?? null,
        isCurrent: version.effectiveTo == null,
        note: version.note ?? null,
      })),
      meta: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  /**
   * Giữ bất biến: `colorImages` chỉ được chứa URL đã có trong `images`.
   * Lọc ở server chứ không tin client — nếu để lọt URL lạ thì phép so sánh xoá file khi
   * cập nhật (tính trên `images`) sẽ xoá mất ảnh mà `colorImages` vẫn còn trỏ tới.
   * Cũng gộp các mục trùng màu và bỏ mục rỗng để dữ liệu luôn gọn.
   */
  private sanitizeColorImages(
    colorImages: Array<{ color: string; images?: string[] }> | undefined,
    images: string[],
  ): Array<{ color: string; images: string[] }> {
    if (!colorImages || colorImages.length === 0) return [];
    const allowed = new Set(images);
    const merged = new Map<string, string[]>();
    for (const entry of colorImages) {
      const colorVal = normalizeColor(entry.color);
      if (!colorVal) continue;
      const kept = (entry.images || []).filter((url) => allowed.has(url));
      const current = merged.get(colorVal) || [];
      for (const url of kept) {
        if (!current.includes(url)) current.push(url);
      }
      merged.set(colorVal, current);
    }
    return Array.from(merged.entries())
      .filter(([, urls]) => urls.length > 0)
      .map(([color, urls]) => ({ color, images: urls }));
  }

  private normalizeCustomTagLabel(label: string): string {
    return label
      .trim()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .toLocaleLowerCase('vi-VN')
      .replace(/\s+/g, ' ');
  }

  private buildCustomTags(
    labels: string[] = [],
    existing: ProductCustomTag[] = [],
  ): ProductCustomTag[] {
    const existingByLabel = new Map(
      existing.map((tag) => [tag.normalizedLabel, tag]),
    );
    const seen = new Set<string>();

    return labels.flatMap((rawLabel) => {
      const label = rawLabel.trim().replace(/\s+/g, ' ');
      const normalizedLabel = this.normalizeCustomTagLabel(label);
      if (!normalizedLabel || seen.has(normalizedLabel)) return [];
      seen.add(normalizedLabel);

      const previous = existingByLabel.get(normalizedLabel);
      return [
        {
          label,
          normalizedLabel,
          status: previous?.status ?? ProductCustomTagStatus.Pending,
          mappedTagCode: previous?.mappedTagCode ?? null,
        },
      ];
    });
  }

  private async createInitialPriceVersion(product: ProductDocument) {
    await this.priceVersionModel.create({
      targetType: PriceTargetType.Product,
      targetId: product._id,
      price: product.basePrice,
      depositAmount: product.depositAmount,
      effectiveFrom: (product as any).createdAt ?? new Date(),
      effectiveTo: null,
      note: 'Giá khởi tạo khi tạo sản phẩm',
    });
  }

  /**
   * Close the current version and append the new provider price. For legacy
   * products that have no reliable current version, preserve the pre-edit
   * product price first so the first edit does not erase its history.
   */
  private async recordProductPriceChange(
    product: ProductDocument,
    nextPrice: number,
    nextDepositAmount: number,
  ) {
    const changedAt = new Date();
    const current = await this.priceVersionModel
      .findOne({
        targetType: PriceTargetType.Product,
        targetId: product._id,
        effectiveTo: null,
      })
      .sort({ effectiveFrom: -1 })
      .exec();

    if (current) {
      current.effectiveTo = changedAt;
      await current.save();
    }

    const currentMatchesOldProduct =
      current?.price === product.basePrice &&
      current?.depositAmount === product.depositAmount;
    if (!currentMatchesOldProduct) {
      await this.priceVersionModel.create({
        targetType: PriceTargetType.Product,
        targetId: product._id,
        price: product.basePrice,
        depositAmount: product.depositAmount,
        effectiveFrom: (product as any).createdAt ?? changedAt,
        effectiveTo: changedAt,
        note: 'Khôi phục giá trước lần cập nhật đầu tiên',
      });
    }

    await this.priceVersionModel.create({
      targetType: PriceTargetType.Product,
      targetId: product._id,
      price: nextPrice,
      depositAmount: nextDepositAmount,
      effectiveFrom: changedAt,
      effectiveTo: null,
      note: 'Provider cập nhật giá sản phẩm',
    });
  }

  /** Lazily repairs legacy booking-created versions that do not represent the
   * product's current per-day price. This runs once when the owner opens price
   * history; subsequent reads see the matching open version and do no writes. */
  private async ensureCurrentProductPriceVersion(product: ProductDocument) {
    const current = await this.priceVersionModel
      .findOne({
        targetType: PriceTargetType.Product,
        targetId: product._id,
        effectiveTo: null,
      })
      .sort({ effectiveFrom: -1 })
      .exec();
    if (
      current?.price === product.basePrice &&
      current?.depositAmount === product.depositAmount
    ) {
      return;
    }

    const synchronizedAt = new Date();
    if (current) {
      current.effectiveTo = synchronizedAt;
      await current.save();
    }
    await this.priceVersionModel.create({
      targetType: PriceTargetType.Product,
      targetId: product._id,
      price: product.basePrice,
      depositAmount: product.depositAmount,
      effectiveFrom: (product as any).updatedAt ?? synchronizedAt,
      effectiveTo: null,
      note: 'Đồng bộ giá hiện hành cho dữ liệu cũ',
    });
  }

  async createProduct(
    userId: string,
    dto: CreateProductDto,
  ): Promise<ProductDocument> {
    const user = await this.usersRepository.findUserById(
      new Types.ObjectId(userId),
    );
    if (!user || !user.provider || !user.provider.providerId) {
      throw new BadRequestException(
        'User is not a provider or lacks provider ID',
      );
    }

    this.validateProductPricing({
      basePrice: dto.basePrice,
      depositAmount: dto.depositAmount,
      hourlyPrice: dto.hourlyPrice,
      replacementValue: dto.replacementValue,
    });

    await this.categoriesService.assertActiveProductCategory(dto.categoryId);
    await this.categoriesService.assertActiveCategories(
      dto.styleCategoryIds ?? [],
      ServiceCategoryType.Style,
    );
    await this.categoriesService.assertActiveCategories(
      dto.eventCategoryIds ?? [],
      ServiceCategoryType.Event,
    );

    const slug =
      dto.name
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)+/g, '') +
      '-' +
      Date.now();

    const variants =
      dto.variants && dto.variants.length > 0 ? dto.variants : null;

    // When variants are provided they are the single source of truth for
    // sizes/colors/materials (used by search filters + smart-tag inputs);
    // otherwise fall back to the explicit arrays.
    const productSizes = variants
      ? Array.from(new Set(variants.map((v) => v.size.trim().toUpperCase())))
      : dto.sizes || [];
    const productColors = variants
      ? Array.from(new Set(variants.map((v) => normalizeColor(v.color))))
      : dto.colors || [];
    const productMaterials = variants
      ? Array.from(
          new Set(
            variants
              .map((v) => (v.material ? v.material.trim() : ''))
              .filter((m) => m.length > 0),
          ),
        )
      : dto.materials || [];

    const product = await this.productsRepository.create({
      providerId: user.provider.providerId,
      categoryId: new Types.ObjectId(dto.categoryId),
      styleCategoryIds: (dto.styleCategoryIds ?? []).map(
        (id) => new Types.ObjectId(id),
      ),
      eventCategoryIds: (dto.eventCategoryIds ?? []).map(
        (id) => new Types.ObjectId(id),
      ),
      name: dto.name,
      slug,
      description: dto.description || '',
      images: dto.images || [],
      colorImages: this.sanitizeColorImages(dto.colorImages, dto.images || []),
      videos: dto.videos || [],
      basePrice: dto.basePrice,
      hourlyPrice: dto.hourlyPrice ?? undefined,
      depositAmount: dto.depositAmount,
      replacementValue:
        dto.replacementValue && dto.replacementValue > 0
          ? Math.round(dto.replacementValue)
          : null,
      sizes: productSizes,
      sizeChartPolicyVersion: 1,
      colors: productColors,
      materials: productMaterials,
      status: dto.status || ProductStatus.Active,
      moderationStatus: ProductModerationStatus.PendingReview,
      moderationReason: null,
      style: dto.style || null,
      occasions: dto.occasions || [],
      customTags: this.buildCustomTags(dto.customTags),
      taggingRevision: 1,
      taggingDecisionVersion: 0,
      rating: { averageRating: 0, totalReviews: 0 },
    });

    await this.createInitialPriceVersion(product);

    // Create real inventory items only from the provider's declared variants.
    // No variants => no stock is fabricated (the old default-of-2 behaviour is
    // intentionally removed so onboarding never invents phantom inventory).
    if (variants && variants.length > 0) {
      const inventoryItemModel = this.connection.model('InventoryItem');
      const itemsToInsert: any[] = [];
      const countersObj: Record<string, number> = {};
      for (const variant of variants) {
        const sizeVal = variant.size.trim().toUpperCase();
        const colorVal = normalizeColor(variant.color);
        const materialVal = variant.material ? variant.material.trim() : null;
        const quantity =
          variant.quantity && variant.quantity > 0 ? variant.quantity : 1;
        const bucket = `${sizeVal}_${colorVal}`.replace(/[^A-Z0-9]/g, '_');
        let seq = countersObj[bucket] || 0;
        for (let i = 0; i < quantity; i++) {
          seq += 1;
          const seqStr = seq.toString().padStart(3, '0');
          const sku =
            `AD-${product._id.toString().slice(-6)}-${sizeVal}-${colorVal}-${seqStr}`.toUpperCase();
          itemsToInsert.push({
            productId: product._id,
            sku,
            size: sizeVal,
            color: colorVal,
            material: materialVal,
            conditionStatus: variant.conditionStatus || 'GOOD',
            status: 'AVAILABLE',
          });
        }
        countersObj[bucket] = seq;
      }
      if (itemsToInsert.length > 0) {
        await inventoryItemModel.insertMany(itemsToInsert);
        await this.connection
          .model('Product')
          .updateOne(
            { _id: product._id },
            { $set: { skuCounters: countersObj } },
          );
      }
    }

    this.clearPublicFacetsCache();
    return product;
  }

  async updateProduct(
    userId: string,
    productId: string,
    dto: UpdateProductDto,
  ): Promise<ProductDocument> {
    const user = await this.usersRepository.findUserById(
      new Types.ObjectId(userId),
    );
    if (!user || !user.provider || !user.provider.providerId) {
      throw new BadRequestException('User is not a provider');
    }

    const product = await this.productsRepository.findById(
      new Types.ObjectId(productId),
    );
    if (!product) {
      throw new NotFoundException('Product not found');
    }

    const checkBasePrice =
      dto.basePrice !== undefined ? dto.basePrice : product.basePrice;
    const checkDeposit =
      dto.depositAmount !== undefined
        ? dto.depositAmount
        : product.depositAmount;
    const checkHourlyPrice =
      dto.hourlyPrice !== undefined ? dto.hourlyPrice : product.hourlyPrice;
    const checkReplacementValue =
      dto.replacementValue !== undefined
        ? dto.replacementValue
        : (product as any).replacementValue;

    this.validateProductPricing({
      basePrice: checkBasePrice,
      depositAmount: checkDeposit,
      hourlyPrice: checkHourlyPrice,
      replacementValue: checkReplacementValue,
    });

    const productProviderId =
      product.providerId &&
      typeof product.providerId === 'object' &&
      '_id' in product.providerId
        ? (product.providerId as any)._id
        : product.providerId;

    if (productProviderId.toString() !== user.provider.providerId.toString()) {
      throw new BadRequestException('You do not own this product');
    }

    const updateData: any = {};
    const sameStringArray = (left: string[] = [], right: string[] = []) =>
      left.length === right.length &&
      left.every((value, index) => value === right[index]);

    const taggingInputChanged =
      (dto.name !== undefined && dto.name !== product.name) ||
      (dto.categoryId !== undefined &&
        dto.categoryId !== product.categoryId.toString()) ||
      (dto.description !== undefined &&
        dto.description !== product.description) ||
      (dto.images !== undefined &&
        !sameStringArray(dto.images, product.images)) ||
      (dto.colors !== undefined &&
        !sameStringArray(dto.colors, product.colors)) ||
      (dto.materials !== undefined &&
        !sameStringArray(dto.materials, product.materials)) ||
      (dto.style !== undefined && dto.style !== product.style) ||
      (dto.occasions !== undefined &&
        !sameStringArray(dto.occasions, product.occasions)) ||
      (dto.styleCategoryIds !== undefined &&
        !sameStringArray(
          dto.styleCategoryIds,
          (product.styleCategoryIds ?? []).map((id) => id.toString()),
        )) ||
      (dto.eventCategoryIds !== undefined &&
        !sameStringArray(
          dto.eventCategoryIds,
          (product.eventCategoryIds ?? []).map((id) => id.toString()),
        ));
    const contentChanged =
      taggingInputChanged ||
      (dto.basePrice !== undefined && dto.basePrice !== product.basePrice) ||
      (dto.depositAmount !== undefined &&
        dto.depositAmount !== product.depositAmount) ||
      (dto.customTags !== undefined &&
        JSON.stringify(
          this.buildCustomTags(dto.customTags, product.customTags || []),
        ) !== JSON.stringify(product.customTags || [])) ||
      (dto.sizes !== undefined && !sameStringArray(dto.sizes, product.sizes)) ||
      (dto.videos !== undefined &&
        !sameStringArray(dto.videos, product.videos || [])) ||
      // Thiếu dòng này thì lần sửa nào CHỈ đổi ảnh-theo-màu sẽ trả 200 nhưng không lưu gì,
      // vì hàm thoát sớm ngay bên dưới.
      (dto.colorImages !== undefined &&
        JSON.stringify(
          this.sanitizeColorImages(
            dto.colorImages,
            dto.images !== undefined ? dto.images : product.images,
          ),
        ) !== JSON.stringify(product.colorImages || []));
    const statusChanged =
      dto.status !== undefined && dto.status !== product.status;
    const productChanged = contentChanged || statusChanged;

    const hourlyPriceChanged =
      dto.hourlyPrice !== undefined &&
      (dto.hourlyPrice ?? null) !== (product.hourlyPrice ?? null);

    const priceChanged =
      (dto.basePrice !== undefined && dto.basePrice !== product.basePrice) ||
      (dto.depositAmount !== undefined &&
        dto.depositAmount !== product.depositAmount) ||
      hourlyPriceChanged;

    // replacementValue là giá trị tài sản làm căn cứ bồi thường trong hợp đồng điện tử.
    // Nếu có sự thay đổi, sản phẩm bắt buộc phải qua phê duyệt của Ban Quản trị sàn.
    const replacementValueChanged =
      dto.replacementValue !== undefined &&
      dto.replacementValue !== (product as any).replacementValue;
    const anyChanged =
      productChanged || priceChanged || replacementValueChanged;
    // Nếu không có gì thực sự thay đổi thì thoát sớm
    if (!anyChanged) {
      return product;
    }
    if (dto.name !== undefined) {
      updateData.name = dto.name;
      updateData.slug =
        dto.name
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/đ/g, 'd')
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/(^-|-$)+/g, '') +
        '-' +
        Date.now();
    }
    if (dto.categoryId !== undefined) {
      await this.categoriesService.assertActiveProductCategory(dto.categoryId);
      updateData.categoryId = new Types.ObjectId(dto.categoryId);
    }
    if (dto.styleCategoryIds !== undefined) {
      await this.categoriesService.assertActiveCategories(
        dto.styleCategoryIds,
        ServiceCategoryType.Style,
      );
      updateData.styleCategoryIds = dto.styleCategoryIds.map(
        (id) => new Types.ObjectId(id),
      );
    }
    if (dto.eventCategoryIds !== undefined) {
      await this.categoriesService.assertActiveCategories(
        dto.eventCategoryIds,
        ServiceCategoryType.Event,
      );
      updateData.eventCategoryIds = dto.eventCategoryIds.map(
        (id) => new Types.ObjectId(id),
      );
    }
    if (dto.description !== undefined) updateData.description = dto.description;
    if (dto.images !== undefined) updateData.images = dto.images;
    if (dto.colorImages !== undefined) {
      updateData.colorImages = this.sanitizeColorImages(
        dto.colorImages,
        dto.images !== undefined ? dto.images : product.images,
      );
    }
    if (dto.videos !== undefined) updateData.videos = dto.videos;
    if (dto.basePrice !== undefined) updateData.basePrice = dto.basePrice;
    if (dto.hourlyPrice !== undefined) {
      updateData.hourlyPrice = dto.hourlyPrice ?? undefined;
    }
    if (dto.depositAmount !== undefined)
      updateData.depositAmount = dto.depositAmount;
    if (dto.replacementValue !== undefined) {
      updateData.replacementValue =
        dto.replacementValue !== null ? Math.round(dto.replacementValue) : null;
    }
    if (dto.sizes !== undefined) updateData.sizes = dto.sizes;
    if (dto.colors !== undefined) updateData.colors = dto.colors;
    if (dto.materials !== undefined) updateData.materials = dto.materials;
    if (dto.status !== undefined) updateData.status = dto.status;
    if (dto.style !== undefined) updateData.style = dto.style;
    if (dto.occasions !== undefined) updateData.occasions = dto.occasions;
    if (dto.customTags !== undefined) {
      updateData.customTags = this.buildCustomTags(
        dto.customTags,
        product.customTags || [],
      );
    }

    // Mọi thay đổi về thông tin, hình ảnh, giá thuê hay giá trị bồi hoàn hợp đồng
    // đều bắt buộc phải được Ban Quản trị phê duyệt lại nhằm ngăn ngừa hành vi gian lận.
    if (
      dto.basePrice !== undefined &&
      dto.basePrice !== product.basePrice
    ) {
      const insights = await this.getRentalPriceInsights([product._id]);
      const insight = insights.get(product._id.toString());
      const currentSuggestion = this.buildProviderRentalPriceSuggestion(
        typeof (product as any).toObject === 'function'
          ? (product as any).toObject()
          : product,
        insight?.rentalCount ?? 0,
        insight?.condition ?? null,
      );
      if (
        currentSuggestion.eligible &&
        currentSuggestion.reminderNumber !== null
      ) {
        updateData.rentalPriceReviewedMilestones = [
          ...new Set([
            ...((product as any).rentalPriceReviewedMilestones ?? []).map(
              Number,
            ),
            currentSuggestion.rentalCount,
          ]),
        ];
      }
    }

    // Hiding or showing a product (ACTIVE <-> INACTIVE) with nothing else changed keeps its review
    // result: nothing new for the admin to check. Publishing a draft or any content/price change
    // still goes back to review.
    const visibilityOnly =
      statusChanged &&
      !contentChanged &&
      !priceChanged &&
      !replacementValueChanged &&
      [ProductStatus.Active, ProductStatus.Inactive].includes(product.status as ProductStatus) &&
      [ProductStatus.Active, ProductStatus.Inactive].includes(dto.status as ProductStatus);
    if (!visibilityOnly) {
      updateData.moderationStatus = ProductModerationStatus.PendingReview;
      updateData.moderationReason = null;
      updateData.moderatedAt = null;
      updateData.moderatedBy = null;
    }
    updateData.updatedAt = new Date();

    const updated = await this.productsRepository.update(
      new Types.ObjectId(productId),
      updateData,
      { incrementTaggingRevision: taggingInputChanged },
    );
    if (!updated) {
      throw new NotFoundException('Failed to update product');
    }
    if (priceChanged) {
      await this.recordProductPriceChange(
        product,
        dto.basePrice ?? product.basePrice,
        dto.depositAmount ?? product.depositAmount,
      );
    }
    if (dto.images !== undefined) {
      const removedImages = product.images.filter(
        (image) => !dto.images!.includes(image),
      );
      await Promise.all(
        removedImages.map((image) =>
          this.publicMedia.deleteByUrl(image).catch(() => undefined),
        ),
      );
    }
    if (dto.videos !== undefined) {
      const removedVideos = (product.videos || []).filter(
        (video) => !dto.videos!.includes(video),
      );
      await Promise.all(
        removedVideos.map((video) =>
          this.publicMedia.deleteByUrl(video).catch(() => undefined),
        ),
      );
    }
    if (taggingInputChanged) {
      await this.smartTaggingService.markAssignmentsStale(
        SmartTagEntityType.Product,
        updated._id,
        updated.taggingRevision,
      );
    }
    this.clearPublicFacetsCache();
    return updated;
  }

  async getModerationQueue(
    status = ProductModerationStatus.PendingReview,
  ): Promise<ProductDocument[]> {
    await this.productsRepository.moveLegacyProductsToPendingReview();
    return this.productsRepository.findModerationQueue(status);
  }

  async getEnhancedModerationList(query: QueryModerationProductsDto) {
    await this.productsRepository.moveLegacyProductsToPendingReview();
    return this.productsRepository.findEnhancedModerationList(query);
  }

  async moderateProduct(
    adminId: string,
    productId: string,
    dto: ModerateProductDto,
  ): Promise<ProductDocument> {
    if (!Types.ObjectId.isValid(productId)) {
      throw new NotFoundException('Product not found');
    }

    const id = new Types.ObjectId(productId);
    const product = await this.productsRepository.findModerationItemById(id);
    if (!product) {
      throw new NotFoundException('Product not found');
    }

    const allowedActions = [
      ProductModerationStatus.Approved,
      ProductModerationStatus.Rejected,
      ProductModerationStatus.ChangesRequested,
      ProductModerationStatus.Hidden,
    ];

    if (!allowedActions.includes(dto.action)) {
      throw new BadRequestException('Unsupported moderation action');
    }

    if (
      dto.action === ProductModerationStatus.Approved &&
      product.sizeChartPolicyVersion === 1 &&
      !isSizeChartReady(product.sizeChart, product.sizes)
    ) {
      throw new BadRequestException(
        'Confirm a complete product size chart before publishing this product',
      );
    }

    const expectedStatus =
      dto.action === ProductModerationStatus.Hidden
        ? ProductModerationStatus.Approved
        : ProductModerationStatus.PendingReview;
    if (product.moderationStatus !== expectedStatus) {
      throw new ConflictException(
        'Product moderation state was already changed',
      );
    }
    // A wizard draft carries the default PENDING_REVIEW but was never submitted.
    if (product.status === ProductStatus.Draft) {
      throw new ConflictException('Sản phẩm vẫn là bản nháp, chưa được gửi duyệt');
    }

    const updateData: any = {
      $set: {
        moderationStatus: dto.action,
        moderationReason:
          dto.action === ProductModerationStatus.Rejected ||
          dto.action === ProductModerationStatus.ChangesRequested ||
          dto.action === ProductModerationStatus.Hidden
            ? dto.reason?.trim() || null
            : null,
        moderatedBy: new Types.ObjectId(adminId),
        moderatedAt: new Date(),
        // Reject / request changes / hide keep the current status. They used to set DRAFT,
        // which the startup "activate all drafts" step immediately turned back into ACTIVE;
        // now that wizard drafts stay hidden, DRAFT must only mean "never submitted".
        ...(dto.action === ProductModerationStatus.Approved
          ? { status: ProductStatus.Active }
          : {}),
      },
      $push: {
        moderationHistory: {
          adminId: new Types.ObjectId(adminId),
          action: dto.action,
          reason: dto.reason?.trim() || null,
          createdAt: new Date(),
        },
      },
    };

    if (
      dto.action === ProductModerationStatus.Approved &&
      ((product.customTags?.length ?? 0) > 0 ||
        (dto.approvedCustomTags?.length ?? 0) > 0)
    ) {
      const approvedLabels = new Set(
        (dto.approvedCustomTags ?? [])
          .map((label) => this.normalizeCustomTagLabel(label))
          .filter(Boolean),
      );
      const currentLabels = new Set(
        (product.customTags || []).map((tag: any) => tag.normalizedLabel),
      );
      const hasUnknownLabel = [...approvedLabels].some(
        (label) => !currentLabels.has(label),
      );
      if (hasUnknownLabel) {
        throw new BadRequestException(
          'Approved custom tags must belong to this product',
        );
      }
      updateData.$set.customTags = (product.customTags || []).map(
        (tag: any) => ({
          label: tag.label,
          normalizedLabel: tag.normalizedLabel,
          status: approvedLabels.has(tag.normalizedLabel)
            ? ProductCustomTagStatus.Approved
            : ProductCustomTagStatus.Rejected,
          mappedTagCode: tag.mappedTagCode ?? null,
        }),
      );
    }
    const updated =
      dto.action === ProductModerationStatus.Approved &&
      product.sizeChartPolicyVersion === 1
        ? await this.productsRepository.moderate(
            id,
            updateData,
            expectedStatus,
            {
              version: product.sizeChartVersion,
              sizes: product.sizes,
            },
          )
        : await this.productsRepository.moderate(
            id,
            updateData,
            expectedStatus,
          );

    if (!updated) {
      throw new ConflictException(
        'Product moderation state could not be updated',
      );
    }

    this.clearPublicFacetsCache();
    PhotographersService.clearPublicCache();
    return updated;
  }

  async deleteProduct(
    userId: string,
    productId: string,
  ): Promise<Record<string, unknown>> {
    const productObjectId = new Types.ObjectId(productId);
    const [user, product] = await Promise.all([
      this.usersRepository.findUserById(new Types.ObjectId(userId)),
      this.productsRepository.findById(productObjectId),
    ]);
    if (!user || !user.provider || !user.provider.providerId) {
      throw new BadRequestException('User is not a provider');
    }

    if (!product) {
      throw new NotFoundException('Product not found');
    }

    const productProviderId =
      product.providerId &&
      typeof product.providerId === 'object' &&
      '_id' in product.providerId
        ? (product.providerId as any)._id
        : product.providerId;

    if (productProviderId.toString() !== user.provider.providerId.toString()) {
      throw new BadRequestException('You do not own this product');
    }

    // Check if product belongs to any active booking
    const activeBookingItems = await this.connection
      .db!.collection('booking_items')
      .find({ productId: productObjectId })
      .toArray();

    if (activeBookingItems.length > 0) {
      const bookingIds = activeBookingItems.map((item) => item.bookingId);
      const activeBookings = await this.connection
        .db!.collection('bookings')
        .find({
          _id: { $in: bookingIds },
          status: { $nin: ['CANCELLED', 'RETURNED', 'COMPLETED'] },
        })
        .toArray();

      if (activeBookings.length > 0) {
        throw new BadRequestException(
          'Không thể xóa sản phẩm này vì đang nằm trong một lịch hẹn đặt thuê đang hoạt động.',
        );
      }
    }

    // Cascade: remove this product's inventory items and their reservations so
    // deleting a product (e.g. an abandoned onboarding draft) never leaves
    // orphaned stock behind. Active bookings were already rejected above.
    const inventoryItemModel = this.connection.model('InventoryItem');
    const ownedItems = await inventoryItemModel
      .find({ productId: productObjectId })
      .select({ _id: 1 })
      .lean()
      .exec();
    if (ownedItems.length > 0) {
      const itemIds = ownedItems.map((item: any) => item._id);
      await this.connection
        .model('InventoryReservation')
        .deleteMany({ inventoryItemId: { $in: itemIds } });
      await inventoryItemModel.deleteMany({
        productId: productObjectId,
      });
    }

    await this.productsRepository.delete(productObjectId);

    // Storage cleanup must not keep the delete request open. The product and
    // its inventory are already gone, so media can be reclaimed in background.
    void Promise.all(
      [...product.images, ...(product.videos || [])].map((media) =>
        this.publicMedia.deleteByUrl(media).catch(() => undefined),
      ),
    );
    this.clearPublicFacetsCache();
    return { message: 'Product deleted successfully' };
  }

  private validateProductPricing(params: {
    basePrice: number;
    depositAmount: number;
    hourlyPrice?: number | null;
    replacementValue?: number | null;
  }): void {
    const { basePrice, depositAmount, hourlyPrice, replacementValue } = params;

    if (!Number.isInteger(basePrice) || basePrice <= 0) {
      throw new BadRequestException(
        'Giá thuê ngày phải là số nguyên dương (VNĐ)',
      );
    }

    if (depositAmount >= basePrice) {
      throw new BadRequestException('Giá cọc phải nhỏ hơn giá thuê');
    }

    if (
      !Number.isInteger(depositAmount) ||
      depositAmount < 0 ||
      depositAmount > 5000000 ||
      depositAmount % 1000 !== 0 ||
      (depositAmount > 0 && depositAmount < 20000)
    ) {
      throw new BadRequestException(
        'Tiền đặt cọc phải là 0đ hoặc bội số 1.000đ trong khoảng 20.000đ – 5.000.000đ',
      );
    }

    if (hourlyPrice !== undefined && hourlyPrice !== null) {
      const maxHourly = Math.min(2500000, Math.round(basePrice * 0.25));
      if (
        !Number.isInteger(hourlyPrice) ||
        hourlyPrice < 10000 ||
        hourlyPrice > maxHourly ||
        hourlyPrice % 1000 !== 0
      ) {
        throw new BadRequestException(
          `Giá thuê theo giờ phải là bội số 1.000đ trong khoảng 10.000đ – ${maxHourly.toLocaleString('vi-VN')}đ (tối đa 25% giá ngày)`,
        );
      }
    }

    if (replacementValue !== undefined && replacementValue !== null) {
      if (!Number.isFinite(replacementValue) || replacementValue <= 0) {
        throw new BadRequestException(
          'Giá trị bồi hoàn trang phục phải là số dương lớn hơn 0',
        );
      }
      if (
        !Number.isInteger(replacementValue) ||
        replacementValue < 100000 ||
        replacementValue > 50000000
      ) {
        throw new BadRequestException(
          'Giá trị bồi hoàn trang phục phải là số nguyên từ 100.000đ đến 50.000.000đ',
        );
      }
      if (replacementValue < basePrice || replacementValue < depositAmount) {
        throw new BadRequestException(
          'Giá trị bồi hoàn trang phục phải lớn hơn hoặc bằng giá thuê và tiền đặt cọc',
        );
      }
    }
  }

  private async attachPublicBadges(products: any[]): Promise<any[]> {
    const badgesByProductId =
      await this.smartTagPublicProjectionService.projectProductBadges(products);
    return products.map((product) => {
      const plain =
        typeof product.toObject === 'function' ? product.toObject() : product;
      return {
        ...plain,
        badges: badgesByProductId.get(product._id.toString()) || [],
      };
    });
  }
}
