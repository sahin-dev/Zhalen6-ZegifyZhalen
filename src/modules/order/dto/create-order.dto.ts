import { IsIn, IsOptional, IsString } from 'class-validator';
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
