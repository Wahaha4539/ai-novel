import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class ListComparableWorksQueryDto {
  @IsOptional()
  @IsUUID()
  marketSnapshotId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  platform?: string;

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
