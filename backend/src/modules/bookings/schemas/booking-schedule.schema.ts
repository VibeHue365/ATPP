import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { BookingScheduleExecutionMode } from '../utils/photoshoot-workflow.util';

export { BookingScheduleExecutionMode };

export type BookingScheduleDocument = HydratedDocument<BookingSchedule>;

export enum BookingScheduleType {
  RentalPeriod = 'RENTAL_PERIOD',
  Pickup = 'PICKUP',
  Return = 'RETURN',
  Photoshoot = 'PHOTOSHOOT',
}

export enum BookingScheduleStatus {
  Held = 'HELD',
  Confirmed = 'CONFIRMED',
  Completed = 'COMPLETED',
  Cancelled = 'CANCELLED',
  Expired = 'EXPIRED',
  /** @deprecated Legacy schedules remain readable during the migration. */
  Scheduled = 'SCHEDULED',
  /** @deprecated Rescheduling is represented by a cancelled predecessor. */
  Rescheduled = 'RESCHEDULED',
}

export enum BookingScheduleCancellationReason {
  CustomerCancelled = 'CUSTOMER_CANCELLED',
  ProviderCancelled = 'PROVIDER_CANCELLED',
  Rescheduled = 'RESCHEDULED',
}

@Schema({ collection: 'booking_schedules', timestamps: true })
export class BookingSchedule {
  @Prop({ type: Types.ObjectId, ref: 'Booking', required: true, index: true })
  bookingId: Types.ObjectId;

  @Prop({
    type: Types.ObjectId,
    ref: 'BookingItem',
    required: true,
    index: true,
  })
  bookingItemId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Provider', default: null, index: true })
  providerId?: Types.ObjectId | null;

  @Prop({
    type: String,
    enum: Object.values(BookingScheduleType),
    required: true,
    index: true,
  })
  scheduleType: BookingScheduleType;

  /** Legacy date field. New photography sessions use startsAt/endsAt. */
  @Prop({ type: Date, default: null, index: true })
  scheduledDate?: Date | null;

  /** Legacy time field. New photography sessions use startsAt/endsAt. */
  @Prop({ type: String, default: null })
  timeSlot?: string | null;

  @Prop({ type: Date, default: null, index: true })
  startsAt?: Date | null;

  @Prop({ type: Date, default: null, index: true })
  endsAt?: Date | null;

  /** YYYY-MM-DD in Asia/Ho_Chi_Minh, used for availability queries and locks. */
  @Prop({ type: String, default: null, index: true })
  providerLocalDate?: string | null;

  @Prop({ type: Date, default: null, index: true })
  holdExpiresAt?: Date | null;

  @Prop({ type: Types.ObjectId, ref: 'User', default: null, index: true })
  assignedPhotographerId?: Types.ObjectId | null;

  @Prop({
    type: Types.ObjectId,
    ref: 'ProviderStaff',
    default: null,
    index: true,
  })
  assignedStaffId?: Types.ObjectId | null;

  @Prop({ type: Object, default: null })
  assignedStaffSnapshot?: {
    name: string;
    phone?: string | null;
    avatarUrl?: string | null;
    specialty?: string | null;
    linkedUserId?: string | null;
  } | null;

  @Prop({
    type: String,
    enum: Object.values(BookingScheduleExecutionMode),
    default: null,
  })
  executionMode?: BookingScheduleExecutionMode | null;

  @Prop({ type: Date, default: null })
  checkedInAt?: Date | null;

  @Prop({ type: String, default: null, trim: true })
  checkInPhotoUrl?: string | null;

  @Prop({ type: Types.ObjectId, ref: 'User', default: null })
  checkedInByUserId?: Types.ObjectId | null;

  @Prop({ type: String, enum: ['STAFF', 'PROVIDER', 'ADMIN'], default: null })
  checkedInByRole?: 'STAFF' | 'PROVIDER' | 'ADMIN' | null;

  @Prop({ type: Object, default: null })
  checkInGeo?: {
    type: 'Point';
    coordinates: [number, number];
  } | null;

