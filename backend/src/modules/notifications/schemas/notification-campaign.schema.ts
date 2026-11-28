import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import {
  AdminNotificationAudience,
  AdminNotificationSegment,
} from '../dto/admin-send-notification.dto';

export type NotificationCampaignDocument =
  HydratedDocument<NotificationCampaign>;

@Schema({ collection: 'notification_campaigns', timestamps: true })
export class NotificationCampaign {
  createdAt: Date;

  updatedAt: Date;

  @Prop({ required: true, trim: true })
  title: string;

  @Prop({ required: true, trim: true })
  content: string;

  @Prop({
    type: String,
    enum: Object.values(AdminNotificationAudience),
    required: true,
    index: true,
  })
  audience: AdminNotificationAudience;

  @Prop({
    type: [String],
    enum: Object.values(AdminNotificationSegment),
    default: [],
  })
  segments: AdminNotificationSegment[];

  @Prop({ type: [Types.ObjectId], ref: 'User', default: [] })
  userIds: Types.ObjectId[];

  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  createdBy: Types.ObjectId;

  @Prop({ type: Number, min: 0, default: 0 })
  recipientCount: number;

  @Prop({ type: Date, required: true, default: Date.now })
  sentAt: Date;
}

export const NotificationCampaignSchema =
  SchemaFactory.createForClass(NotificationCampaign);

NotificationCampaignSchema.index({ createdAt: -1 });
NotificationCampaignSchema.index({ sentAt: -1 });
