import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ImportPlotMechanismSeedsDto } from './dto/import-plot-mechanism-seeds.dto';
import { ListPlotMechanismCandidatesQueryDto } from './dto/list-plot-mechanism-candidates-query.dto';
import { PlotMechanismsService } from './plot-mechanisms.service';

@Controller()
export class PlotMechanismsController {
  constructor(private readonly plotMechanismsService: PlotMechanismsService) {}

  @Post('projects/:projectId/plot-mechanisms/import-seeds')
  importSeeds(@Param('projectId') projectId: string, @Body() dto: ImportPlotMechanismSeedsDto) {
    return this.plotMechanismsService.importSeeds(projectId, dto);
  }

  @Get('projects/:projectId/plot-mechanisms/candidates')
  selectCandidates(@Param('projectId') projectId: string, @Query() query: ListPlotMechanismCandidatesQueryDto) {
    return this.plotMechanismsService.selectCandidates({
      projectId,
      requestedCategories: query.requestedCategories,
      limit: query.limit,
    });
  }
}
