import { Module } from '@nestjs/common';
import { CacheModule } from '../../common/cache/cache.module';
import { MarketResearchController } from './market-research.controller';
import { MarketResearchService } from './market-research.service';

@Module({
  imports: [CacheModule],
  controllers: [MarketResearchController],
  providers: [MarketResearchService],
  exports: [MarketResearchService],
})
export class MarketResearchModule {}
