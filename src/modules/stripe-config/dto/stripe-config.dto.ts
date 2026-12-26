import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dtos';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Changing where payments go requires the admin to re-enter their password. */
export class StripePasswordConfirmationDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  current_password!: string;
}

export class CreateStripeConfigDto extends StripePasswordConfirmationDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  label!: string;

  @Transform(trim)
  @Matches(/^(sk|rk)_(live|test)_[A-Za-z0-9]{10,}$/, {
    message: 'secret_key must be a Stripe secret (sk_) or restricted (rk_) key',
  })
  secret_key!: string;

  @IsOptional()
  @Transform(trim)
  @Matches(/^pk_(live|test)_[A-Za-z0-9]{10,}$/, {
    message: 'publishable_key must be a Stripe publishable key (pk_)',
  })
  publishable_key?: string;

  @IsOptional()
  @Transform(trim)
  @Matches(/^whsec_[A-Za-z0-9]{10,}$/, {
    message: 'webhook_secret must be a Stripe webhook signing secret (whsec_)',
  })
  webhook_secret?: string;

  @IsOptional()
  @Transform(trim)
  @Matches(/^[A-Za-z]{3}$/, { message: 'currency must be a 3-letter ISO code' })
  currency?: string;
}

export class UpdateStripeConfigDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  label?: string;

  /** Key rotation only: the new key must belong to the same Stripe account. */
  @IsOptional()
  @Transform(trim)
  @Matches(/^(sk|rk)_(live|test)_[A-Za-z0-9]{10,}$/, {
    message: 'secret_key must be a Stripe secret (sk_) or restricted (rk_) key',
  })
  secret_key?: string;

  @IsOptional()
  @Transform(trim)
  @Matches(/^(pk_(live|test)_[A-Za-z0-9]{10,})?$/, {
    message: 'publishable_key must be a Stripe publishable key (pk_)',
  })
  publishable_key?: string;

  @IsOptional()
  @Transform(trim)
  @Matches(/^(whsec_[A-Za-z0-9]{10,})?$/, {
    message: 'webhook_secret must be a Stripe webhook signing secret (whsec_)',
  })
  webhook_secret?: string;

  @IsOptional()
  @Transform(trim)
  @Matches(/^[A-Za-z]{3}$/, { message: 'currency must be a 3-letter ISO code' })
  currency?: string;

  /** Required when secret_key, webhook_secret or currency change. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  current_password?: string;
}

export class RemoveConnectedAccountsDto extends StripePasswordConfirmationDto {
  @IsIn(['stale', 'all'])
  scope!: 'stale' | 'all';

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class RemoveSellerAccountDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class ConnectedAccountsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(['all', 'current', 'stale'])
  status?: 'all' | 'current' | 'stale';

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class StripeRemovalsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(['QUEUED', 'PROCESSING', 'COMPLETED', 'PAYOUT_FAILED'])
  status?: 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'PAYOUT_FAILED';

  @IsOptional()
  @IsString()
  @MaxLength(64)
  batch_id?: string;
}
