import {
  IsEmail,
  IsString,
  MinLength,
  IsOptional,
  Matches,
  IsIn,
  IsBoolean,
  Equals,
} from 'class-validator';
import { Transform } from 'class-transformer';

export class SignUpDto {
  @IsString()
  @MinLength(2)
  full_name: string;

  @IsEmail()
  email: string;

  // A blank phone field from the app means "not provided".
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() === '' ? undefined : value,
  )
  @IsOptional()
  @Matches(/^\+?[1-9]\d{6,14}$/, {
    message: 'phone must be a valid international phone number',
  })
  phone?: string;

  @IsString()
  @MinLength(8)
  password: string;

  @IsOptional()
  @IsString()
  confirm_password?: string;

  @IsOptional()
  @IsIn(['BUYER', 'SELLER'])
  role?: 'BUYER' | 'SELLER';

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @IsString()
  avatar_url?: string;

  @IsBoolean()
  @Equals(true, {
    message:
      'You must accept the Terms and Privacy Policy to create an account',
  })
  accepted_terms: true;
}
