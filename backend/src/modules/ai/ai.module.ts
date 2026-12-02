import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ProductsModule } from '../products/products.module';
import { AiController } from './controllers/ai.controller';
import { TryonController } from './controllers/tryon.controller';
import { VisualSearchController } from './controllers/visual-search.controller';
import { AiService } from './services/ai.service';
import { TryonService } from './services/tryon.service';

@Module({
  imports: [AuthModule, ProductsModule],
  controllers: [AiController, VisualSearchController, TryonController],
  providers: [AiService, TryonService],
  exports: [AiService, TryonService],
})
export class AiModule {}
