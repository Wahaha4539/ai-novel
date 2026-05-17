import { IsArray, IsOptional, IsString, ValidateIf } from 'class-validator';

export class ImportPlotMechanismSeedsDto {
  @IsOptional()
  @IsString()
  markdown?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  seeds?: unknown[];
}
