import { IsString, IsNotEmpty, IsOptional, IsIn } from 'class-validator';

export class CancelBookingDto {
  @IsString()
  @IsNotEmpty()
  reason: string;

  @IsOptional()
  @IsIn(['CUSTOMER_NO_SHOW', 'WEATHER_FORCE_MAJEURE'])
  reasonCode?: 'CUSTOMER_NO_SHOW' | 'WEATHER_FORCE_MAJEURE';
}
