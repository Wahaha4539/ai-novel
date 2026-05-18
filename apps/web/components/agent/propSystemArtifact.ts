export interface PropPlanItemView {
  title: string;
  summary: string;
  propCategory: string;
  secondaryRoles: string[];
  narrativeLevel: string;
  ownerOrFaction: string;
  firstAppearanceSuggestion: string;
  payoffPlan: string;
  constraints: string[];
  riskNotes: string[];
  shouldPersistToStoryBible: boolean;
}

export interface PropStoryBibleCandidateView {
  candidateId: string;
  title: string;
  entryType: string;
  summary: string;
  propCategory: string;
  secondaryRoles: string[];
  narrativeLevel: string;
  ownerOrFaction: string;
  firstAppearanceSuggestion: string;
  payoffPlan: string;
  constraints: string[];
  riskNotes: string[];
}

export interface PropSystemArtifactView {
  scope: string;
  allocationRationale: string;
  bookLevelProps: PropPlanItemView[];
  volumeLevelProps: PropPlanItemView[];
  characterBoundProps: PropPlanItemView[];
  chapterPropGuidelines: Array<{
    title: string;
    narrativeUse: string;
    recommendedScenes: string[];
    constraints: string[];
    riskNotes: string[];
  }>;
  storyBibleCandidates: PropStoryBibleCandidateView[];
  sceneOnlyCandidates: PropPlanItemView[];
  assumptions: string[];
  risks: string[];
  totalPlannedCount: number;
}

export function readPropSystemArtifact(content: unknown): PropSystemArtifactView {
  const data = asRecord(content);
  const propSystem = asRecord(data.propSystem);
  const storyBiblePreview = asRecord(data.storyBiblePreview);
  const bookLevelProps = propItems(propSystem.bookLevelProps);
  const volumeLevelProps = propItems(propSystem.volumeLevelProps);
  const characterBoundProps = propItems(propSystem.characterBoundProps);
  const chapterPropGuidelines = propGuidelines(propSystem.chapterPropGuidelines);
  const sceneOnlyCandidates = propItems(data.sceneOnlyCandidates);
  const storyBibleCandidates = propStoryBibleCandidates(storyBiblePreview.candidates ?? data.candidates);
  return {
    scope: textValue(propSystem.scope, 'book'),
    allocationRationale: textValue(propSystem.allocationRationale, ''),
    bookLevelProps,
    volumeLevelProps,
    characterBoundProps,
    chapterPropGuidelines,
    storyBibleCandidates,
    sceneOnlyCandidates,
    assumptions: stringList(data.assumptions),
    risks: stringList(data.risks),
    totalPlannedCount: bookLevelProps.length + volumeLevelProps.length + characterBoundProps.length + chapterPropGuidelines.length + sceneOnlyCandidates.length,
  };
}

export function propStoryBibleCandidates(value: unknown): PropStoryBibleCandidateView[] {
  return asArray(value).map((item, index) => {
    const candidate = asRecord(item);
    const metadata = asRecord(candidate.metadata);
    const propSystem = asRecord(metadata.propSystem);
    return {
      candidateId: textValue(candidate.candidateId, `candidate-${index + 1}`),
      title: textValue(candidate.title, `Candidate ${index + 1}`),
      entryType: textValue(candidate.entryType, 'setting'),
      summary: textValue(candidate.summary ?? candidate.impactAnalysis, ''),
      propCategory: textValue(propSystem.propCategory, ''),
      secondaryRoles: stringList(propSystem.secondaryRoles),
      narrativeLevel: textValue(propSystem.narrativeLevel, ''),
      ownerOrFaction: textValue(propSystem.ownerOrFaction, ''),
      firstAppearanceSuggestion: textValue(propSystem.firstAppearanceSuggestion, ''),
      payoffPlan: textValue(propSystem.payoffPlan, ''),
      constraints: stringList(propSystem.constraints),
      riskNotes: stringList(propSystem.riskNotes),
    };
  });
}

export function persistablePropCandidateIds(candidates: PropStoryBibleCandidateView[]): string[] {
  return candidates
    .filter((candidate) => candidate.entryType === 'item')
    .map((candidate) => candidate.candidateId)
    .filter(Boolean);
}

function propItems(value: unknown): PropPlanItemView[] {
  return asArray(value).map((item, index) => {
    const record = asRecord(item);
    return {
      title: textValue(record.title, `Prop ${index + 1}`),
      summary: textValue(record.summary, ''),
      propCategory: textValue(record.propCategory, ''),
      secondaryRoles: stringList(record.secondaryRoles),
      narrativeLevel: textValue(record.narrativeLevel, ''),
      ownerOrFaction: textValue(record.ownerOrFaction, ''),
      firstAppearanceSuggestion: textValue(record.firstAppearanceSuggestion, ''),
      payoffPlan: textValue(record.payoffPlan, ''),
      constraints: stringList(record.constraints),
      riskNotes: stringList(record.riskNotes),
      shouldPersistToStoryBible: record.shouldPersistToStoryBible === true,
    };
  });
}

function propGuidelines(value: unknown): PropSystemArtifactView['chapterPropGuidelines'] {
  return asArray(value).map((item, index) => {
    const record = asRecord(item);
    return {
      title: textValue(record.title, `Guideline ${index + 1}`),
      narrativeUse: textValue(record.narrativeUse, ''),
      recommendedScenes: stringList(record.recommendedScenes),
      constraints: stringList(record.constraints),
      riskNotes: stringList(record.riskNotes),
    };
  });
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function textValue(value: unknown, fallback: string): string {
  if (typeof value === 'string') return value.trim() || fallback;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return fallback;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? [...new Set(value.map((item) => textValue(item, '')).filter(Boolean))]
    : [];
}
