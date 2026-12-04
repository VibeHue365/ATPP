import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  BookingItem,
  BookingItemSchema,
} from '../bookings/schemas/booking-item.schema';
import { Booking, BookingSchema } from '../bookings/schemas/booking.schema';
import {
  ProviderVerification,
  ProviderVerificationSchema,
} from '../providers/schemas/provider-verification.schema';
import { Provider, ProviderSchema } from '../providers/schemas/provider.schema';
import { StorageModule } from '../storage/storage.module';
import { User, UserSchema } from '../users/schemas/user.schema';
import { AdminIdentityController } from './controllers/admin-identity.controller';
import { IdentityController } from './controllers/identity.controller';
import {
  IdentityAuditLog,
  IdentityAuditLogSchema,
} from './schemas/identity-audit-log.schema';
import {
  IdentityDocument,
  IdentityDocumentSchema,
} from './schemas/identity-document.schema';
import { IdentityAuditService } from './services/identity-audit.service';
import { IdentityCryptoService } from './services/identity-crypto.service';
import { IdentityOcrService } from './services/identity-ocr.service';
import { IdentityRetentionScheduler } from './services/identity-retention.scheduler';
import { IdentityWatermarkService } from './services/identity-watermark.service';
import { IdentityService } from './services/identity.service';

export const identityModels = MongooseModule.forFeature([
  { name: IdentityDocument.name, schema: IdentityDocumentSchema },
  { name: IdentityAuditLog.name, schema: IdentityAuditLogSchema },
]);

const identitySupportModels = MongooseModule.forFeature([
  { name: Booking.name, schema: BookingSchema },
  { name: BookingItem.name, schema: BookingItemSchema },
  { name: Provider.name, schema: ProviderSchema },
  { name: ProviderVerification.name, schema: ProviderVerificationSchema },
  { name: User.name, schema: UserSchema },
]);

@Module({
  imports: [StorageModule, identityModels, identitySupportModels],
  controllers: [IdentityController, AdminIdentityController],
  providers: [
    IdentityCryptoService,
    IdentityWatermarkService,
    IdentityOcrService,
    IdentityAuditService,
    IdentityService,
    IdentityRetentionScheduler,
  ],
  exports: [
    identityModels,
    IdentityCryptoService,
    IdentityWatermarkService,
    IdentityOcrService,
    IdentityAuditService,
    IdentityService,
    IdentityRetentionScheduler,
  ],
})
export class IdentityModule {}
