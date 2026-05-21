import { IsArray, IsObject, IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';

export class UpdateComparableWorkDto {
  @IsOptional()
  @IsUUID()
  marketSnapshotId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  authorName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  platform?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  genreTags?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(80)
  wordCountRange?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  heatSignals?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  userNotes?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  sourceType?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  sourceTrace?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  status?: string;
}
