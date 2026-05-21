import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

export interface CollectStateSliceRequest {
  projectId: string;
  agentRunId?: string;
  chapterId?: string;
  chapterNo?: number;
  participants?: unknown;
  locations?: unknown;
  items?: unknown;
  rules?: unknown;
  foreshadowIds?: unknown;
}

export interface StateSliceSourceTrace {
  sourceType: string;
  sourceId: string;
  projectId: string;
  chapterNo?: number | null;
  status?: string | null;
  selector?: string | null;
}

export interface StateSliceOutput {
  target: {
    chapterId?: string;
    chapterNo: number;
  };
  selectors: {
    participants: string[];
    locations: string[];
    items: string[];
    rules: string[];
    foreshadowIds: string[];
  };
  verified: {
    characterStates: Array<Record<string, unknown>>;
    relationships: Array<Record<string, unknown>>;
    timelineEvents: Array<Record<string, unknown>>;
    lorebookEntries: Array<Record<string, unknown>>;
    foreshadowTracks: Array<Record<string, unknown>>;
  };
  planned: {
    timelineEvents: Array<Record<string, unknown>>;
    foreshadowTracks: Array<Record<string, unknown>>;
  };
  diagnostics: {
    warnings: string[];
    counts: Record<string, number>;
    noFutureFacts: true;
    plannedAndVerifiedSeparated: true;
  };
  sourceTrace: {
    sourceType: 'state_slice';
    originTool: 'collect_state_slice' | 'state_slice_service';
    agentRunId?: string;
    projectId: string;
    chapterId?: string;
    chapterNo: number;
    selectors: StateSliceOutput['selectors'];
  };
}

type ChapterTarget = { id: string; chapterNo: number };

@Injectable()
export class StateSliceService {
  constructor(private readonly prisma: PrismaService) {}

  async collect(input: CollectStateSliceRequest, originTool: StateSliceOutput['sourceTrace']['originTool'] = 'state_slice_service'): Promise<StateSliceOutput> {
    const target = await this.resolveChapterTarget(input);
    const selectors = {
      participants: this.uniqueStrings(input.participants),
      locations: this.uniqueStrings(input.locations),
      items: this.uniqueStrings(input.items),
      rules: this.uniqueStrings(input.rules),
      foreshadowIds: this.uniqueStrings(input.foreshadowIds),
    };
    const warnings = [
      ...(!selectors.participants.length ? ['No structured participants were provided; character state and relationship slices are empty.'] : []),
      ...(!selectors.locations.length && !selectors.items.length && !selectors.rules.length ? ['No structured locations/items/rules were provided; lorebook slice is limited to explicit foreshadow/window data.'] : []),
    ];

    const [characterStates, relationships, timelineEvents, lorebookEntries, foreshadowTracks] = await Promise.all([
      this.loadCharacterStates(input.projectId, target.chapterNo, selectors.participants),
      this.loadRelationships(input.projectId, selectors.participants),
      this.loadTimelineEvents(input.projectId, target.chapterNo),
      this.loadLorebookEntries(input.projectId, [...selectors.locations, ...selectors.items, ...selectors.rules]),
      this.loadForeshadowTracks(input.projectId, target.chapterNo, selectors.foreshadowIds),
    ]);

    const verifiedTimelineEvents = timelineEvents
      .filter((event) => !this.isPlannedStatus(this.text(event.eventStatus)))
      .filter((event) => this.isBeforeChapter(event.chapterNo, target.chapterNo))
      .filter((event) => this.timelineMatches(event, selectors));
    const plannedTimelineEvents = timelineEvents
      .filter((event) => this.isPlannedStatus(this.text(event.eventStatus)))
      .filter((event) => Number(event.chapterNo) === target.chapterNo)
      .filter((event) => this.timelineMatches(event, selectors, true));
    const verifiedForeshadows = foreshadowTracks.filter((track) => !this.isPlannedStatus(this.text(track.status)));
    const plannedForeshadows = foreshadowTracks.filter((track) => this.isPlannedStatus(this.text(track.status)));

    const output: StateSliceOutput = {
      target: { chapterId: target.id, chapterNo: target.chapterNo },
      selectors,
      verified: {
        characterStates: characterStates.map((row) => this.characterState(row, input.projectId)),
        relationships: relationships.map((row) => this.relationship(row, input.projectId)),
        timelineEvents: verifiedTimelineEvents.map((row) => this.timelineEvent(row, input.projectId, 'verified_timeline_event')),
        lorebookEntries: lorebookEntries.map((row) => this.lorebookEntry(row, input.projectId)),
        foreshadowTracks: verifiedForeshadows.map((row) => this.foreshadowTrack(row, input.projectId, 'verified_foreshadow_track')),
      },
      planned: {
        timelineEvents: plannedTimelineEvents.map((row) => this.timelineEvent(row, input.projectId, 'planned_timeline_event')),
        foreshadowTracks: plannedForeshadows.map((row) => this.foreshadowTrack(row, input.projectId, 'planned_foreshadow_track')),
      },
      diagnostics: {
        warnings,
        counts: {},
        noFutureFacts: true,
        plannedAndVerifiedSeparated: true,
      },
      sourceTrace: {
        sourceType: 'state_slice',
        originTool,
        agentRunId: input.agentRunId,
        projectId: input.projectId,
        chapterId: target.id,
        chapterNo: target.chapterNo,
        selectors,
      },
    };
    output.diagnostics.counts = {
      verifiedCharacterStates: output.verified.characterStates.length,
      verifiedRelationships: output.verified.relationships.length,
      verifiedTimelineEvents: output.verified.timelineEvents.length,
      verifiedLorebookEntries: output.verified.lorebookEntries.length,
      verifiedForeshadowTracks: output.verified.foreshadowTracks.length,
      plannedTimelineEvents: output.planned.timelineEvents.length,
      plannedForeshadowTracks: output.planned.foreshadowTracks.length,
    };
    return output;
  }

