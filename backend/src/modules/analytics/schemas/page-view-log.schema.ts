import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export const ANALYTICS_PAGE_KEYS = [
  'homepage',
  'rentals',
  'productDetails',
  'photographers',
] as const;

export type AnalyticsPageKey = (typeof ANALYTICS_PAGE_KEYS)[number];
export type PageViewLogDocument = HydratedDocument<PageViewLog>;

@Schema({ collection: 'page_view_logs', timestamps: true })
export class PageViewLog {
  @Prop({
    type: String,
    enum: ANALYTICS_PAGE_KEYS,
    required: true,
    unique: true,
    index: true,
  })
  pageKey: AnalyticsPageKey;

  @Prop({ type: Number, default: 1, min: 0 })
  viewCount: number;

  @Prop({ type: Date, default: Date.now, index: true })
  lastViewedAt: Date;
}

export const PageViewLogSchema = SchemaFactory.createForClass(PageViewLog);
