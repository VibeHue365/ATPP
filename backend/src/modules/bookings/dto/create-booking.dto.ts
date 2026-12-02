import { Type } from 'class-transformer';
import { BookingType } from '../schemas/booking.schema';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsMongoId,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class CreateBookingItemDto {
  @IsMongoId()
  @IsOptional()
  productId?: string;

  @IsMongoId()
  @IsOptional()
  photographyPackageId?: string;

  @IsInt()
  @IsOptional()
  @Min(1)
  @Max(10)
  quantity?: number;

  @IsDateString()
  @IsOptional()
  rentalFrom?: string;

  @IsDateString()
  @IsOptional()
  rentalTo?: string;

  @IsDateString()
  @IsOptional()
  shootDate?: string;

  @IsString()
  @IsOptional()
  shootTimeSlot?: string;

  @IsString()
  @IsOptional()
  customRequests?: string;

  @IsString()
  @IsOptional()
  referenceImage?: string;

  @IsString()
  @IsOptional()
  selectedSize?: string;

  @IsString()
  @IsOptional()
  selectedColor?: string;

  @IsIn(['DAILY', 'HOURLY'])
  @IsOptional()
  rentalType?: string;
}

export class CreateBookingDto {
  @IsEnum(BookingType)
  bookingType: BookingType;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => CreateBookingItemDto)
  items: CreateBookingItemDto[];

  @IsString()
  @IsOptional()
  promoCode?: string;

  @IsNumber()
  @Min(0)
  @IsOptional()
  travelFee?: number;

  @IsNumber()
  @Min(0)
  @IsOptional()
  serviceFee?: number;
}
