import { IsObject, IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';

export class CreateDeconstructionNoteDto {
  @IsOptional()
  @IsUUID()
  comparableWorkId?: string;

  @IsString()
  @MaxLength(255)
  title!: string;

  @IsString()
  @MaxLength(80)
  noteType!: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  chapterRange?: Record<string, unknown>;

  @IsString()
  content!: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  extractedSignals?: Record<string, unknown>;

  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  sourceTrace?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  status?: string;
}
