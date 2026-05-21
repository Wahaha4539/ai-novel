import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { NovelCacheService } from '../../common/cache/novel-cache.service';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateComparableWorkDto } from './dto/create-comparable-work.dto';
import { CreateDeconstructionNoteDto } from './dto/create-deconstruction-note.dto';
import { CreateMarketSnapshotDto } from './dto/create-market-snapshot.dto';
import { ListComparableWorksQueryDto } from './dto/list-comparable-works-query.dto';
import { ListDeconstructionNotesQueryDto } from './dto/list-deconstruction-notes-query.dto';
import { ListMarketSnapshotsQueryDto } from './dto/list-market-snapshots-query.dto';
import { UpdateComparableWorkDto } from './dto/update-comparable-work.dto';
import { UpdateDeconstructionNoteDto } from './dto/update-deconstruction-note.dto';
import { UpdateMarketSnapshotDto } from './dto/update-market-snapshot.dto';

@Injectable()
export class MarketResearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cacheService: NovelCacheService,
  ) {}

  async createMarketSnapshot(projectId: string, dto: CreateMarketSnapshotDto) {
    await this.assertProjectExists(projectId);
    const row = await this.prisma.marketSnapshot.create({
      data: {
        projectId,
        platformTarget: this.requiredText(dto.platformTarget, 'platformTarget'),
        genreTags: this.normalizeStringArray(dto.genreTags, 'genreTags') as Prisma.InputJsonValue,
        queryScope: this.normalizeJsonObject(dto.queryScope, 'queryScope') as Prisma.InputJsonValue,
        summary: dto.summary,
        sourceType: dto.sourceType ?? 'manual',
        sourceTrace: this.normalizeSourceTrace(dto.sourceTrace, dto.sourceType ?? 'manual') as Prisma.InputJsonValue,
        status: dto.status ?? 'active',
      },
    });
    await this.invalidateProjectCaches(projectId);
    return row;
  }

  async listMarketSnapshots(projectId: string, query: ListMarketSnapshotsQueryDto = {}) {
    await this.assertProjectExists(projectId);
    const rows = await this.prisma.marketSnapshot.findMany({
      where: this.marketSnapshotWhere(projectId, query),
      orderBy: [{ capturedAt: 'desc' }, { updatedAt: 'desc' }],
    });
    return this.filterByGenreTag(rows, query.genreTag);
  }

  async getMarketSnapshot(projectId: string, snapshotId: string) {
    const row = await this.prisma.marketSnapshot.findFirst({ where: { id: snapshotId, projectId } });
    if (!row) throw new NotFoundException(`MarketSnapshot not found: ${snapshotId}`);
    return row;
  }

  async updateMarketSnapshot(projectId: string, snapshotId: string, dto: UpdateMarketSnapshotDto) {
    await this.getMarketSnapshot(projectId, snapshotId);
    const row = await this.prisma.marketSnapshot.update({
      where: { id: snapshotId },
      data: {
        ...(dto.platformTarget !== undefined && { platformTarget: this.requiredText(dto.platformTarget, 'platformTarget') }),
        ...(dto.genreTags !== undefined && { genreTags: this.normalizeStringArray(dto.genreTags, 'genreTags') as Prisma.InputJsonValue }),
        ...(dto.queryScope !== undefined && { queryScope: this.normalizeJsonObject(dto.queryScope, 'queryScope') as Prisma.InputJsonValue }),
        ...(dto.summary !== undefined && { summary: dto.summary }),
        ...(dto.sourceType !== undefined && { sourceType: dto.sourceType }),
        ...(dto.sourceTrace !== undefined && { sourceTrace: this.normalizeSourceTrace(dto.sourceTrace, dto.sourceType ?? 'manual') as Prisma.InputJsonValue }),
        ...(dto.status !== undefined && { status: dto.status }),
      },
    });
    await this.invalidateProjectCaches(projectId);
    return row;
  }

  async archiveMarketSnapshot(projectId: string, snapshotId: string) {
    await this.getMarketSnapshot(projectId, snapshotId);
    const row = await this.prisma.marketSnapshot.update({ where: { id: snapshotId }, data: { status: 'archived' } });
    await this.invalidateProjectCaches(projectId);
    return { archived: true, id: row.id, status: row.status };
  }

  async createComparableWork(projectId: string, dto: CreateComparableWorkDto) {
    await this.assertProjectExists(projectId);
    if (dto.marketSnapshotId) {
      await this.assertMarketSnapshotInProject(projectId, dto.marketSnapshotId);
    }
    const row = await this.prisma.comparableWork.create({
      data: {
        projectId,
        marketSnapshotId: dto.marketSnapshotId,
        title: this.requiredText(dto.title, 'title'),
        authorName: dto.authorName,
        platform: dto.platform,
        genreTags: this.normalizeStringArray(dto.genreTags, 'genreTags') as Prisma.InputJsonValue,
        wordCountRange: dto.wordCountRange,
        heatSignals: this.normalizeJsonObject(dto.heatSignals, 'heatSignals') as Prisma.InputJsonValue,
        userNotes: dto.userNotes,
        sourceType: dto.sourceType ?? 'manual',
        sourceTrace: this.normalizeSourceTrace(dto.sourceTrace, dto.sourceType ?? 'manual') as Prisma.InputJsonValue,
        status: dto.status ?? 'active',
      },
    });
    await this.invalidateProjectCaches(projectId);
    return row;
  }

  async listComparableWorks(projectId: string, query: ListComparableWorksQueryDto = {}) {
    await this.assertProjectExists(projectId);
    if (query.marketSnapshotId) {
      await this.assertMarketSnapshotInProject(projectId, query.marketSnapshotId);
    }
    const rows = await this.prisma.comparableWork.findMany({
      where: this.comparableWorkWhere(projectId, query),
      orderBy: [{ updatedAt: 'desc' }],
    });
    return this.filterByGenreTag(rows, query.genreTag);
  }

  async getComparableWork(projectId: string, workId: string) {
    const row = await this.prisma.comparableWork.findFirst({ where: { id: workId, projectId } });
    if (!row) throw new NotFoundException(`ComparableWork not found: ${workId}`);
    return row;
  }

  async updateComparableWork(projectId: string, workId: string, dto: UpdateComparableWorkDto) {
    await this.getComparableWork(projectId, workId);
    if (dto.marketSnapshotId) {
      await this.assertMarketSnapshotInProject(projectId, dto.marketSnapshotId);
    }
    const row = await this.prisma.comparableWork.update({
      where: { id: workId },
      data: {
        ...(dto.marketSnapshotId !== undefined && { marketSnapshotId: dto.marketSnapshotId }),
        ...(dto.title !== undefined && { title: this.requiredText(dto.title, 'title') }),
        ...(dto.authorName !== undefined && { authorName: dto.authorName }),
        ...(dto.platform !== undefined && { platform: dto.platform }),
        ...(dto.genreTags !== undefined && { genreTags: this.normalizeStringArray(dto.genreTags, 'genreTags') as Prisma.InputJsonValue }),
        ...(dto.wordCountRange !== undefined && { wordCountRange: dto.wordCountRange }),
        ...(dto.heatSignals !== undefined && { heatSignals: this.normalizeJsonObject(dto.heatSignals, 'heatSignals') as Prisma.InputJsonValue }),
        ...(dto.userNotes !== undefined && { userNotes: dto.userNotes }),
        ...(dto.sourceType !== undefined && { sourceType: dto.sourceType }),
        ...(dto.sourceTrace !== undefined && { sourceTrace: this.normalizeSourceTrace(dto.sourceTrace, dto.sourceType ?? 'manual') as Prisma.InputJsonValue }),
        ...(dto.status !== undefined && { status: dto.status }),
      },
    });
    await this.invalidateProjectCaches(projectId);
    return row;
  }

  async archiveComparableWork(projectId: string, workId: string) {
    await this.getComparableWork(projectId, workId);
    const row = await this.prisma.comparableWork.update({ where: { id: workId }, data: { status: 'archived' } });
    await this.invalidateProjectCaches(projectId);
    return { archived: true, id: row.id, status: row.status };
  }

  async createDeconstructionNote(projectId: string, dto: CreateDeconstructionNoteDto) {
    await this.assertProjectExists(projectId);
    if (dto.comparableWorkId) {
      await this.assertComparableWorkInProject(projectId, dto.comparableWorkId);
    }
    const row = await this.prisma.deconstructionNote.create({
      data: {
        projectId,
        comparableWorkId: dto.comparableWorkId,
        title: this.requiredText(dto.title, 'title'),
        noteType: this.requiredText(dto.noteType, 'noteType'),
        chapterRange: this.normalizeJsonObject(dto.chapterRange, 'chapterRange') as Prisma.InputJsonValue,
        content: this.requiredText(dto.content, 'content'),
        extractedSignals: this.normalizeJsonObject(dto.extractedSignals, 'extractedSignals') as Prisma.InputJsonValue,
        sourceTrace: this.normalizeSourceTrace(dto.sourceTrace, 'manual') as Prisma.InputJsonValue,
        status: dto.status ?? 'draft',
      },
    });
    await this.invalidateProjectCaches(projectId);
    return row;
  }

  async listDeconstructionNotes(projectId: string, query: ListDeconstructionNotesQueryDto = {}) {
    await this.assertProjectExists(projectId);
    if (query.comparableWorkId) {
      await this.assertComparableWorkInProject(projectId, query.comparableWorkId);
    }
    return this.prisma.deconstructionNote.findMany({
      where: this.deconstructionNoteWhere(projectId, query),
      orderBy: [{ updatedAt: 'desc' }],
    });
  }

  async getDeconstructionNote(projectId: string, noteId: string) {
    const row = await this.prisma.deconstructionNote.findFirst({ where: { id: noteId, projectId } });
    if (!row) throw new NotFoundException(`DeconstructionNote not found: ${noteId}`);
    return row;
  }

  async updateDeconstructionNote(projectId: string, noteId: string, dto: UpdateDeconstructionNoteDto) {
    await this.getDeconstructionNote(projectId, noteId);
    if (dto.comparableWorkId) {
      await this.assertComparableWorkInProject(projectId, dto.comparableWorkId);
    }
    const row = await this.prisma.deconstructionNote.update({
      where: { id: noteId },
      data: {
        ...(dto.comparableWorkId !== undefined && { comparableWorkId: dto.comparableWorkId }),
        ...(dto.title !== undefined && { title: this.requiredText(dto.title, 'title') }),
        ...(dto.noteType !== undefined && { noteType: this.requiredText(dto.noteType, 'noteType') }),
        ...(dto.chapterRange !== undefined && { chapterRange: this.normalizeJsonObject(dto.chapterRange, 'chapterRange') as Prisma.InputJsonValue }),
        ...(dto.content !== undefined && { content: this.requiredText(dto.content, 'content') }),
        ...(dto.extractedSignals !== undefined && { extractedSignals: this.normalizeJsonObject(dto.extractedSignals, 'extractedSignals') as Prisma.InputJsonValue }),
        ...(dto.sourceTrace !== undefined && { sourceTrace: this.normalizeSourceTrace(dto.sourceTrace, 'manual') as Prisma.InputJsonValue }),
        ...(dto.status !== undefined && { status: dto.status }),
      },
    });
    await this.invalidateProjectCaches(projectId);
    return row;
  }

  async archiveDeconstructionNote(projectId: string, noteId: string) {
    await this.getDeconstructionNote(projectId, noteId);
    const row = await this.prisma.deconstructionNote.update({ where: { id: noteId }, data: { status: 'archived' } });
    await this.invalidateProjectCaches(projectId);
    return { archived: true, id: row.id, status: row.status };
  }

  private marketSnapshotWhere(projectId: string, query: ListMarketSnapshotsQueryDto): Prisma.MarketSnapshotWhereInput {
    return {
      projectId,
      ...(query.platformTarget ? { platformTarget: query.platformTarget } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.q
        ? {
            OR: [
              { platformTarget: { contains: query.q, mode: 'insensitive' } },
              { summary: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
  }

  private comparableWorkWhere(projectId: string, query: ListComparableWorksQueryDto): Prisma.ComparableWorkWhereInput {
    return {
      projectId,
      ...(query.marketSnapshotId ? { marketSnapshotId: query.marketSnapshotId } : {}),
      ...(query.platform ? { platform: query.platform } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.q
        ? {
            OR: [
              { title: { contains: query.q, mode: 'insensitive' } },
              { authorName: { contains: query.q, mode: 'insensitive' } },
              { platform: { contains: query.q, mode: 'insensitive' } },
              { userNotes: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
  }

  private deconstructionNoteWhere(projectId: string, query: ListDeconstructionNotesQueryDto): Prisma.DeconstructionNoteWhereInput {
    return {
      projectId,
      ...(query.comparableWorkId ? { comparableWorkId: query.comparableWorkId } : {}),
      ...(query.noteType ? { noteType: query.noteType } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.q
        ? {
            OR: [
              { title: { contains: query.q, mode: 'insensitive' } },
              { noteType: { contains: query.q, mode: 'insensitive' } },
              { content: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
  }

  private async assertProjectExists(projectId: string) {
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
    if (!project) throw new NotFoundException(`Project not found: ${projectId}`);
  }

  private async assertMarketSnapshotInProject(projectId: string, snapshotId: string) {
    const row = await this.prisma.marketSnapshot.findFirst({ where: { id: snapshotId, projectId }, select: { id: true } });
    if (!row) throw new NotFoundException(`MarketSnapshot not found in project: ${snapshotId}`);
  }

  private async assertComparableWorkInProject(projectId: string, workId: string) {
    const row = await this.prisma.comparableWork.findFirst({ where: { id: workId, projectId }, select: { id: true } });
    if (!row) throw new NotFoundException(`ComparableWork not found in project: ${workId}`);
  }

  private normalizeStringArray(value: unknown, field: string): string[] {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
      throw new BadRequestException(`${field} must be an array of strings.`);
    }
    return value.map((item) => item.trim()).filter(Boolean);
  }

  private normalizeJsonObject(value: unknown, field: string): Record<string, unknown> {
    if (value === undefined || value === null) return {};
    if (typeof value !== 'object' || Array.isArray(value)) {
      throw new BadRequestException(`${field} must be a JSON object.`);
    }
    return value as Record<string, unknown>;
  }

  private normalizeSourceTrace(value: unknown, sourceType: string): Record<string, unknown> {
    const trace = this.normalizeJsonObject(value, 'sourceTrace');
    return Object.keys(trace).length > 0
      ? trace
      : { sourceType, sourceId: 'manual-entry', capturedBy: 'resource_api' };
  }

  private requiredText(value: unknown, field: string): string {
    const text = typeof value === 'string' ? value.trim() : '';
    if (!text) throw new BadRequestException(`${field} is required.`);
    return text;
  }

  private filterByGenreTag<T extends { genreTags: unknown }>(rows: T[], genreTag?: string): T[] {
    if (!genreTag) return rows;
    const normalized = genreTag.trim().toLowerCase();
    return rows.filter((row) =>
      Array.isArray(row.genreTags) && row.genreTags.some((tag) => typeof tag === 'string' && tag.trim().toLowerCase() === normalized),
    );
  }

  private async invalidateProjectCaches(projectId: string) {
    await Promise.all([
      this.cacheService.deleteProjectRecallResults(projectId),
      this.cacheService.deleteProjectSnapshot(projectId),
    ]);
  }
}
