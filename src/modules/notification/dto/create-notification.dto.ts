import {
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class CreateNotificationDto {
  @IsUUID()
  user_id: string;

  @IsString()
  @MaxLength(120)
  title: string;

  @IsString()
  @MaxLength(1000)
  text: string;

  /** Optional id of the order/conversation/ticket the app should open. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  reference_id?: string;

  @IsIn([
    'account_created',
    'order_updated',
    'message_received',
    'promotion_updated',
    'seller_verification_updated',
    'support_updated',
  ])
  type:
    | 'account_created'
    | 'order_updated'
    | 'message_received'
    | 'promotion_updated'
    | 'seller_verification_updated'
    | 'support_updated';

  @IsArray()
  @IsIn(['Email', 'Firebase'], { each: true })
  channels: ('Email' | 'Firebase')[];
}
