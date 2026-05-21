import { IsOptional, IsString, MaxLength } from 'class-validator';

export class ListStoryMaterialsQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  materialType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  platformTarget?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  genreTag?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;
}
