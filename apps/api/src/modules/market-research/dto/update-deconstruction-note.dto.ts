import { IsObject, IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';

export class UpdateDeconstructionNoteDto {
  @IsOptional()
  @IsUUID()
  comparableWorkId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  noteType?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  chapterRange?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  content?: string;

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
