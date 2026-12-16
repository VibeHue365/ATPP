/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-call */

/* eslint-disable @typescript-eslint/no-unsafe-argument */

import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Review, CustomerReview } from '../schemas/review.schema';
import { Booking, BookingStatus, BookingType } from '../../bookings/schemas/booking.schema';
import { BookingItem } from '../../bookings/schemas/booking-item.schema';
import { Product } from '../../products/schemas/product.schema';
import { PhotographyPackage } from '../../products/schemas/photography-package.schema';
import { ComboPromotion } from '../../products/schemas/combo-promotion.schema';
import { Provider } from '../../providers/schemas/provider.schema';
import { NotificationsService } from '../../notifications/notifications.service';
import { NotificationType } from '../../notifications/schemas/notification.schema';

export interface CreateReviewInput {
  bookingId: string;
  bookingItemId: string;
  rating: number;
  comment?: string;
  images?: string[];
  productId?: string;
  photographyPackageId?: string;
  comboPromotionId?: string;
  isCombo?: boolean;
}

export interface RateCustomerInput {
  bookingId: string;
  rating: number;
  comment?: string;
}

export interface ReviewStatsResult {
  averageRating: number;
  totalReviews: number;
  starsBreakdown: { 5: number; 4: number; 3: number; 2: number; 1: number };
  reviews: Review[];
}

export interface TrustScoreResult {
  customerId: Types.ObjectId;
  averageRating: number;
  totalReviews: number;
  reviews: CustomerReview[];
}

export interface CustomerWrittenReviewItem {
  _id: string;
  bookingId: string;
  bookingCode: string;
  bookingItemId: string;
  providerId: string;
  providerName: string;
  itemType: string;
  itemName: string;
  itemImage: string | null;
  targetId: string | null;
  rating: number;
  comment: string;
  images: string[];
  reply: string | null;
  repliedAt: Date | null;
  isHidden: boolean;
  createdAt: Date | null;
}

@Injectable()
export class ReviewsService {
  constructor(
    @InjectModel(Review.name) private readonly reviewModel: Model<Review>,
    @InjectModel(CustomerReview.name)
    private readonly customerReviewModel: Model<CustomerReview>,
    @InjectModel(Booking.name) private readonly bookingModel: Model<Booking>,
    @InjectModel(BookingItem.name)
    private readonly bookingItemModel: Model<BookingItem>,
    @InjectModel(Product.name) private readonly productModel: Model<Product>,
    @InjectModel(PhotographyPackage.name)
    private readonly photoPackageModel: Model<PhotographyPackage>,
    @InjectModel(Provider.name) private readonly providerModel: Model<Provider>,
    private readonly notificationsService: NotificationsService,
    @Optional()
    @InjectModel(ComboPromotion.name)
    private readonly comboPromotionModel?: Model<ComboPromotion>,
  ) {}

  async createReview(
    customerIdStr: string,
    dto: CreateReviewInput,
  ): Promise<Review> {
    const customerId = new Types.ObjectId(customerIdStr);
    const bookingId = new Types.ObjectId(dto.bookingId);
    const bookingItemId = new Types.ObjectId(dto.bookingItemId);

    const existingReview = await this.reviewModel.findOne({ bookingItemId });
    if (existingReview) {
      throw new BadRequestException(
        'Quý khách đã gửi đánh giá cho sản phẩm này của đơn hàng rồi.',
      );
    }

    const booking = await this.bookingModel.findById(bookingId);
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }

    // Verify booking belongs to this customer
    const bookingCustomerId =
      (booking.customerId as any)?._id || booking.customerId;
    if (bookingCustomerId.toString() !== customerIdStr) {
      throw new BadRequestException(
        'Bạn không có quyền đánh giá đơn hàng này.',
      );
    }

    // Allow review when booking is COMPLETED or RETURNED
    if (
      booking.status !== BookingStatus.Completed &&
      booking.status !== BookingStatus.Returned
    ) {
      throw new BadRequestException(
        'Chỉ có thể đánh giá sau khi đơn hàng được hoàn thành hoặc đã trả đồ. Đơn hàng hiện tại chưa ở trạng thái hoàn tất.',
      );
    }

    // Determine the provider
    let providerId = booking.providerIds?.[0];
    if (!providerId) {
      const bItem = await this.bookingItemModel.findById(bookingItemId);
      if (bItem?.providerId) {
        providerId = bItem.providerId;
      }
    }
    if (!providerId) {
      throw new BadRequestException('Booking has no provider associated');
    }

    const bItem = await this.bookingItemModel.findById(bookingItemId);
    const isComboBooking =
      booking.bookingType === BookingType.Combo ||
      Boolean(dto.isCombo) ||
      Boolean(dto.comboPromotionId) ||
      Boolean(bItem?.comboPromotionId) ||
      Boolean((booking as any)?.comboPromotionId);

