import { UnauthorizedException, ForbiddenException } from '@nestjs/common';
import { getModelToken } from '@nestjs/sequelize';
import { Test, TestingModule } from '@nestjs/testing';
import { OrgContextGuard } from '../../../src/auth/guards/org-context.guard';
import { OrganizationMember } from '../../../src/organizations/organization-member.model';

const mockMemberModel = {
  findOne: jest.fn(),
};

function createMockContext(headers: Record<string, string> = {}, user?: { id: string }) {
  const request: Record<string, unknown> = { headers, user };
  return {
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as any;
}

describe('OrgContextGuard', () => {
  let guard: OrgContextGuard;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrgContextGuard,
        { provide: getModelToken(OrganizationMember), useValue: mockMemberModel },
      ],
    }).compile();

    guard = module.get<OrgContextGuard>(OrgContextGuard);
    jest.clearAllMocks();
  });

  it('should throw UnauthorizedException if X-Organization-Id header is missing', async () => {
    const ctx = createMockContext({}, { id: 'user-1' });
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('should throw UnauthorizedException if no authenticated user', async () => {
    const ctx = createMockContext({ 'x-organization-id': 'org-1' });
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('should throw ForbiddenException if user is not a member', async () => {
    mockMemberModel.findOne.mockResolvedValue(null);
    const ctx = createMockContext({ 'x-organization-id': 'org-1' }, { id: 'user-1' });
    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });

  it('should set orgId and orgRole on request when valid', async () => {
    mockMemberModel.findOne.mockResolvedValue({ role: 'org_admin' });
    const ctx = createMockContext({ 'x-organization-id': 'org-1' }, { id: 'user-1' });

    const result = await guard.canActivate(ctx);

    expect(result).toBe(true);
    const req = ctx.switchToHttp().getRequest();
    expect(req.orgId).toBe('org-1');
    expect(req.orgRole).toBe('org_admin');
  });
});
