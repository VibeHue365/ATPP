import { IsMongoId, IsNumber, IsOptional, Min } from 'class-validator';

export class ResolveDisputeDto {
  @IsNumber()
  @Min(0)
  refundToCustomer: number;

  @IsNumber()
  @Min(0)
  payToProvider: number;

  @IsOptional()
  @IsMongoId()
  providerId?: string;
}
