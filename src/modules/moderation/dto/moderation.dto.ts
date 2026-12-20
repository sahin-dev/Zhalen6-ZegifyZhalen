import {
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  IsInt,
  Min,
  Max,
  MaxLength,
  MinLength,
} from 'class-validator';

export enum ReportTargetType {
  USER = 'USER',
  MESSAGE = 'MESSAGE',
  REVIEW = 'REVIEW',
  PRODUCT = 'PRODUCT',
}

export enum ReportStatus {
  OPEN = 'OPEN',
  REVIEWING = 'REVIEWING',
  ACTIONED = 'ACTIONED',
  DISMISSED = 'DISMISSED',
}

export class CreateReportDto {
  @IsEnum(ReportTargetType)
  target_type: ReportTargetType;

  @IsUUID()
  target_id: string;

  @IsString()
  @MinLength(3)
  @MaxLength(120)
  reason: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  details?: string;
}

export class UpdateReportStatusDto {
  @IsEnum(ReportStatus)
  status: ReportStatus;
}

export enum ReportAction { SUSPEND = 'SUSPEND', BAN = 'BAN', DISMISS = 'DISMISS' }
export class ReportActionDto {
  @IsEnum(ReportAction)
  action: ReportAction;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  days?: number;
}
