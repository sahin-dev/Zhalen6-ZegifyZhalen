import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Same fields as CreateCategoryDto, all optional; also accepts a `logo` file. */
export class UpdateCategoryDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  title?: string;

  /** Material icon name or icon image URL; send an empty string to clear. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  icon?: string | null;
}
