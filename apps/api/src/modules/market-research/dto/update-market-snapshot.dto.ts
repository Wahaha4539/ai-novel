import { IsArray, IsObject, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';

export class UpdateMarketSnapshotDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  platformTarget?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  genreTags?: string[];

  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  queryScope?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  summary?: string;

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
