CREATE TABLE "MarketSnapshot" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "projectId" UUID NOT NULL,
    "platformTarget" VARCHAR(80) NOT NULL,
    "genreTags" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "queryScope" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "summary" TEXT,
    "sourceType" VARCHAR(50) NOT NULL DEFAULT 'manual',
    "sourceTrace" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "status" VARCHAR(50) NOT NULL DEFAULT 'active',
    "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketSnapshot_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ComparableWork" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "projectId" UUID NOT NULL,
    "marketSnapshotId" UUID,
    "title" VARCHAR(255) NOT NULL,
    "authorName" VARCHAR(120),
    "platform" VARCHAR(80),
    "genreTags" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "wordCountRange" VARCHAR(80),
    "heatSignals" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "userNotes" TEXT,
    "sourceType" VARCHAR(50) NOT NULL DEFAULT 'manual',
    "sourceTrace" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "status" VARCHAR(50) NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ComparableWork_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DeconstructionNote" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "projectId" UUID NOT NULL,
    "comparableWorkId" UUID,
    "title" VARCHAR(255) NOT NULL,
    "noteType" VARCHAR(80) NOT NULL,
    "chapterRange" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "content" TEXT NOT NULL,
    "extractedSignals" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "sourceTrace" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "status" VARCHAR(50) NOT NULL DEFAULT 'draft',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DeconstructionNote_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "StoryMaterial" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "projectId" UUID NOT NULL,
    "materialType" VARCHAR(80) NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "platformTarget" VARCHAR(80),
    "genreTags" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "summary" TEXT NOT NULL,
    "structure" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "fitCriteria" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "risks" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "sourceNoteIds" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "sourceTrace" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "status" VARCHAR(50) NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoryMaterial_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "MarketSnapshot_project_status_captured_idx" ON "MarketSnapshot"("projectId", "status", "capturedAt");
CREATE INDEX "MarketSnapshot_project_platform_idx" ON "MarketSnapshot"("projectId", "platformTarget");
CREATE INDEX "ComparableWork_project_status_updated_idx" ON "ComparableWork"("projectId", "status", "updatedAt");
CREATE INDEX "ComparableWork_project_market_idx" ON "ComparableWork"("projectId", "marketSnapshotId");
CREATE INDEX "ComparableWork_project_platform_idx" ON "ComparableWork"("projectId", "platform");
CREATE INDEX "DeconstructionNote_project_status_updated_idx" ON "DeconstructionNote"("projectId", "status", "updatedAt");
CREATE INDEX "DeconstructionNote_project_note_status_idx" ON "DeconstructionNote"("projectId", "noteType", "status");
CREATE INDEX "DeconstructionNote_project_work_idx" ON "DeconstructionNote"("projectId", "comparableWorkId");
CREATE INDEX "StoryMaterial_project_type_status_idx" ON "StoryMaterial"("projectId", "materialType", "status");
CREATE INDEX "StoryMaterial_project_status_updated_idx" ON "StoryMaterial"("projectId", "status", "updatedAt");
CREATE INDEX "StoryMaterial_project_platform_idx" ON "StoryMaterial"("projectId", "platformTarget");

ALTER TABLE "MarketSnapshot" ADD CONSTRAINT "MarketSnapshot_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ComparableWork" ADD CONSTRAINT "ComparableWork_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ComparableWork" ADD CONSTRAINT "ComparableWork_marketSnapshotId_fkey" FOREIGN KEY ("marketSnapshotId") REFERENCES "MarketSnapshot"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "DeconstructionNote" ADD CONSTRAINT "DeconstructionNote_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DeconstructionNote" ADD CONSTRAINT "DeconstructionNote_comparableWorkId_fkey" FOREIGN KEY ("comparableWorkId") REFERENCES "ComparableWork"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "StoryMaterial" ADD CONSTRAINT "StoryMaterial_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
