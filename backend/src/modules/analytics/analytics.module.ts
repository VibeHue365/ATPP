import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { SearchLog, SearchLogSchema } from './schemas/search-log.schema';
import {
  ProductViewLog,
  ProductViewLogSchema,
} from './schemas/product-view-log.schema';
import { AnalyticsService } from './services/analytics.service';
import { AnalyticsController } from './controllers/analytics.controller';
import { PageViewLog, PageViewLogSchema } from './schemas/page-view-log.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: SearchLog.name, schema: SearchLogSchema },
      { name: ProductViewLog.name, schema: ProductViewLogSchema },
      { name: PageViewLog.name, schema: PageViewLogSchema },
    ]),
  ],
  controllers: [AnalyticsController],
  providers: [AnalyticsService],
  exports: [AnalyticsService],
})
export class AnalyticsModule {}
