import { IsArray, IsObject, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';

export class CreateStoryMaterialDto {
  @IsString()
  @MaxLength(80)
  materialType!: string;

  @IsString()
  @MaxLength(255)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  platformTarget?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  genreTags?: string[];

  @IsString()
  summary!: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  structure?: Record<string, unknown>;

  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  fitCriteria?: Record<string, unknown>;

  @IsOptional()
  @IsArray()
  risks?: unknown[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  sourceNoteIds?: string[];

  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  sourceTrace?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  status?: string;
}
