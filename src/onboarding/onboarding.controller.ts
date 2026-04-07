import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SupabaseAuthGuard } from '../auth/guards/supabase-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { OnboardingService } from './onboarding.service';
import { OnboardingSetupDto } from './dto/setup.dto';

@ApiTags('onboarding')
@Controller('onboarding')
export class OnboardingController {
  constructor(private readonly onboardingService: OnboardingService) {}

  @Post('setup')
  @UseGuards(SupabaseAuthGuard)
  @ApiBearerAuth('supabase-jwt')
  @ApiOperation({ summary: 'Complete onboarding: create org, project, brand identity' })
  @ApiResponse({ status: 201, description: 'Onboarding completed successfully' })
  @ApiResponse({ status: 409, description: 'User already has an organization' })
  async setup(
    @Body() dto: OnboardingSetupDto,
    @CurrentUser() user: { id: string; email: string },
  ) {
    return this.onboardingService.setup(dto, user.id, user.email);
  }
}
