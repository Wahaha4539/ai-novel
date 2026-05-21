import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CreateComparableWorkDto } from './dto/create-comparable-work.dto';
import { CreateDeconstructionNoteDto } from './dto/create-deconstruction-note.dto';
import { CreateMarketSnapshotDto } from './dto/create-market-snapshot.dto';
import { ListComparableWorksQueryDto } from './dto/list-comparable-works-query.dto';
import { ListDeconstructionNotesQueryDto } from './dto/list-deconstruction-notes-query.dto';
import { ListMarketSnapshotsQueryDto } from './dto/list-market-snapshots-query.dto';
import { UpdateComparableWorkDto } from './dto/update-comparable-work.dto';
import { UpdateDeconstructionNoteDto } from './dto/update-deconstruction-note.dto';
import { UpdateMarketSnapshotDto } from './dto/update-market-snapshot.dto';
import { MarketResearchService } from './market-research.service';

@Controller()
export class MarketResearchController {
  constructor(private readonly marketResearchService: MarketResearchService) {}

  @Post('projects/:projectId/market-snapshots')
  createMarketSnapshot(@Param('projectId') projectId: string, @Body() dto: CreateMarketSnapshotDto) {
    return this.marketResearchService.createMarketSnapshot(projectId, dto);
  }

  @Get('projects/:projectId/market-snapshots')
  listMarketSnapshots(@Param('projectId') projectId: string, @Query() query: ListMarketSnapshotsQueryDto) {
    return this.marketResearchService.listMarketSnapshots(projectId, query);
  }

  @Get('projects/:projectId/market-snapshots/:snapshotId')
  getMarketSnapshot(@Param('projectId') projectId: string, @Param('snapshotId') snapshotId: string) {
    return this.marketResearchService.getMarketSnapshot(projectId, snapshotId);
  }

  @Patch('projects/:projectId/market-snapshots/:snapshotId')
  updateMarketSnapshot(
    @Param('projectId') projectId: string,
    @Param('snapshotId') snapshotId: string,
    @Body() dto: UpdateMarketSnapshotDto,
  ) {
    return this.marketResearchService.updateMarketSnapshot(projectId, snapshotId, dto);
  }

  @Delete('projects/:projectId/market-snapshots/:snapshotId')
  archiveMarketSnapshot(@Param('projectId') projectId: string, @Param('snapshotId') snapshotId: string) {
    return this.marketResearchService.archiveMarketSnapshot(projectId, snapshotId);
  }

  @Post('projects/:projectId/comparable-works')
  createComparableWork(@Param('projectId') projectId: string, @Body() dto: CreateComparableWorkDto) {
    return this.marketResearchService.createComparableWork(projectId, dto);
  }

  @Get('projects/:projectId/comparable-works')
  listComparableWorks(@Param('projectId') projectId: string, @Query() query: ListComparableWorksQueryDto) {
    return this.marketResearchService.listComparableWorks(projectId, query);
  }

  @Get('projects/:projectId/comparable-works/:workId')
  getComparableWork(@Param('projectId') projectId: string, @Param('workId') workId: string) {
    return this.marketResearchService.getComparableWork(projectId, workId);
  }

  @Patch('projects/:projectId/comparable-works/:workId')
  updateComparableWork(
    @Param('projectId') projectId: string,
    @Param('workId') workId: string,
    @Body() dto: UpdateComparableWorkDto,
  ) {
    return this.marketResearchService.updateComparableWork(projectId, workId, dto);
  }

  @Delete('projects/:projectId/comparable-works/:workId')
  archiveComparableWork(@Param('projectId') projectId: string, @Param('workId') workId: string) {
    return this.marketResearchService.archiveComparableWork(projectId, workId);
  }

  @Post('projects/:projectId/deconstruction-notes')
  createDeconstructionNote(@Param('projectId') projectId: string, @Body() dto: CreateDeconstructionNoteDto) {
    return this.marketResearchService.createDeconstructionNote(projectId, dto);
  }

  @Get('projects/:projectId/deconstruction-notes')
  listDeconstructionNotes(@Param('projectId') projectId: string, @Query() query: ListDeconstructionNotesQueryDto) {
    return this.marketResearchService.listDeconstructionNotes(projectId, query);
  }

  @Get('projects/:projectId/deconstruction-notes/:noteId')
  getDeconstructionNote(@Param('projectId') projectId: string, @Param('noteId') noteId: string) {
    return this.marketResearchService.getDeconstructionNote(projectId, noteId);
  }

  @Patch('projects/:projectId/deconstruction-notes/:noteId')
  updateDeconstructionNote(
    @Param('projectId') projectId: string,
    @Param('noteId') noteId: string,
    @Body() dto: UpdateDeconstructionNoteDto,
  ) {
    return this.marketResearchService.updateDeconstructionNote(projectId, noteId, dto);
  }

  @Delete('projects/:projectId/deconstruction-notes/:noteId')
  archiveDeconstructionNote(@Param('projectId') projectId: string, @Param('noteId') noteId: string) {
    return this.marketResearchService.archiveDeconstructionNote(projectId, noteId);
  }
}
