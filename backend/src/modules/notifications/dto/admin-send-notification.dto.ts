import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsEnum,
  IsInt,
  IsMongoId,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
export enum AdminNotificationAudience {
  All = 'ALL',
  Segments = 'SEGMENTS',
  Users = 'USERS',
}

export enum AdminNotificationSegment {
  Customer = 'CUSTOMER',
  ProviderPhotography = 'PROVIDER_PHOTOGRAPHY',
  ProviderAoDai = 'PROVIDER_AODAI',
  ProviderBoth = 'PROVIDER_BOTH',
}

export class AdminSendNotificationDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  title: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  content: string;

  @IsEnum(AdminNotificationAudience)
  audience: AdminNotificationAudience;

  @ValidateIf(
    (dto: AdminSendNotificationDto) =>
      dto.audience === AdminNotificationAudience.Segments,
  )
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(4)
  @IsEnum(AdminNotificationSegment, { each: true })
  segments?: AdminNotificationSegment[];

  @ValidateIf(
    (dto: AdminSendNotificationDto) =>
      dto.audience === AdminNotificationAudience.Users,
  )
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @IsMongoId({ each: true })
  userIds?: string[];
}

export class AdminNotificationRecipientsQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  keyword?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}
