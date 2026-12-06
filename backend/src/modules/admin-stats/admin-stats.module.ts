import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AdminStatsController } from './admin-stats.controller';
import { AdminStatsService } from './admin-stats.service';
import { AdminAiAnalyticsService } from './admin-ai-analytics.service';
import { User, UserSchema } from '../users/schemas/user.schema';
import { Provider, ProviderSchema } from '../providers/schemas/provider.schema';
import { Product, ProductSchema } from '../products/schemas/product.schema';
import { Booking, BookingSchema } from '../bookings/schemas/booking.schema';
import {
  BookingItem,
  BookingItemSchema,
} from '../bookings/schemas/booking-item.schema';
import { Payment, PaymentSchema } from '../payments/schemas/payment.schema';
import {
  RefreshToken,
  RefreshTokenSchema,
} from '../auth/schemas/refresh-token.schema';
import { AnalyticsModule } from '../analytics/analytics.module';
import { AiModule } from '../ai/ai.module';
import {
  ProviderVerification,
  ProviderVerificationSchema,
} from '../providers/schemas/provider-verification.schema';
import { Dispute, DisputeSchema } from '../disputes/schemas/dispute.schema';
import { Review, ReviewSchema } from '../reviews/schemas/review.schema';
import {
  ComboPromotion,
  ComboPromotionSchema,
} from '../products/schemas/combo-promotion.schema';
import {
  InventoryItem,
  InventoryItemSchema,
} from '../products/schemas/inventory-item.schema';
import { SystemPoliciesModule } from '../system-policies/system-policies.module';
import { PhotographyPackage, PhotographyPackageSchema } from '../products/schemas/photography-package.schema';
import {
  RefundRequest,
  RefundRequestSchema,
} from '../payments/schemas/refund-request.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: User.name, schema: UserSchema },
      { name: Provider.name, schema: ProviderSchema },
      { name: Product.name, schema: ProductSchema },
      { name: PhotographyPackage.name, schema: PhotographyPackageSchema },
      { name: Booking.name, schema: BookingSchema },
      { name: BookingItem.name, schema: BookingItemSchema },
      { name: Payment.name, schema: PaymentSchema },
      { name: RefreshToken.name, schema: RefreshTokenSchema },
      { name: ProviderVerification.name, schema: ProviderVerificationSchema },
      { name: Dispute.name, schema: DisputeSchema },
      { name: Review.name, schema: ReviewSchema },
      { name: ComboPromotion.name, schema: ComboPromotionSchema },
      { name: InventoryItem.name, schema: InventoryItemSchema },
      { name: RefundRequest.name, schema: RefundRequestSchema },
    ]),
    AnalyticsModule,
    AiModule,
    SystemPoliciesModule,
  ],
  controllers: [AdminStatsController],
  providers: [AdminStatsService, AdminAiAnalyticsService],
  exports: [AdminStatsService, AdminAiAnalyticsService],
})
export class AdminStatsModule {}
