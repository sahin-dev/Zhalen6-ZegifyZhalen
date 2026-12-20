import { IsString, Matches } from 'class-validator';

export class ConfirmApplePromotionDto {
  @IsString()
  @Matches(/^[0-9]{1,30}$/)
  transaction_id: string;
}
