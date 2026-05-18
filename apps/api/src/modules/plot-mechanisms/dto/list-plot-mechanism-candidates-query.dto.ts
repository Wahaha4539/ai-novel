import { IsOptional, IsString, MaxLength } from 'class-validator';

export class ListPlotMechanismCandidatesQueryDto {
  @IsOptional()
  @IsString()
  requestedCategories?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  limit?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  limitPerCategory?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  maxTotal?: string;
}
