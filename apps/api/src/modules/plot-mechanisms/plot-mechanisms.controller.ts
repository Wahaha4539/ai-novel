import { Controller, Get, Param, Query } from '@nestjs/common';
import { ListPlotMechanismCandidatesQueryDto } from './dto/list-plot-mechanism-candidates-query.dto';
import { PlotMechanismsService } from './plot-mechanisms.service';

@Controller()
export class PlotMechanismsController {
  constructor(private readonly plotMechanismsService: PlotMechanismsService) {}

  @Get('projects/:projectId/plot-mechanisms/candidates')
  selectCandidates(@Param('projectId') projectId: string, @Query() query: ListPlotMechanismCandidatesQueryDto) {
    return this.plotMechanismsService.selectCandidates({
      projectId,
      requestedCategories: query.requestedCategories,
      limit: query.limit,
    });
  }

  @Get('projects/:projectId/plot-mechanisms/summaries')
  listSummaries(@Param('projectId') projectId: string, @Query() query: ListPlotMechanismCandidatesQueryDto) {
    return this.plotMechanismsService.listActiveSummaries({
      projectId,
      requestedCategories: query.requestedCategories,
      limitPerCategory: query.limitPerCategory,
      maxTotal: query.maxTotal,
    });
  }
}
