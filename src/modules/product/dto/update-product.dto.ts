import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { SizeStockDto } from './size-stock.dto';

const hasSizeStocks = (dto: { size_stocks?: unknown[] }) =>
  Array.isArray(dto.size_stocks) && dto.size_stocks.length > 0;

export class UpdateProductDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsArray()
  @IsUrl({ require_protocol: true }, { each: true })
  image_urls?: string[];

  @IsOptional()
  @IsNumber()
  @Min(1)
  price?: number;

  /** Ignored (derived) when `size_stocks` is non-empty. */
  @IsOptional()
  @ValidateIf((dto: UpdateProductDto) => !hasSizeStocks(dto))
  @IsString()
  sizes?: string;

  /**
   * Ignored (derived) when `size_stocks` is non-empty. Rejected for a product
   * that tracks stock per size unless `size_stocks` is sent too.
   */
  @IsOptional()
  @ValidateIf((dto: UpdateProductDto) => !hasSizeStocks(dto))
  @IsInt()
  @Min(0)
  stock?: number;

  /** Non-empty: per-size tracking. []: turns per-size tracking off. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => SizeStockDto)
  @ArrayUnique((entry: SizeStockDto) =>
    typeof entry?.size === 'string' ? entry.size.trim().toLowerCase() : entry,
  )
  size_stocks?: SizeStockDto[];

  @IsOptional()
  @IsBoolean()
  is_featured?: boolean;

  @IsOptional()
  @IsBoolean()
  is_exclusive?: boolean;

  @IsOptional()
  @IsUrl({ require_protocol: true })
  verification_document_url?: string;

  @IsOptional()
  @IsUUID()
  brand_id?: string;

  @IsOptional()
  @IsUUID()
  category_id?: string;
}
