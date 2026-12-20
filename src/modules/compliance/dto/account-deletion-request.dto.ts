import { IsEmail, IsString, MinLength } from 'class-validator';

export class AccountDeletionRequestDto {
  @IsEmail()
  email: string;

  @IsString()
  @MinLength(1)
  password: string;
}
