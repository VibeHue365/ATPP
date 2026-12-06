import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

const DERIVED_NOTIFICATION_ID = /^(verif|dispute|review|overdue)-[A-Za-z0-9_-]+$/;

export class DerivedNotificationReadStateDto {
  @IsArray()
  @ArrayMaxSize(1000)
  @IsString({ each: true })
  @MaxLength(160, { each: true })
  @Matches(DERIVED_NOTIFICATION_ID, { each: true })
  ids: string[];
}

export class MarkAllNotificationsReadDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsString({ each: true })
  @MaxLength(160, { each: true })
  @Matches(DERIVED_NOTIFICATION_ID, { each: true })
  derivedIds?: string[];
}