  private async resolveChapterTarget(input: CollectStateSliceRequest): Promise<ChapterTarget> {
    if (input.chapterId) {
      const chapter = await this.prisma.chapter.findFirst({
        where: { id: input.chapterId, projectId: input.projectId },
        select: { id: true, chapterNo: true },
      });
      if (!chapter) throw new Error(`collect_state_slice chapterId is not in project: ${input.chapterId}`);
      return chapter;
    }
    const chapterNo = this.positiveInt(input.chapterNo, 'chapterNo');
    const chapter = await this.prisma.chapter.findFirst({
      where: { projectId: input.projectId, chapterNo },
      select: { id: true, chapterNo: true },
    });
    if (!chapter) throw new Error(`collect_state_slice chapterNo is not in project: ${chapterNo}`);
    return chapter;
  }

  private async loadCharacterStates(projectId: string, chapterNo: number, participants: string[]): Promise<Array<Record<string, unknown>>> {
    if (!participants.length) return [];
    const rows = await this.prisma.characterStateSnapshot.findMany({
      where: {
        projectId,
        characterName: { in: participants },
        OR: [{ chapterNo: { lte: chapterNo } }, { chapterNo: null }],
      },
      orderBy: [{ chapterNo: 'desc' }, { updatedAt: 'desc' }],
      take: 160,
    });
    const seen = new Set<string>();
    const participantSet = new Set(participants);
    return rows
      .filter((row) => this.text(row.projectId) === projectId)
      .filter((row) => participantSet.has(this.text(row.characterName)))
      .filter((row) => this.isAtOrBeforeChapter(row.chapterNo, chapterNo))
      .filter((row) => !this.isInactiveStatus(this.text(row.status)))
      .filter((row) => {
        const key = `${this.text(row.characterName)}:${this.text(row.stateType)}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 40);
  }

  private async loadRelationships(projectId: string, participants: string[]): Promise<Array<Record<string, unknown>>> {
    if (participants.length < 2) return [];
    const rows = await this.prisma.relationshipEdge.findMany({
      where: {
        projectId,
        status: 'active',
        OR: [
          { characterAName: { in: participants } },
          { characterBName: { in: participants } },
        ],
      },
      orderBy: [{ updatedAt: 'desc' }],
      take: 80,
    });
    const participantSet = new Set(participants);
    return rows
      .filter((row) => this.text(row.projectId) === projectId)
      .filter((row) => this.text(row.status) === 'active')
      .filter((row) => participantSet.has(this.text(row.characterAName)) && participantSet.has(this.text(row.characterBName)))
      .slice(0, 20);
  }

  private async loadTimelineEvents(projectId: string, chapterNo: number): Promise<Array<Record<string, unknown>>> {
    const rows = await this.prisma.timelineEvent.findMany({
      where: {
        projectId,
        OR: [
          { chapterNo: { lte: chapterNo } },
          { chapterNo: null },
        ],
      },
      orderBy: [{ chapterNo: 'desc' }, { updatedAt: 'desc' }],
      take: 120,
    });
    return rows
      .filter((row) => this.text(row.projectId) === projectId)
      .filter((row) => this.isAtOrBeforeChapter(row.chapterNo, chapterNo))
      .filter((row) => !this.isInactiveStatus(this.text(row.eventStatus)));
  }

  private async loadLorebookEntries(projectId: string, names: string[]): Promise<Array<Record<string, unknown>>> {
    if (!names.length) return [];
    const rows = await this.prisma.lorebookEntry.findMany({
      where: {
        projectId,
        status: 'active',
        title: { in: names },
      },
      orderBy: [{ priority: 'desc' }, { updatedAt: 'desc' }],
      take: 40,
    });
    const nameSet = new Set(names);
    return rows
      .filter((row) => this.text(row.projectId) === projectId)
      .filter((row) => this.text(row.status) === 'active')
      .filter((row) => nameSet.has(this.text(row.title)))
      .slice(0, 40);
  }

  private async loadForeshadowTracks(projectId: string, chapterNo: number, foreshadowIds: string[]): Promise<Array<Record<string, unknown>>> {
    const where = foreshadowIds.length
      ? { projectId, id: { in: foreshadowIds } }
      : {
        projectId,
        OR: [
          { chapterNo },
          { firstSeenChapterNo: { lte: chapterNo }, lastSeenChapterNo: { gte: chapterNo } },
          { firstSeenChapterNo: { lte: chapterNo }, lastSeenChapterNo: null },
        ],
      };
    const rows = await this.prisma.foreshadowTrack.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }],
      take: 60,
    });
    return rows
      .filter((row) => this.text(row.projectId) === projectId)
      .filter((row) => this.foreshadowMatches(row, chapterNo, foreshadowIds))
      .filter((row) => {
        const firstSeen = Number(row.firstSeenChapterNo);
        return !Number.isInteger(firstSeen) || firstSeen <= chapterNo;
      });
  }

  private timelineMatches(row: Record<string, unknown>, selectors: StateSliceOutput['selectors'], includeCurrentPlanned = false): boolean {
    if (!selectors.participants.length && !selectors.locations.length) return includeCurrentPlanned;
    const participantSet = new Set(selectors.participants);
    const locationSet = new Set(selectors.locations);
    const participants = this.uniqueStrings(row.participants);
    const locationName = this.text(row.locationName);
    return participants.some((participant) => participantSet.has(participant))
      || (locationName ? locationSet.has(locationName) : false);
  }

  private characterState(row: Record<string, unknown>, projectId: string): Record<string, unknown> {
    return {
      id: row.id,
      characterId: row.characterId,
      characterName: row.characterName,
      stateType: row.stateType,
      stateValue: row.stateValue,
      summary: row.summary,
      status: row.status,
      chapterNo: row.chapterNo,
      sourceTrace: this.sourceTrace('character_state_snapshot', row, projectId, this.text(row.characterName)),
    };
  }

  private relationship(row: Record<string, unknown>, projectId: string): Record<string, unknown> {
    return {
      id: row.id,
      characterAName: row.characterAName,
      characterBName: row.characterBName,
      relationType: row.relationType,
      publicState: row.publicState,
      hiddenState: row.hiddenState,
      conflictPoint: row.conflictPoint,
      emotionalArc: row.emotionalArc,
      status: row.status,
      sourceTrace: this.sourceTrace('relationship_edge', row, projectId, `${this.text(row.characterAName)}|${this.text(row.characterBName)}`),
    };
  }

  private timelineEvent(row: Record<string, unknown>, projectId: string, sourceType: string): Record<string, unknown> {
    return {
      id: row.id,
      title: row.title,
      eventTime: row.eventTime,
      locationName: row.locationName,
      participants: this.uniqueStrings(row.participants),
      cause: row.cause,
      result: row.result,
      impactScope: row.impactScope,
      isPublic: row.isPublic,
      knownBy: this.uniqueStrings(row.knownBy),
      unknownBy: this.uniqueStrings(row.unknownBy),
      eventStatus: row.eventStatus,
      chapterNo: row.chapterNo,
      sourceTrace: this.sourceTrace(sourceType, row, projectId, this.text(row.title)),
    };
  }

  private lorebookEntry(row: Record<string, unknown>, projectId: string): Record<string, unknown> {
    return {
      id: row.id,
      title: row.title,
      entryType: row.entryType,
      summary: row.summary,
      content: this.truncate(this.text(row.content), 900),
      tags: row.tags,
      sourceTrace: this.sourceTrace('lorebook_entry', row, projectId, this.text(row.title)),
    };
  }

  private foreshadowTrack(row: Record<string, unknown>, projectId: string, sourceType: string): Record<string, unknown> {
    return {
      id: row.id,
      title: row.title,
      detail: row.detail,
      status: row.status,
      scope: row.scope,
      chapterNo: row.chapterNo,
      firstSeenChapterNo: row.firstSeenChapterNo,
      lastSeenChapterNo: row.lastSeenChapterNo,
      sourceTrace: this.sourceTrace(sourceType, row, projectId, this.text(row.title)),
    };
  }

  private sourceTrace(sourceType: string, row: Record<string, unknown>, projectId: string, selector?: string | null): StateSliceSourceTrace {
    return {
      sourceType,
      sourceId: this.text(row.id),
      projectId,
      chapterNo: typeof row.chapterNo === 'number' ? row.chapterNo : null,
      status: this.text(row.status ?? row.eventStatus),
      selector: selector ?? null,
    };
  }

  private isPlannedStatus(value: string): boolean {
    return value === 'planned';
  }

  private isInactiveStatus(value: string): boolean {
    return ['archived', 'deleted', 'rejected'].includes(value);
  }

  private isAtOrBeforeChapter(value: unknown, chapterNo: number): boolean {
    if (value === null || value === undefined) return true;
    const numeric = Number(value);
    return Number.isInteger(numeric) && numeric <= chapterNo;
  }

  private isBeforeChapter(value: unknown, chapterNo: number): boolean {
    if (value === null || value === undefined) return true;
    const numeric = Number(value);
    return Number.isInteger(numeric) && numeric < chapterNo;
  }

  private foreshadowMatches(row: Record<string, unknown>, chapterNo: number, foreshadowIds: string[]): boolean {
    if (foreshadowIds.length) return foreshadowIds.includes(this.text(row.id));
    const rowChapterNo = Number(row.chapterNo);
    if (Number.isInteger(rowChapterNo) && rowChapterNo === chapterNo) return true;
    const firstSeen = Number(row.firstSeenChapterNo);
    if (Number.isInteger(firstSeen) && firstSeen > chapterNo) return false;
    const lastSeen = Number(row.lastSeenChapterNo);
    return Number.isInteger(firstSeen) && (!Number.isInteger(lastSeen) || lastSeen >= chapterNo);
  }

  private uniqueStrings(value: unknown): string[] {
    if (typeof value === 'string' && value.trim()) return [value.trim()];
    return Array.isArray(value)
      ? [...new Set(value.map((item) => this.text(item)).filter(Boolean))]
      : [];
  }

  private positiveInt(value: unknown, path: string): number {
    const numeric = Number(value);
    if (!Number.isInteger(numeric) || numeric < 1) throw new Error(`${path} must be a positive integer.`);
    return numeric;
  }

  private text(value: unknown): string {
    if (typeof value === 'string') return value.trim();
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return '';
  }

  private truncate(value: string, limit: number): string {
    return value.length > limit ? `${value.slice(0, limit)}...` : value;
  }
}
