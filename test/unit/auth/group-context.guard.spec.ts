import { UnauthorizedException, ForbiddenException } from '@nestjs/common';
import { getModelToken } from '@nestjs/sequelize';
import { Test, TestingModule } from '@nestjs/testing';
import { GroupContextGuard } from '../../../src/auth/guards/group-context.guard';
import { GroupMember } from '../../../src/groups/group-member.model';
import { Group } from '../../../src/groups/group.model';
import { OrganizationMember, OrgRole } from '../../../src/organizations/organization-member.model';

const mockGroupMemberModel = { findOne: jest.fn() };
const mockGroupModel = { findByPk: jest.fn() };
const mockOrgMemberModel = { findOne: jest.fn() };

function createMockContext(
  headers: Record<string, string> = {},
  extras: Record<string, unknown> = {},
) {
  const request: Record<string, unknown> = { headers, ...extras };
  return {
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as any;
}

describe('GroupContextGuard', () => {
  let guard: GroupContextGuard;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GroupContextGuard,
        { provide: getModelToken(GroupMember), useValue: mockGroupMemberModel },
        { provide: getModelToken(Group), useValue: mockGroupModel },
        { provide: getModelToken(OrganizationMember), useValue: mockOrgMemberModel },
      ],
    }).compile();

    guard = module.get<GroupContextGuard>(GroupContextGuard);
    jest.clearAllMocks();
  });

  it('should throw UnauthorizedException if X-Group-Id header is missing', async () => {
    const ctx = createMockContext({}, { user: { id: 'user-1' } });
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('should throw UnauthorizedException if no authenticated user', async () => {
    const ctx = createMockContext({ 'x-group-id': 'g-1' });
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('should throw ForbiddenException if group not found', async () => {
    mockGroupModel.findByPk.mockResolvedValue(null);
    const ctx = createMockContext({ 'x-group-id': 'g-1' }, { user: { id: 'user-1' } });
    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });

  it('should throw ForbiddenException if group belongs to different org', async () => {
    mockGroupModel.findByPk.mockResolvedValue({ organizationId: 'other-org' });
    const ctx = createMockContext(
      { 'x-group-id': 'g-1' },
      { user: { id: 'user-1' }, orgId: 'org-1' },
    );
    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });

  it('should bypass group membership check for org admins', async () => {
    mockGroupModel.findByPk.mockResolvedValue({ organizationId: 'org-1' });
    mockOrgMemberModel.findOne.mockResolvedValue({ role: OrgRole.ORG_ADMIN });
    const ctx = createMockContext(
      { 'x-group-id': 'g-1' },
      { user: { id: 'user-1' }, orgId: 'org-1' },
    );

    const result = await guard.canActivate(ctx);

    expect(result).toBe(true);
    const req = ctx.switchToHttp().getRequest();
    expect(req.groupId).toBe('g-1');
    expect(req.groupRole).toBe('admin');
  });

  it('should allow access for group members', async () => {
    mockGroupModel.findByPk.mockResolvedValue({ organizationId: 'org-1' });
    mockOrgMemberModel.findOne.mockResolvedValue({ role: 'editor' }); // not admin
    mockGroupMemberModel.findOne.mockResolvedValue({ role: 'editor' });
    const ctx = createMockContext(
      { 'x-group-id': 'g-1' },
      { user: { id: 'user-1' }, orgId: 'org-1' },
    );

    const result = await guard.canActivate(ctx);

    expect(result).toBe(true);
    const req = ctx.switchToHttp().getRequest();
    expect(req.groupId).toBe('g-1');
    expect(req.groupRole).toBe('editor');
  });

  it('should throw ForbiddenException if user is not a group member', async () => {
    mockGroupModel.findByPk.mockResolvedValue({ organizationId: 'org-1' });
    mockOrgMemberModel.findOne.mockResolvedValue({ role: 'editor' });
    mockGroupMemberModel.findOne.mockResolvedValue(null);
    const ctx = createMockContext(
      { 'x-group-id': 'g-1' },
      { user: { id: 'user-1' }, orgId: 'org-1' },
    );

    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });
});
