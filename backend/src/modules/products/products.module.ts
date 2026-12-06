import { Module } from '@nestjs/common';
import { SizeRecommendationService } from './services/size-recommendation.service';
import { AuthModule } from '../auth/auth.module';
import { SizeChartImageService } from './services/size-chart-image.service';
import { MongooseModule } from '@nestjs/mongoose';
import { Product, ProductSchema } from './schemas/product.schema';
import {
  PriceVersion,
  PriceVersionSchema,
} from './schemas/price-version.schema';
import { Promotion, PromotionSchema } from './schemas/promotion.schema';
import {
  InventoryItem,
  InventoryItemSchema,
} from './schemas/inventory-item.schema';
import {
  InventoryReservation,
  InventoryReservationSchema,
} from './schemas/inventory-reservation.schema';
import {
  PhotographyPackage,
  PhotographyPackageSchema,
} from './schemas/photography-package.schema';
import {
  ProviderSchedule,
  ProviderScheduleSchema,
} from './schemas/provider-schedule.schema';
import { Provider, ProviderSchema } from '../providers/schemas/provider.schema';
import {
  InventorySlotLease,
  InventorySlotLeaseSchema,
} from '../bookings/schemas/inventory-slot-lease.schema';
import { Booking, BookingSchema } from '../bookings/schemas/booking.schema';
import { TimeSlotEngineService } from '../bookings/services/time-slot-engine.service';
import { CategoriesModule } from '../categories/categories.module';
import { PromotionsController } from './controllers/promotions.controller';
import { PromotionsService } from './services/promotions.service';
import { ProductsController } from './controllers/products.controller';
import { AdminProductsModerationController } from './controllers/admin-products-moderation.controller';
import { ProductsService } from './services/products.service';
import { ProductsRepository } from './repositories/products.repository';
import { InventoryController } from './controllers/inventory.controller';
import { InventoryService } from './services/inventory.service';
import { ProductAvailabilityService } from './services/product-availability.service';
import { AodaiScheduleResolverService } from './services/aodai-schedule-resolver.service';
import {
  DiscountCampaign,
  DiscountCampaignSchema,
} from './schemas/discount-campaign.schema';
import { DiscountCampaignService } from './services/discount-campaign.service';
import { DiscountCampaignController } from './controllers/discount-campaign.controller';
import {
  ComboPromotion,
  ComboPromotionSchema,
} from './schemas/combo-promotion.schema';
import { ComboPromotionService } from './services/combo-promotion.service';
import { ComboPromotionController } from './controllers/combo-promotion.controller';
import { UsersModule } from '../users/users.module';
import { SmartTaggingModule } from '../smart-tagging/smart-tagging.module';
import { StorageModule } from '../storage/storage.module';
import { PersonalizedProductRecommendationService } from './services/personalized-product-recommendation.service';
import { AnalyticsModule } from '../analytics/analytics.module';
import {
  PromotionRedemption,
  PromotionRedemptionSchema,
} from './schemas/promotion-redemption.schema';
import { VoucherPricingService } from './services/voucher-pricing.service';
import { SizeChartService } from './services/size-chart.service';
import { SizeChartController } from './controllers/size-chart.controller';

export const productModels = MongooseModule.forFeature([
  { name: Product.name, schema: ProductSchema },
  { name: PriceVersion.name, schema: PriceVersionSchema },
  { name: Promotion.name, schema: PromotionSchema },
  { name: PromotionRedemption.name, schema: PromotionRedemptionSchema },
  { name: InventoryItem.name, schema: InventoryItemSchema },
  { name: InventoryReservation.name, schema: InventoryReservationSchema },
  { name: PhotographyPackage.name, schema: PhotographyPackageSchema },
  { name: ProviderSchedule.name, schema: ProviderScheduleSchema },
  { name: Provider.name, schema: ProviderSchema },
  { name: DiscountCampaign.name, schema: DiscountCampaignSchema },
  { name: ComboPromotion.name, schema: ComboPromotionSchema },
  { name: InventorySlotLease.name, schema: InventorySlotLeaseSchema },
  { name: Booking.name, schema: BookingSchema },
]);

@Module({
  imports: [
    productModels,
    UsersModule,
    CategoriesModule,
    SmartTaggingModule,
    StorageModule,
    AuthModule,
    AnalyticsModule,
  ],
  controllers: [
    SizeChartController,
    PromotionsController,
    ProductsController,
    AdminProductsModerationController,
    InventoryController,
    DiscountCampaignController,
    ComboPromotionController,
  ],
  providers: [
    SizeRecommendationService,
    SizeChartImageService,
    SizeChartService,
    PromotionsService,
    VoucherPricingService,
    ProductsService,
    ProductsRepository,
    InventoryService,
    ProductAvailabilityService,
    AodaiScheduleResolverService,
    DiscountCampaignService,
    ComboPromotionService,
    PersonalizedProductRecommendationService,
    TimeSlotEngineService,
  ],
  exports: [
    productModels,
    PromotionsService,
    VoucherPricingService,
    ProductsService,
    InventoryService,
    AodaiScheduleResolverService,
    DiscountCampaignService,
    ComboPromotionService,
    PersonalizedProductRecommendationService,
    TimeSlotEngineService,
  ],
})
export class ProductsModule {}
