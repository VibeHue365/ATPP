import {
  IsArray,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateIf,
} from 'class-validator';
import { DiscountType, PromotionStatus } from '../schemas/promotion.schema';

export class CreatePromotionDto {
  @IsString()
  @IsNotEmpty()
  code: string;

  @IsString()
  @IsNotEmpty()
  name: string;

  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsString()
  description?: string | null;

  @IsEnum(DiscountType)
  discountType: DiscountType;

  @IsNumber()
  @Min(0)
  discountValue: number;

  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsNumber()
  @Min(1)
  maxDiscountAmount?: number | null;

  @IsOptional()
  @IsNumber()
  @Min(0)
  minOrderValue?: number;

  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsNumber()
  @Min(1)
  usageLimit?: number | null;

  @IsString()
  @IsNotEmpty()
  startDate: string;

  @IsString()
  @IsNotEmpty()
  endDate: string;

  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsNumber()
  @Min(1)
  usageLimitPerUser?: number | null;

  @IsOptional()
  @IsIn(['ALL', 'NEW_CUSTOMER'])
  audience?: 'ALL' | 'NEW_CUSTOMER';

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  applicableBookingTypes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  requiredTiers?: string[];

  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsString()
  providerId?: string | null;

  @IsOptional()
  @IsIn([PromotionStatus.Active, PromotionStatus.Inactive])
  status?: PromotionStatus.Active | PromotionStatus.Inactive;
}

export class UpdatePromotionDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  code?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsString()
  description?: string | null;

  @IsOptional()
  @IsEnum(DiscountType)
  discountType?: DiscountType;

  @IsOptional()
  @IsNumber()
  @Min(0)
  discountValue?: number;

  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsNumber()
  @Min(1)
  maxDiscountAmount?: number | null;

  @IsOptional()
  @IsNumber()
  @Min(0)
  minOrderValue?: number;

  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsNumber()
  @Min(1)
  usageLimit?: number | null;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  startDate?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  endDate?: string;

  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsNumber()
  @Min(1)
  usageLimitPerUser?: number | null;

  @IsOptional()
  @IsIn(['ALL', 'NEW_CUSTOMER'])
  audience?: 'ALL' | 'NEW_CUSTOMER';

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  applicableBookingTypes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  requiredTiers?: string[];

  @IsOptional()
  @IsIn([PromotionStatus.Active, PromotionStatus.Inactive])
  status?: PromotionStatus.Active | PromotionStatus.Inactive;
}

export class ValidatePromotionDto {
  @IsString()
  @IsNotEmpty()
  code: string;

  @IsNumber()
  @Min(0)
  orderValue: number;

  @IsNotEmpty()
  providerIds: string[];
}
