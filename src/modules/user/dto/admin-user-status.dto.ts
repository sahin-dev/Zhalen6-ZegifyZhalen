import { IsBoolean } from 'class-validator';

export class AdminUserStatusDto {
  @IsBoolean()
  is_blocked: boolean;
}
