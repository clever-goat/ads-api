import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  Matches,
  ValidateIf,
} from 'class-validator';

/**
 * HU adószám format: `xxxxxxxx-x-xx` (8 digits − 1 digit − 2 digits).
 * Matches the standard Hungarian VAT ID format used by NAV and Billingo.
 */
const HU_TAX_NUMBER_REGEX = /^\d{8}-\d-\d{2}$/;

/**
 * HU postal code: 4 digits.
 */
const HU_POSTAL_CODE_REGEX = /^\d{4}$/;

/**
 * EU VAT number: 2-letter country code + 8–12 alphanumerics.
 * Loose check — full per-country VIES validation happens at provider level.
 */
const EU_VAT_REGEX = /^[A-Z]{2}[0-9A-Z]{8,12}$/;

export class UpsertBillingProfileDto {
  @ApiProperty({ example: 'CleverGoat Kft.', maxLength: 255 })
  @IsString()
  @IsNotEmpty()
  @Length(1, 255)
  legalName: string;

  /**
   * Required when `isCompany === true` AND `country === 'HU'`.
   * Format must be `xxxxxxxx-x-xx` (NAV standard).
   *
   * NOTE: do NOT add `@IsOptional()` here — that would no-op the
   * `@ValidateIf` ABOVE the validators, breaking the conditional rule.
   */
  @ApiPropertyOptional({
    example: '12345678-1-42',
    description: 'Hungarian VAT ID. Required when isCompany=true and country=HU. Format: 8-1-2 digits with dashes.',
  })
  @ValidateIf((o) => o.isCompany === true && o.country === 'HU')
  @IsString()
  @IsNotEmpty({ message: 'taxNumber is required for Hungarian companies' })
  @Matches(HU_TAX_NUMBER_REGEX, { message: 'taxNumber must match the HU format xxxxxxxx-x-xx' })
  taxNumber?: string;

  @ApiPropertyOptional({ example: 'HU12345678', description: 'EU VAT number for cross-border B2B (reverse charge). Phase E.' })
  @IsOptional()
  @IsString()
  @Matches(EU_VAT_REGEX, { message: 'euVatNumber must start with a 2-letter country code followed by 8–12 alphanumerics' })
  euVatNumber?: string;

  @ApiProperty({ example: true })
  @IsBoolean()
  isCompany: boolean;

  /**
   * MVP (Phase B): only HU is accepted. Other countries reserved for Phase E
   * (EU OSS, non-EU export). Frontend should warn before submission.
   */
  @ApiProperty({ example: 'HU', description: 'ISO-2 country code. MVP only accepts HU.' })
  @IsString()
  @Length(2, 2)
  @IsIn(['HU'], { message: 'Only Hungary (HU) is supported for billing in MVP' })
  country: string;

  /**
   * HU postal code: 4 digits.
   */
  @ApiProperty({ example: '1051' })
  @IsString()
  @Matches(HU_POSTAL_CODE_REGEX, { message: 'postalCode must be 4 digits (HU format)' })
  postalCode: string;

  @ApiProperty({ example: 'Budapest', maxLength: 100 })
  @IsString()
  @IsNotEmpty()
  @Length(1, 100)
  city: string;

  @ApiProperty({ example: 'Bajcsy-Zsilinszky út 12.', maxLength: 255 })
  @IsString()
  @IsNotEmpty()
  @Length(1, 255)
  addressLine: string;

  /**
   * Where the invoice PDF will be sent. Can differ from the user's login email.
   */
  @ApiProperty({ example: 'billing@clevergoat.hu' })
  @IsEmail()
  email: string;
}
