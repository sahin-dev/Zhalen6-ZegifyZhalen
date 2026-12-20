import {
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateConversationDto {
  @IsUUID()
  seller_id: string;
}

export class SendMessageDto {
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  text: string;

  /** Client-generated id echoed in `message:new` for optimistic UIs. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  client_id?: string;
}
