import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/**
 * Accepted as JSON or multipart/form-data. With multipart, an optional `logo`
 * image file (JPEG, PNG or WebP, max 2 MB) is stored as the category logo.
 */
export class CreateCategoryDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  title: string;

  /** Material icon name (e.g. `devices`) or an icon image URL. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  icon?: string | null;
}
