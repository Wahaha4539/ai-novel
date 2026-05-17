import { Module } from '@nestjs/common';
import { PlotMechanismsController } from './plot-mechanisms.controller';
import { PlotMechanismsService } from './plot-mechanisms.service';

@Module({
  controllers: [PlotMechanismsController],
  providers: [PlotMechanismsService],
  exports: [PlotMechanismsService],
})
export class PlotMechanismsModule {}
