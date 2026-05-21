import { Module } from '@nestjs/common';
import { CacheModule } from '../../common/cache/cache.module';
import { StoryMaterialsController } from './story-materials.controller';
import { StoryMaterialsService } from './story-materials.service';

@Module({
  imports: [CacheModule],
  controllers: [StoryMaterialsController],
  providers: [StoryMaterialsService],
  exports: [StoryMaterialsService],
})
export class StoryMaterialsModule {}
