import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class ListDeconstructionNotesQueryDto {
  @IsOptional()
  @IsUUID()
  comparableWorkId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  noteType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;
}
