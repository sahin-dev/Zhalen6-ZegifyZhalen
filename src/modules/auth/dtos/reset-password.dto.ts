import { IsEmail, IsString, Length, MinLength } from 'class-validator';

export class ResetPasswordDto {
  @IsEmail()
  email: string;

  /** The code verified via /auth/verify-otp; proves the caller received it. */
  @IsString()
  @Length(6, 6)
  otp: string;

  @IsString()
  @MinLength(8)
  new_password: string;

  @IsString()
  @MinLength(8)
  confirm_password: string;
}
