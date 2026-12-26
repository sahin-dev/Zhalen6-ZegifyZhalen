import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dtos';

const ORDER_STATUSES = [
  'pending',
  'accepted',
  'on_the_way',
  'cancelled',
  'waiting_for_admin_approval',
  'approved',
  'rejected',
  'completed',
] as const;

export class OrderQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(ORDER_STATUSES)
  status?: (typeof ORDER_STATUSES)[number];
}

export class CreateOrderDto {
  @IsString()
  delivery_address: string;

  /**
   * Optional subset of the caller's cart to order. Only these items are
   * ordered and removed from the cart; omit it to check out the whole cart.
   */
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  cart_item_ids?: string[];
}

/** Orders one product directly, without touching the cart. */
export class BuyNowDto {
  @IsUUID()
  product_id: string;

  @IsInt()
  @Min(1)
  quantity: number;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  selected_size?: string;

  @IsString()
  delivery_address: string;
}

export class BuyNowQuoteQueryDto {
  @IsUUID()
  product_id: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity: number;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  selected_size?: string;
}

export class UpdateOrderStatusDto {
  @IsIn(ORDER_STATUSES)
  status:
    | 'pending'
    | 'accepted'
    | 'on_the_way'
    | 'cancelled'
    | 'waiting_for_admin_approval'
    | 'approved'
    | 'rejected'
    | 'completed';
}

export class RejectOrderDto {
  @IsString()
  reason: string;
}

export class CreateRefundDto {
  @IsString()
  reason: string;
}

export class ReviewRefundDto {
  @IsIn(['APPROVED', 'REJECTED', 'COMPLETED'])
  status: 'APPROVED' | 'REJECTED' | 'COMPLETED';

  @IsOptional()
  @IsString()
  admin_note?: string;
}

export class RefundQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(['REQUESTED', 'APPROVED', 'REJECTED', 'COMPLETED'])
  refund_status?: 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'COMPLETED';
}
