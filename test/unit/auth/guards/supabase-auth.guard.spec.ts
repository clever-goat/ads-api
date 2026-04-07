import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { SupabaseAuthGuard } from '../../../../src/auth/guards/supabase-auth.guard';

jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => ({
    auth: {
      getUser: jest.fn(),
    },
  })),
}));

import { createClient } from '@supabase/supabase-js';

const mockConfigService = {
  get: jest.fn((key: string) => {
    const config: Record<string, string> = {
      SUPABASE_URL: 'https://test.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
    };
    return config[key];
  }),
};

const mockContext = (authHeader?: string): ExecutionContext =>
  ({
    switchToHttp: () => ({
      getRequest: () => ({
        headers: { authorization: authHeader },
      }),
    }),
  }) as unknown as ExecutionContext;

describe('SupabaseAuthGuard', () => {
  let guard: SupabaseAuthGuard;
  let mockGetUser: jest.Mock;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SupabaseAuthGuard,
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    guard = module.get<SupabaseAuthGuard>(SupabaseAuthGuard);

    mockGetUser = jest.fn();
    (createClient as jest.Mock).mockReturnValue({
      auth: { getUser: mockGetUser },
    });
  });

  it('allows request with valid JWT', async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: 'user-1', email: 'admin@clevergoat.io' } },
      error: null,
    });

    const ctx = mockContext('Bearer valid-jwt-token');
    const result = await guard.canActivate(ctx);

    expect(result).toBe(true);
  });

  it('throws UnauthorizedException when no auth header', async () => {
    const ctx = mockContext(undefined);

    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('throws UnauthorizedException for invalid token', async () => {
    mockGetUser.mockResolvedValue({
      data: { user: null },
      error: new Error('Invalid token'),
    });

    const ctx = mockContext('Bearer bad-token');

    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('attaches user to request on success', async () => {
    const user = { id: 'user-1', email: 'admin@clevergoat.io' };
    mockGetUser.mockResolvedValue({ data: { user }, error: null });

    const request: Record<string, unknown> = {
      headers: { authorization: 'Bearer valid-jwt' },
    };
    const ctx = {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;

    await guard.canActivate(ctx);

    expect(request['user']).toBe(user);
  });
});
