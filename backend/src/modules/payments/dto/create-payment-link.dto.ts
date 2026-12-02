import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsMongoId,
  IsOptional,
  ValidateNested,
} from 'class-validator';
import { PaymentPurpose } from '../schemas/payment.schema';

export class CreatePaymentAllocationDto {
  @IsMongoId()
  bookingId: string;

  @IsEnum(PaymentPurpose)
  purpose: PaymentPurpose;
}

export class CreatePaymentLinkDto {
  @IsMongoId()
  @IsOptional()
  bookingId?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsMongoId({ each: true })
  @IsOptional()
  bookingIds?: string[];

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => CreatePaymentAllocationDto)
  @IsOptional()
  allocations?: CreatePaymentAllocationDto[];

  @IsEnum(PaymentPurpose)
  @IsOptional()
  purpose?: PaymentPurpose;
}
