import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class ProviderRentalPickupLocationDto {
  @IsString()
  addressLine: string;

  @IsOptional()
  @IsString()
  ward?: string | null;

  @IsOptional()
  @IsString()
  district?: string | null;

  @IsOptional()
  @IsString()
  city?: string | null;

  @IsOptional()
  @IsObject()
  geo?: { type: 'Point'; coordinates: [number, number] } | null;
}

export class ProviderRentalSettingsDto {
  @IsOptional()
  @IsBoolean()
  useBusinessAddressForPickup?: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => ProviderRentalPickupLocationDto)
  pickupLocation?: ProviderRentalPickupLocationDto | null;

  @IsOptional()
  @IsInt({ message: 'turnaroundSlots must be an integer' })
  @Min(0, { message: 'turnaroundSlots minimum is 0' })
  @Max(3, { message: 'turnaroundSlots maximum is 3' })
  turnaroundSlots?: number;
}

export class UpdateProviderProfileDto {
  @IsString()
  @IsOptional()
  businessName?: string;

  @IsOptional()
  contact?: {
    email: string;
    phone: string;
    website?: string | null;
  };

  @IsOptional()
  address?: {
    addressLine: string;
    ward?: string | null;
    district?: string | null;
    city?: string | null;
    geo?: { type: 'Point'; coordinates: [number, number] } | null;
  };

  @IsOptional()
  policies?: {
    cancellationPolicy?: string | null;
    rentalPolicy?: string | null;
    cancellationPolicyConfig?: {
      refundRules: Array<{ noticeDays: number; refundPercent: number }>;
      additionalNotes?: string | null;
    } | null;
  };

  @IsOptional()
  @ValidateNested()
  @Type(() => ProviderRentalSettingsDto)
  rentalSettings?: ProviderRentalSettingsDto;

  @IsOptional()
  @IsObject()
  photographySettings?: {
    serviceRadiusKm?: number | null;
    maxConcurrentSessions?: number | null;
    maxDailySessions?: number | null;
  };

  @IsNumber()
  @Min(0)
  @Max(100)
  @IsOptional()
  comboDiscountPercent?: number;

  @IsOptional()
  @IsObject()
  media?: {
    logoUrl?: string | null;
    coverUrl?: string | null;
    images?: string[];
  };
}

export class AddPortfolioImageDto {
  @IsString()
  @IsNotEmpty()
  imageUrl: string;
}

export class UpsertPaymentAccountDto {
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng chọn hoặc nhập tên ngân hàng' })
  @MaxLength(100)
  bankName: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  bankCode?: string;

  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập số tài khoản' })
  @Matches(/^[0-9]{6,20}$/, {
    message: 'Số tài khoản chỉ gồm chữ số (từ 6 đến 20 ký tự)',
  })
  accountNumber: string;

  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập tên chủ tài khoản' })
  @MaxLength(100)
  accountHolder: string;
}
