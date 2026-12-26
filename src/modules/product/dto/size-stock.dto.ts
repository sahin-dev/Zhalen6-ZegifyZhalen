import { Transform } from 'class-transformer';
import { IsInt, IsString, Length, Matches, Min } from 'class-validator';

/** One size and its stock; `,` `|` `/` separate sizes in `sizes`. */
export class SizeStockDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 50)
  @Matches(/^[^,|/]+$/, {
    message: 'size must not contain , | or /',
  })
  size: string;

  @IsInt()
  @Min(0)
  stock: number;
}
