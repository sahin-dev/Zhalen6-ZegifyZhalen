import { IsString, MinLength, MaxLength } from 'class-validator';

export class ConfirmGooglePromotionDto {
  @IsString()
  @MinLength(16)
  @MaxLength(4096)
  purchase_token: string;
}
