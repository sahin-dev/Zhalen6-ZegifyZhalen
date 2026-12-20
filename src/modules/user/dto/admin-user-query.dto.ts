import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dtos';

export class AdminUserQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(['BUYER', 'SELLER', 'CHECKER', 'ADMIN', 'SUPER_ADMIN'])
  role?: 'BUYER' | 'SELLER' | 'CHECKER' | 'ADMIN' | 'SUPER_ADMIN';

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(100)
  search?: string;
}
