import { Test } from '@nestjs/testing';
import { OnboardingController } from '../../../src/onboarding/onboarding.controller';
import { OnboardingService } from '../../../src/onboarding/onboarding.service';
import { SupabaseAuthGuard } from '../../../src/auth/guards/supabase-auth.guard';

describe('OnboardingController', () => {
  let controller: OnboardingController;
  let service: OnboardingService;

  const mockService = {
    setup: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module = await Test.createTestingModule({
      controllers: [OnboardingController],
      providers: [
        { provide: OnboardingService, useValue: mockService },
      ],
    })
      .overrideGuard(SupabaseAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(OnboardingController);
    service = module.get(OnboardingService);
  });

  it('calls service.setup with dto, userId, and email', async () => {
    const dto = {
      organizationName: 'CleverGoat',
      timezone: 'Europe/Budapest',
      projectName: 'Main brand',
      tonePreset: 'professional' as const,
    };
    const user = { id: 'user-1', email: 'peter@test.com' };
    const expected = {
      organization: { id: 'org-1', name: 'CleverGoat', slug: 'clevergoat' },
      project: { id: 'grp-1', name: 'Main brand' },
      brandIdentity: { id: 'bi-1', name: 'Professional' },
    };

    mockService.setup.mockResolvedValue(expected);

    const result = await controller.setup(dto, user);

    expect(mockService.setup).toHaveBeenCalledWith(dto, 'user-1', 'peter@test.com');
    expect(result).toEqual(expected);
  });
});
