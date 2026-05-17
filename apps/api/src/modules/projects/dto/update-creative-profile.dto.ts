import { IsArray, IsIn, IsInt, IsObject, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import {
  PLATFORM_PLANNING_PROFILE_KEYS,
  type CustomPlatformPlanningProfileInput,
} from '../../agent-tools/tools/platform-planning-profiles';

export interface CreativeProfileGenerationDefaults extends Record<string, unknown> {
  platformPlanningProfile?: CustomPlatformPlanningProfileInput;
}

export class UpdateCreativeProfileDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  audienceType?: string | null;

  @IsOptional()
  @IsString()
  @IsIn(PLATFORM_PLANNING_PROFILE_KEYS)
  @MaxLength(80)
  platformTarget?: string | null;

  @IsOptional()
  @IsArray()
  sellingPoints?: string[] | null;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  pacingPreference?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  targetWordCount?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  chapterWordCount?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  contentRating?: string | null;

  @IsOptional()
  @IsObject()
  centralConflict?: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  generationDefaults?: CreativeProfileGenerationDefaults;

  @IsOptional()
  @IsObject()
  validationDefaults?: Record<string, unknown>;
}