    let targetComboId: Types.ObjectId | null = null;
    if (isComboBooking) {
      const rawComboId =
        dto.comboPromotionId ||
        bItem?.comboPromotionId?.toString() ||
        (booking as any)?.comboPromotionId?.toString();
      if (rawComboId && Types.ObjectId.isValid(rawComboId)) {
        targetComboId = new Types.ObjectId(rawComboId);
      } else {
        const bookingItems = await this.bookingItemModel
          .find({ bookingId })
          .select('productId photographyPackageId')
          .lean();
        const productIds = bookingItems
          .map((item) => item.productId)
          .filter(Boolean);
        const packageIds = bookingItems
          .map((item) => item.photographyPackageId)
          .filter(Boolean);
        if (productIds.length > 0 && packageIds.length > 0 && this.comboPromotionModel) {
          const matchedCombo = await this.comboPromotionModel
            .findOne({
              providerId: new Types.ObjectId(String(providerId)),
              productId: { $in: productIds },
              photographyPackageId: { $in: packageIds },
            } as any)
            .sort({ status: 1, createdAt: -1 })
            .select('_id')
            .lean();
          if (matchedCombo?._id) {
            targetComboId = new Types.ObjectId(String(matchedCombo._id));
          }
        }
      }
    }

    let targetProductId =
      !isComboBooking && dto.productId && Types.ObjectId.isValid(dto.productId)
        ? new Types.ObjectId(dto.productId)
        : null;
    let targetPkgId =
      !isComboBooking &&
      dto.photographyPackageId &&
      Types.ObjectId.isValid(dto.photographyPackageId)
        ? new Types.ObjectId(dto.photographyPackageId)
        : null;
    if (!isComboBooking && !targetProductId && !targetPkgId) {
      if (bItem?.productId) targetProductId = bItem.productId;
      if (bItem?.photographyPackageId) targetPkgId = bItem.photographyPackageId;
    }

    const reviewTargetType: 'PRODUCT' | 'PHOTOGRAPHY_PACKAGE' | 'COMBO' | null =
      isComboBooking
        ? 'COMBO'
        : targetProductId
          ? 'PRODUCT'
          : targetPkgId
            ? 'PHOTOGRAPHY_PACKAGE'
            : null;

    let review: Review;
    try {
      review = await this.reviewModel.create({
        bookingId,
        bookingItemId,
        customerId,
        providerId,
        comboPromotionId: targetComboId,
        reviewTargetType,
        rating: dto.rating,
        comment: dto.comment || '',
        images: dto.images || [],
      });
    } catch (err: any) {
      if (err?.code === 11000) {
        throw new BadRequestException(
          'Quý khách đã gửi đánh giá cho sản phẩm này của đơn hàng rồi.',
        );
      }
      throw err;
    }

    if (isComboBooking) {
      await this.bookingItemModel.updateMany(
        { bookingId },
        {
          $set: {
            isReviewed: true,
            ...(targetComboId ? { comboPromotionId: targetComboId } : {}),
          },
        },
      );
      await this.bookingModel.updateOne(
        { _id: bookingId },
        {
          $set: {
            'items.$[].isReviewed': true,
            ...(targetComboId ? { comboPromotionId: targetComboId } : {}),
          },
        },
      );
    } else {
      await this.bookingItemModel.findByIdAndUpdate(bookingItemId, {
        isReviewed: true,
      });
      await this.bookingModel.updateOne(
        { _id: bookingId, 'items._id': bookingItemId },
        { $set: { 'items.$.isReviewed': true } },
      );
    }

    // Recalculate ratings
    await this.updateProviderRating(providerId);
    if (isComboBooking) {
      if (targetComboId) {
        await this.updateComboRating(targetComboId);
      }
    } else if (targetProductId) {
      await this.updateProductRating(targetProductId);
    } else if (targetPkgId) {
      await this.updatePhotoPackageRating(targetPkgId);
    }

