import { IsOptional, IsString, MaxLength } from 'class-validator';

export class ListPlotMechanismCandidatesQueryDto {
  @IsOptional()
  @IsString()
  requestedCategories?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  limit?: string;
}