  @Prop({ type: Number, default: null, min: 0 })
  checkInDistanceMeters?: number | null;

  @Prop({ type: Date, default: null })
  checkInRejectedAt?: Date | null;

  @Prop({ type: String, default: null, trim: true, maxlength: 500 })
  checkInRejectedReason?: string | null;

  @Prop({ type: Boolean, default: false })
  checkInOverride?: boolean;

  @Prop({ type: String, default: null, trim: true, maxlength: 500 })
  checkInOverrideReason?: string | null;

  @Prop({ type: Date, default: null })
  shootStartedAt?: Date | null;

  @Prop({ type: Types.ObjectId, ref: 'User', default: null })
  shootStartedByUserId?: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  shootFinishedAt?: Date | null;

  @Prop({ type: Types.ObjectId, ref: 'User', default: null })
  shootFinishedByUserId?: Types.ObjectId | null;

  @Prop({ type: String, enum: ['STAFF', 'PROVIDER', 'ADMIN'], default: null })
  shootFinishedByRole?: 'STAFF' | 'PROVIDER' | 'ADMIN' | null;

  @Prop({ type: Boolean, default: false })
  finishOverride?: boolean;

  @Prop({ type: String, default: null, trim: true, maxlength: 500 })
  finishOverrideReason?: string | null;

  @Prop({ type: String, default: null, trim: true, maxlength: 1000 })
  staffFieldNote?: string | null;

  @Prop({ type: String, default: null, trim: true })
  locationAddress?: string | null;

  /** Immutable shoot-location snapshot captured when the hold is created. */
  @Prop({ type: Object, default: null })
  locationSnapshot?: {
    address: string | null;
    geo: {
      type: 'Point';
      coordinates: [number, number];
    } | null;
  } | null;
  @Prop({ type: Number, default: null, min: 0 })
  includedDurationMinutes?: number | null;
  /** A customer request made after confirmation; only the assigned provider may resolve it. */
  @Prop({ type: Object, default: null })
  locationChangeRequest?: {
    status: 'PENDING' | 'APPROVED' | 'REJECTED';
    requestedBy: Types.ObjectId;
    requestedAt: Date;
    resolvedAt?: Date | null;
    resolvedBy?: Types.ObjectId | null;
    note?: string | null;
    requestedLocation: {
      address: string;
      geo: { type: 'Point'; coordinates: [number, number] };
    };
  } | null;

  @Prop({ type: Number, default: 0, min: 0 })
  overtimeMinutes: number;

  @Prop({
    type: String,
    enum: Object.values(BookingScheduleCancellationReason),
    default: null,
  })
  cancellationReason?: BookingScheduleCancellationReason | null;

  @Prop({ type: Types.ObjectId, ref: 'BookingSchedule', default: null })
  replacedByScheduleId?: Types.ObjectId | null;

  @Prop({ type: Types.ObjectId, ref: 'BookingSchedule', default: null })
  rescheduledFromScheduleId?: Types.ObjectId | null;

  @Prop({ type: Number, default: 1, min: 1 })
  scheduleSchemaVersion: number;

  /** Identifies the legacy BookingItem that was converted by the v2 migration. */
  @Prop({
    type: Types.ObjectId,
    ref: 'BookingItem',
    default: null,
    index: true,
  })
  migratedFromLegacyItemId?: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  actualTime?: Date | null;

  @Prop({
    type: String,
    enum: Object.values(BookingScheduleStatus),
    default: BookingScheduleStatus.Scheduled,
    index: true,
  })
  status: BookingScheduleStatus;

  @Prop({ type: String, default: null, trim: true })
  notes?: string | null;
}

export const BookingScheduleSchema =
  SchemaFactory.createForClass(BookingSchedule);

BookingScheduleSchema.index({ bookingId: 1, scheduleType: 1 });
BookingScheduleSchema.index({
  providerId: 1,
  providerLocalDate: 1,
  status: 1,
  startsAt: 1,
});