    return review;
  }

  async replyToReview(
    userIdStr: string,
    reviewIdStr: string,
    reply: string,
  ): Promise<Review> {
    const userId = new Types.ObjectId(userIdStr);
    const reviewId = new Types.ObjectId(reviewIdStr);

    const provider = await this.providerModel.findOne({ userId });
    if (!provider) {
      throw new NotFoundException('Provider profile not found');
    }

    const review = await this.reviewModel.findOne({
      _id: reviewId,
      providerId: provider._id,
    });
    if (!review) {
      throw new NotFoundException('Review not found or unauthorized');
    }

    review.reply = reply;
    review.repliedAt = new Date();
    await review.save();

    return review;
  }

  async reportReview(
    reviewIdStr: string,
    reason: string,
    reporterIdStr?: string,
  ): Promise<Review> {
    const reviewId = new Types.ObjectId(reviewIdStr);
    const review = await this.reviewModel.findById(reviewId);
    if (!review) {
      throw new NotFoundException('Review not found');
    }

    if (review.isReported && review.reportStatus === 'PENDING') {
      throw new ConflictException('Đánh giá này đang có báo cáo chờ xử lý.');
    }

    review.isReported = true;
    review.reportReason = reason;
    review.reportStatus = 'PENDING';
    review.reportedAt = new Date();
    if (reporterIdStr && Types.ObjectId.isValid(reporterIdStr)) {
      review.reporterId = new Types.ObjectId(reporterIdStr);
    }
    await review.save();

    return review;
  }

  async getReviewStats(userIdStr: string): Promise<ReviewStatsResult> {
    const userId = new Types.ObjectId(userIdStr);
    const provider = await this.providerModel.findOne({ userId });
    if (!provider) {
      throw new NotFoundException('Provider profile not found');
    }

    const reviews = await this.reviewModel.find({
      providerId: provider._id,
      isHidden: { $ne: true },
    });
    const totalReviews = reviews.length;
    const averageRating =
      totalReviews > 0
        ? Math.round(
            (reviews.reduce((acc, r) => acc + r.rating, 0) / totalReviews) * 10,
          ) / 10
        : 0;

    const starsBreakdown = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    reviews.forEach((r) => {
      const star = Math.floor(r.rating) as 5 | 4 | 3 | 2 | 1;
      if (starsBreakdown[star] !== undefined) {
        starsBreakdown[star]++;
      }
    });

    return {
      averageRating,
      totalReviews,
      starsBreakdown,
      reviews,
    };
  }

  async getMyReviews(userIdStr: string): Promise<CustomerWrittenReviewItem[]> {
    if (!Types.ObjectId.isValid(userIdStr)) {
      return [];
    }
    const customerId = new Types.ObjectId(userIdStr);
    const reviews = await this.reviewModel
      .find({ customerId })
      .populate('bookingId', 'bookingCode bookingType status createdAt comboPromotionId')
      .populate('providerId', 'businessName brandName media')
      .populate('comboPromotionId', 'name image images')
      .populate({
        path: 'bookingItemId',
        select:
          'itemType productId photographyPackageId packageSnapshot shootDate rentalFrom rentalTo comboPromotionId',
        populate: [
          { path: 'productId', select: 'name images' },
          { path: 'photographyPackageId', select: 'name images coverImage' },
          { path: 'comboPromotionId', select: 'name image images' },
        ],
      })
      .sort({ createdAt: -1 })
      .lean();

    return reviews.map((review: any) => {
      const booking =
        review.bookingId && typeof review.bookingId === 'object'
          ? review.bookingId
          : null;
      const provider =
        review.providerId && typeof review.providerId === 'object'
          ? review.providerId
          : null;
      const item =
        review.bookingItemId && typeof review.bookingItemId === 'object'
          ? review.bookingItemId
          : null;
      const product =
        item?.productId && typeof item.productId === 'object'
          ? item.productId
          : null;
      const pkg =
        item?.photographyPackageId &&
        typeof item.photographyPackageId === 'object'
          ? item.photographyPackageId
          : null;
      const combo =
        (review.comboPromotionId && typeof review.comboPromotionId === 'object'
          ? review.comboPromotionId
          : null) ||
        (item?.comboPromotionId && typeof item.comboPromotionId === 'object'
          ? item.comboPromotionId
          : null);
      const isComboReview =
        review.reviewTargetType === 'COMBO' ||
        Boolean(combo) ||
        booking?.bookingType === BookingType.Combo;

      const bookingIdStr = String(booking?._id || review.bookingId || '');
      const bookingItemIdStr = String(item?._id || review.bookingItemId || '');
      const providerIdStr = String(provider?._id || review.providerId || '');
      const itemType = isComboReview
        ? 'COMBO'
        : item?.itemType ||
          (pkg ? 'PHOTOGRAPHY_PACKAGE' : product ? 'PRODUCT' : 'SERVICE');
      const itemName = isComboReview
        ? combo?.name || 'Combo trọn gói'
        : product?.name ||
          pkg?.name ||
          item?.packageSnapshot?.name ||
          (itemType === 'PHOTOGRAPHY_PACKAGE'
            ? 'Gói chụp ảnh nghệ thuật'
            : 'Trang phục áo dài');
      const itemImage = isComboReview
        ? combo?.image ||
          combo?.images?.[0] ||
          product?.images?.[0] ||
          pkg?.coverImage ||
          pkg?.images?.[0] ||
          provider?.media?.coverUrl ||
          provider?.media?.logoUrl ||
          null
        : product?.images?.[0] ||
          pkg?.coverImage ||
          pkg?.images?.[0] ||
          provider?.media?.coverUrl ||
          provider?.media?.logoUrl ||
          null;
      const targetId = isComboReview
        ? combo?._id
          ? String(combo._id)
          : null
        : product?._id
          ? String(product._id)
          : pkg?._id
            ? String(pkg._id)
            : null;

      return {
        _id: String(review._id),
        bookingId: bookingIdStr,
        bookingCode:
          booking?.bookingCode ||
          (bookingIdStr ? bookingIdStr.slice(-6).toUpperCase() : 'N/A'),
        bookingItemId: bookingItemIdStr,
        providerId: providerIdStr,
        providerName:
          provider?.businessName || provider?.brandName || 'Đối tác TàGo',
        itemType,
        itemName,
        itemImage,
        targetId,
        rating: Number(review.rating) || 0,
        comment: review.comment || '',
        images: Array.isArray(review.images) ? review.images : [],
        reply: review.reply || null,
        repliedAt: review.repliedAt || null,
        isHidden: Boolean(review.isHidden),
        createdAt: review.createdAt || null,
      };
    });
  }

  async getReviewsForProvider(providerIdStr: string): Promise<Review[]> {
    return this.reviewModel
      .find({ providerId: new Types.ObjectId(providerIdStr) })
      .populate('customerId', 'profile.fullName profile.avatarUrl')
      .sort({ createdAt: -1 });
  }

  async getReviewsForItem(itemIdStr: string): Promise<Review[]> {
    if (!Types.ObjectId.isValid(itemIdStr)) {
      return [];
    }
    const itemId = new Types.ObjectId(itemIdStr);

    // If itemId is actually a ComboPromotion, return its combo reviews
    const isCombo = this.comboPromotionModel
      ? await this.comboPromotionModel.exists({ _id: itemId })
      : null;
    if (isCombo) {
      return this.getReviewsForCombo(itemIdStr);
    }

    // Find all non-combo BookingItem IDs referencing this productId or photographyPackageId
    const bookingItems = await this.bookingItemModel
      .find({
        $or: [{ productId: itemId }, { photographyPackageId: itemId }],
        comboPromotionId: null,
      })
      .populate('bookingId', 'bookingType')
      .select('_id bookingId');

    const bookingItemIds = bookingItems
      .filter((item: any) => item?.bookingId?.bookingType !== BookingType.Combo)
      .map((item) => item._id);

    if (bookingItemIds.length === 0) {
      return [];
    }

    return this.reviewModel
      .find({
        bookingItemId: { $in: bookingItemIds },
        comboPromotionId: null,
        reviewTargetType: { $ne: 'COMBO' },
        isHidden: { $ne: true },
      })
      .populate('customerId', 'profile.fullName profile.avatarUrl')
      .sort({ createdAt: -1 });
  }

  async getReviewsForCombo(comboIdStr: string): Promise<Review[]> {
    if (!Types.ObjectId.isValid(comboIdStr)) {
      return [];
    }
    const comboId = new Types.ObjectId(comboIdStr);
    const directReviews = await this.reviewModel
      .find({
        comboPromotionId: comboId,
        isHidden: { $ne: true },
      })
      .populate('customerId', 'profile.fullName profile.avatarUrl')
      .sort({ createdAt: -1 });

    // Fallback for historical combo bookings where comboPromotionId wasn't saved on Review
    const combo = this.comboPromotionModel
      ? await this.comboPromotionModel
          .findById(comboId)
          .select('providerId productId photographyPackageId')
          .lean()
      : null;
    if (!combo) {
      return directReviews;
    }

    const comboBookings = await this.bookingModel
      .find({
        bookingType: BookingType.Combo,
        providerIds: combo.providerId,
        $or: [{ comboPromotionId: comboId }, { comboPromotionId: null }],
      })
      .select('_id')
      .lean();
    if (comboBookings.length === 0) {
      return directReviews;
    }

    const bookingIds = comboBookings.map((b) => b._id);
    const matchingItems = await this.bookingItemModel
      .find({
        bookingId: { $in: bookingIds },
        $or: [
          { productId: combo.productId },
          { photographyPackageId: combo.photographyPackageId },
        ],
      })
      .select('bookingId')
      .lean();

    const matchedBookingIds = Array.from(
      new Set(matchingItems.map((i) => String(i.bookingId))),
    ).map((id) => new Types.ObjectId(id));

    if (matchedBookingIds.length === 0) {
      return directReviews;
    }

    const fallbackReviews = await this.reviewModel
      .find({
        bookingId: { $in: matchedBookingIds },
        comboPromotionId: null,
        isHidden: { $ne: true },
      })
      .populate('customerId', 'profile.fullName profile.avatarUrl')
      .sort({ createdAt: -1 });

    if (fallbackReviews.length === 0) {
      return directReviews;
    }

    const seenIds = new Set(directReviews.map((r) => String(r._id)));
    const merged = [...directReviews];
    for (const r of fallbackReviews) {
      if (!seenIds.has(String(r._id))) {
        merged.push(r);
        seenIds.add(String(r._id));
      }
    }
    return merged.sort(
      (a: any, b: any) =>
        new Date(b.createdAt || 0).getTime() -
        new Date(a.createdAt || 0).getTime(),
    );
  }

  // TWO WAY REVIEW
  async rateCustomer(
    userIdStr: string,
    dto: RateCustomerInput,
  ): Promise<CustomerReview> {
    const userId = new Types.ObjectId(userIdStr);
    const provider = await this.providerModel.findOne({ userId });
    if (!provider) {
      throw new NotFoundException('Provider profile not found');
    }

    const bookingId = new Types.ObjectId(dto.bookingId);
    const booking = await this.bookingModel.findById(bookingId);
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }

    // Kiểm tra đã đánh giá khách hàng cho đơn hàng này chưa (chỉ cho phép 1 lần)
    const existingReview = await this.customerReviewModel.findOne({
      bookingId,
      providerId: provider._id,
    });
    if (existingReview) {
      throw new BadRequestException(
        'Đã gửi đánh giá cho khách hàng của đơn hàng này rồi.',
      );
    }

    return this.customerReviewModel.create({
      bookingId,
      customerId: booking.customerId,
      providerId: provider._id,
      rating: dto.rating,
      comment: dto.comment || '',
    });
  }

  async getCustomerReceivedReviews(
    customerIdStr: string,
  ): Promise<CustomerReview[]> {
    if (!Types.ObjectId.isValid(customerIdStr)) {
      return [];
    }
    const customerId = new Types.ObjectId(customerIdStr);
    return this.customerReviewModel
      .find({
        customerId,
        isHidden: { $ne: true },
      })
      .populate('providerId', 'businessName brandName media partnerCode')
      .populate('bookingId', 'bookingCode bookingType createdAt')
      .sort({ createdAt: -1 })
      .lean();
  }

  async reportCustomerReview(
    customerIdStr: string,
    reviewIdStr: string,
    dto: { reason: string; reasonType?: string; description?: string },
  ): Promise<CustomerReview> {
    if (!Types.ObjectId.isValid(reviewIdStr)) {
      throw new BadRequestException('Invalid review id');
    }
    const customerId = new Types.ObjectId(customerIdStr);
    const reviewId = new Types.ObjectId(reviewIdStr);
    const review = await this.customerReviewModel.findOne({
      _id: reviewId,
      customerId,
    });
    if (!review) {
      throw new NotFoundException('Không tìm thấy đánh giá để tố cáo');
    }
    if (review.isReported) {
      throw new BadRequestException('Đánh giá này đã được gửi tố cáo trước đó.');
    }

    const now = new Date();
    review.isReported = true;
    review.reportReason = dto.reason?.trim() || 'Đánh giá không hợp lý';
    review.reportReasonType = dto.reasonType?.trim() || 'UNFAIR_CUSTOMER_REVIEW';
    review.reportDescription = dto.description?.trim() || dto.reason?.trim() || '';
    review.reportedAt = now;
    review.reportStatus = 'PENDING';
    review.reportCode = `BRC-${review._id.toString().slice(-5).toUpperCase()}`;
    review.reporterId = customerId;
    review.reporterCode = `#KH${customerIdStr.slice(-6).toUpperCase()}`;
    if (!review.historyTimeline) review.historyTimeline = [];
    review.historyTimeline.push({
      timestamp: now,
      title: 'Khách hàng gửi tố cáo đánh giá từ đối tác',
      description: review.reportDescription || review.reportReason,
    });
    await review.save();
    return review;
  }

  async getCustomerTrustScore(
    customerIdStr: string,
  ): Promise<TrustScoreResult> {
    const customerId = new Types.ObjectId(customerIdStr);
    const query = this.customerReviewModel.find({
      customerId,
      isHidden: { $ne: true },
    });
    const reviews: CustomerReview[] =
      typeof (query as any)?.populate === 'function'
        ? await (query as any)
            .populate('providerId', 'businessName brandName media partnerCode')
            .populate('bookingId', 'bookingCode bookingType createdAt')
            .sort({ createdAt: -1 })
        : await query;
    const total = reviews.length;
    const average =
      total > 0
        ? Math.round(
            (reviews.reduce((acc, r) => acc + r.rating, 0) / total) * 10,
          ) / 10
        : 5.0; // Default trust rating score

    return {
      customerId,
      averageRating: average,
      totalReviews: total,
      reviews,
    };
  }

  private async updateProviderRating(
    providerId: Types.ObjectId,
  ): Promise<void> {
    const reviews = await this.reviewModel.find({ providerId });
    const total = reviews.length;
    const average =
      total > 0 ? reviews.reduce((acc, r) => acc + r.rating, 0) / total : 0;

    await this.providerModel.updateOne(
      { _id: providerId },
      {
        $set: {
          'rating.averageRating': Math.round(average * 10) / 10,
          'rating.totalReviews': total,
        },
      },
    );
  }

  private async updateProductRating(productId: Types.ObjectId): Promise<void> {
    const bookingItems = await this.bookingItemModel
      .find({ productId, comboPromotionId: null })
      .populate('bookingId', 'bookingType')
      .select('_id bookingId');
    const bookingItemIds = bookingItems
      .filter((item: any) => item?.bookingId?.bookingType !== BookingType.Combo)
      .map((item) => item._id);
    if (bookingItemIds.length === 0) {
      await this.productModel.updateOne(
        { _id: productId },
        {
          $set: {
            'rating.averageRating': 0,
            'rating.totalReviews': 0,
          },
        },
      );
      return;
    }

    const reviews = await this.reviewModel.find({
      bookingItemId: { $in: bookingItemIds },
      comboPromotionId: null,
      reviewTargetType: { $ne: 'COMBO' },
      isHidden: { $ne: true },
    });
    const total = reviews.length;
    const average =
      total > 0 ? reviews.reduce((acc, r) => acc + r.rating, 0) / total : 0;

    await this.productModel.updateOne(
      { _id: productId },
      {
        $set: {
          'rating.averageRating': Math.round(average * 10) / 10,
          'rating.totalReviews': total,
        },
      },
    );
  }

  /**
   * Kiểm tra nhanh: user hiện tại có thể review sản phẩm này không?
   * Trả về: { canReview, hasCompletedBooking, alreadyReviewed, bookingId, bookingItemId }
   */
  async getMyReviewStatus(
    customerIdStr: string,
    productId: string,
  ): Promise<Record<string, any>> {
    const customerId = new Types.ObjectId(customerIdStr);
    const prodId = new Types.ObjectId(productId);

    // Tìm tất cả booking COMPLETED hoặc RETURNED của customer
    const completedBookings = await this.bookingModel
      .find({
        customerId,
        status: { $in: [BookingStatus.Completed, BookingStatus.Returned] },
      })
      .select('_id providerIds');

    if (completedBookings.length === 0) {
      return {
        canReview: false,
        hasCompletedBooking: false,
        alreadyReviewed: false,
      };
    }

    const completedBookingIds = completedBookings.map((b) => b._id);

    // Tìm booking items chứa sản phẩm này trong các đơn COMPLETED
    const matchingItems = await this.bookingItemModel
      .find({
        bookingId: { $in: completedBookingIds },
        productId: prodId,
      })
      .select('_id bookingId isReviewed');

    if (matchingItems.length === 0) {
      return {
        canReview: false,
        hasCompletedBooking: false,
        alreadyReviewed: false,
      };
    }

    // Tìm item chưa được review
    const unreviewedItem = matchingItems.find((item) => !item.isReviewed);

    if (!unreviewedItem) {
      return {
        canReview: false,
        hasCompletedBooking: true,
        alreadyReviewed: true,
      };
    }

    return {
      canReview: true,
      hasCompletedBooking: true,
      alreadyReviewed: false,
      bookingId: unreviewedItem.bookingId.toString(),
      bookingItemId: unreviewedItem._id.toString(),
    };
  }

  private async updatePhotoPackageRating(
    packageId: Types.ObjectId,
  ): Promise<void> {
    const bookingItems = await this.bookingItemModel
      .find({ photographyPackageId: packageId, comboPromotionId: null })
      .populate('bookingId', 'bookingType')
      .select('_id bookingId');
    const bookingItemIds = bookingItems
      .filter((item: any) => item?.bookingId?.bookingType !== BookingType.Combo)
      .map((item) => item._id);
    if (bookingItemIds.length === 0) {
      await this.photoPackageModel.updateOne(
        { _id: packageId },
        {
          $set: {
            'rating.averageRating': 0,
            'rating.totalReviews': 0,
          },
        },
      );
      return;
    }

    const reviews = await this.reviewModel.find({
      bookingItemId: { $in: bookingItemIds },
      comboPromotionId: null,
      reviewTargetType: { $ne: 'COMBO' },
      isHidden: { $ne: true },
    });
    const total = reviews.length;
    const average =
      total > 0 ? reviews.reduce((acc, r) => acc + r.rating, 0) / total : 0;

    await this.photoPackageModel.updateOne(
      { _id: packageId },
      {
        $set: {
          'rating.averageRating': Math.round(average * 10) / 10,
          'rating.totalReviews': total,
        },
      },
    );
  }

  private async updateComboRating(comboId: Types.ObjectId): Promise<void> {
    if (!this.comboPromotionModel) return;
    const reviews = await this.getReviewsForCombo(comboId.toString());
    const total = reviews.length;
    const average =
      total > 0 ? reviews.reduce((acc, r) => acc + r.rating, 0) / total : 0;

    await this.comboPromotionModel.updateOne(
      { _id: comboId },
      {
        $set: {
          'rating.averageRating': Math.round(average * 10) / 10,
          'rating.totalReviews': total,
        },
      },
    );
  }

  async getReportedReviewsForAdmin(): Promise<any> {
    const serviceReviews = await this.reviewModel
      .find({ isReported: true })
      .populate('customerId', 'profile.fullName auth.email profile.avatarUrl')
      .populate(
        'providerId',
        'businessName partnerCode media.logoUrl media.coverUrl profile.avatarUrl',
      )
      .populate('bookingId', 'bookingCode createdAt customerId')
      .populate({
        path: 'bookingItemId',
        select: 'name coverImage productId photographyPackageId',
        populate: [
          { path: 'productId', select: 'name coverImage images media' },
          {
            path: 'photographyPackageId',
            select: 'name coverImage coverImageUrl images media',
          },
        ],
      })
      .sort({ reportedAt: -1, createdAt: -1 })
      .exec();

    const customerReviews =
      typeof this.customerReviewModel?.find === 'function'
        ? await this.customerReviewModel
            .find({ isReported: true })
            .populate(
              'customerId',
              'profile.fullName auth.email profile.avatarUrl',
            )
            .populate(
              'providerId',
              'businessName partnerCode media.logoUrl media.coverUrl profile.avatarUrl',
            )
            .populate('bookingId', 'bookingCode createdAt customerId')
            .sort({ reportedAt: -1, createdAt: -1 })
            .lean()
            .exec()
        : [];

    const mappedCustomerReviews = (customerReviews || []).map((cr: any) => ({
      ...cr,
      reviewKind: 'CUSTOMER_REVIEW',
      reporterName:
        cr.reporterName ||
        cr.customerId?.profile?.fullName ||
        cr.customerId?.auth?.email ||
        'Khách hàng',
      reportReasonType: cr.reportReasonType || 'UNFAIR_CUSTOMER_REVIEW',
    }));

    const reviews = [...serviceReviews, ...mappedCustomerReviews].sort(
      (a: any, b: any) =>
        new Date(b.reportedAt || b.createdAt || 0).getTime() -
        new Date(a.reportedAt || a.createdAt || 0).getTime(),
    );

    const total = reviews.length;
    const pending = reviews.filter(
      (r: any) => !r.reportStatus || r.reportStatus === 'PENDING',
    ).length;
    const underReview = reviews.filter(
      (r: any) => r.reportStatus === 'UNDER_REVIEW',
    ).length;
    const resolved = reviews.filter(
      (r: any) => r.reportStatus === 'RESOLVED' || r.reportStatus === 'DISMISSED',
    ).length;
    const hidden = reviews.filter((r: any) => r.isHidden === true).length;

    return {
      metrics: {
        total,
        pending,
        underReview,
        resolved,
        hidden,
      },
      reviews,
    };
  }

  async handleReportedReview(
    reviewIdStr: string,
    action: 'DELETE' | 'DISMISS' | 'HIDE' | 'UNDER_REVIEW' | 'CONFIRM',
    reason?: string,
  ): Promise<{ success: boolean; review: any }> {
    const reviewId = new Types.ObjectId(reviewIdStr);
    const review = await this.reviewModel
      .findById(reviewId)
      .populate('customerId')
      .populate('providerId')
      .populate('bookingId');

    if (!review && typeof this.customerReviewModel?.findById === 'function') {
      const custReview = await this.customerReviewModel
        .findById(reviewId)
        .populate('customerId')
        .populate('providerId')
        .populate('bookingId');
      if (custReview) {
        return this.handleReportedCustomerReview(custReview, action, reason);
      }
    }

    if (!review) {
      throw new NotFoundException('Không tìm thấy đánh giá');
    }

    const customer = review.customerId as any;
    const provider = review.providerId as any;
    const booking = review.bookingId as any;

    const bookingCode =
      booking?.bookingCode ||
      booking?._id?.toString()?.slice(-6)?.toUpperCase() ||
      'N/A';

    let providerUserIdStr = '';
    if (provider) {
      providerUserIdStr = provider.userId?.toString();
    }

    if (!review.historyTimeline) {
      review.historyTimeline = [];
    }

    const effectiveReason =
      reason?.trim() || 'Xử lý bởi quản trị viên hệ thống';

    if (action === 'DELETE' || action === 'HIDE' || action === 'CONFIRM') {
      review.isHidden = true;
      review.reportStatus = 'RESOLVED';
      review.historyTimeline.push({
        timestamp: new Date(),
        title:
          action === 'CONFIRM'
            ? 'Admin xác nhận vi phạm'
            : 'Admin đã ẩn/gỡ đánh giá',
        description: effectiveReason,
      });
      await review.save();

      // Recalculate average ratings
      await this.updateProviderRating(review.providerId);

      // Send Notifications
      if (customer && customer._id) {
        await this.notificationsService.createNotification(
          customer._id.toString(),
          'Đánh giá của bạn đã bị ẩn do vi phạm tiêu chuẩn',
          `Đơn thuê #${bookingCode}: Đánh giá của bạn đã bị ẩn bởi quản trị viên hệ thống. Lý do: ${effectiveReason}`,
          NotificationType.System,
          { reviewId: reviewIdStr, bookingId: review.bookingId?.toString() },
        );
      }

      if (providerUserIdStr) {
        await this.notificationsService.createNotification(
          providerUserIdStr,
          'Báo cáo vi phạm đánh giá đã được xử lý',
          `Đơn thuê #${bookingCode}: Báo cáo của bạn về đánh giá vi phạm đã được Admin chấp nhận. Đánh giá đã bị ẩn. Lý do: ${effectiveReason}`,
          NotificationType.System,
          { bookingId: review.bookingId?.toString() },
        );
      }
    } else if (action === 'DISMISS') {
      review.reportStatus = 'RESOLVED';
      review.isHidden = false;
      review.historyTimeline.push({
        timestamp: new Date(),
        title: 'Admin bỏ qua báo cáo',
        description:
          effectiveReason ||
          'Báo cáo không vi phạm tiêu chuẩn, giữ nguyên đánh giá.',
      });
      await review.save();

      if (providerUserIdStr) {
        await this.notificationsService.createNotification(
          providerUserIdStr,
          'Kết quả kiểm duyệt báo cáo đánh giá',
          `Đơn thuê #${bookingCode}: Báo cáo của bạn đã được kiểm duyệt. Đánh giá được xác nhận hợp lệ và tiếp tục hiển thị. Lý do: ${effectiveReason}`,
          NotificationType.System,
          { reviewId: reviewIdStr, bookingId: review.bookingId?.toString() },
        );
      }
    } else if (action === 'UNDER_REVIEW') {
      review.reportStatus = 'UNDER_REVIEW';
      review.historyTimeline.push({
        timestamp: new Date(),
        title: 'Admin chuyển sang trạng thái đang xem xét',
        description:
          effectiveReason ||
          'Đang tiến hành đối soát và xác minh nội dung báo cáo.',
      });
      await review.save();
    }

    return { success: true, review };
  }

  private async handleReportedCustomerReview(
    custReview: any,
    action: 'DELETE' | 'DISMISS' | 'HIDE' | 'UNDER_REVIEW' | 'CONFIRM',
    reason?: string,
  ): Promise<{ success: boolean; review: any }> {
    const customer = custReview.customerId as any;
    const provider = custReview.providerId as any;
    const booking = custReview.bookingId as any;
    const bookingCode =
      booking?.bookingCode ||
      booking?._id?.toString()?.slice(-6)?.toUpperCase() ||
      'N/A';
    const providerUserIdStr = provider?.userId?.toString() || '';
    const effectiveReason =
      reason?.trim() || 'Xử lý bởi quản trị viên hệ thống';

    if (!custReview.historyTimeline) {
      custReview.historyTimeline = [];
    }

    if (action === 'DELETE' || action === 'HIDE' || action === 'CONFIRM') {
      custReview.isHidden = true;
      custReview.reportStatus = 'RESOLVED';
      custReview.historyTimeline.push({
        timestamp: new Date(),
        title:
          action === 'CONFIRM'
            ? 'Admin xác nhận đánh giá đối tác vi phạm'
            : 'Admin đã ẩn/gỡ đánh giá từ đối tác',
        description: effectiveReason,
      });
      await custReview.save();

      if (customer?._id && this.notificationsService) {
        await this.notificationsService
          .createNotification(
            customer._id.toString(),
            'Tố cáo đánh giá đối tác đã được chấp nhận',
            `Đơn #${bookingCode}: Đánh giá từ đối tác đã được Admin ẩn khỏi hồ sơ tín nhiệm của bạn. Lý do: ${effectiveReason}`,
            NotificationType.System,
            { reviewId: custReview._id.toString(), bookingId: booking?._id?.toString() },
          )
          .catch(() => undefined);
      }
      if (providerUserIdStr && this.notificationsService) {
        await this.notificationsService
          .createNotification(
            providerUserIdStr,
            'Đánh giá khách hàng của bạn đã bị ẩn',
            `Đơn #${bookingCode}: Đánh giá bạn gửi về khách hàng đã bị Admin ẩn do không phù hợp. Lý do: ${effectiveReason}`,
            NotificationType.System,
            { reviewId: custReview._id.toString(), bookingId: booking?._id?.toString() },
          )
          .catch(() => undefined);
      }
    } else if (action === 'DISMISS') {
      custReview.reportStatus = 'RESOLVED';
      custReview.isHidden = false;
      custReview.historyTimeline.push({
        timestamp: new Date(),
        title: 'Admin giữ nguyên đánh giá đối tác',
        description: effectiveReason,
      });
      await custReview.save();

      if (customer?._id && this.notificationsService) {
        await this.notificationsService
          .createNotification(
            customer._id.toString(),
            'Kết quả kiểm duyệt tố cáo đánh giá',
            `Đơn #${bookingCode}: Admin đã xem xét và giữ nguyên đánh giá từ đối tác. Lý do: ${effectiveReason}`,
            NotificationType.System,
            { reviewId: custReview._id.toString(), bookingId: booking?._id?.toString() },
          )
          .catch(() => undefined);
      }
    } else if (action === 'UNDER_REVIEW') {
      custReview.reportStatus = 'UNDER_REVIEW';
      custReview.historyTimeline.push({
        timestamp: new Date(),
        title: 'Admin chuyển sang trạng thái đang xem xét',
        description: effectiveReason,
      });
      await custReview.save();
    }

    return { success: true, review: custReview };
  }
}
