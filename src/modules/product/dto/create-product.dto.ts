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

export class CreateProductDto {
  @IsString()
  title: string;
  @IsString()
  description: string;
  @IsArray()
  @IsUrl({ require_protocol: true }, { each: true })
  image_urls: string[];
  @IsNumber()
  @Min(1)
  price: number;
  /** Ignored (derived) when `size_stocks` is non-empty. */
  @ValidateIf((dto: CreateProductDto) => !hasSizeStocks(dto))
  @IsString()
  sizes: string;

  /** Ignored (derived as the sum) when `size_stocks` is non-empty. */
  @ValidateIf((dto: CreateProductDto) => !hasSizeStocks(dto))
  @IsInt()
  @Min(0)
  stock: number;

  /** Per-size stock; non-empty switches the product to per-size tracking. */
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

  @IsUUID()
  brand_id: string;
  @IsUUID()
  category_id: string;
}
