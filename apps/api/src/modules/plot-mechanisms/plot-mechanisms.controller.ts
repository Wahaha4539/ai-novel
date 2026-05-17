import { Body, Controller, Param, Post } from '@nestjs/common';
import { ImportPlotMechanismSeedsDto } from './dto/import-plot-mechanism-seeds.dto';
import { PlotMechanismsService } from './plot-mechanisms.service';

@Controller()
export class PlotMechanismsController {
  constructor(private readonly plotMechanismsService: PlotMechanismsService) {}

  @Post('projects/:projectId/plot-mechanisms/import-seeds')
  importSeeds(@Param('projectId') projectId: string, @Body() dto: ImportPlotMechanismSeedsDto) {
    return this.plotMechanismsService.importSeeds(projectId, dto);
  }
}
