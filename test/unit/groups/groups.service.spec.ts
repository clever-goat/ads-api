import { ForbiddenException, BadRequestException, NotFoundException, ConflictException } from '@nestjs/common';
import { getModelToken } from '@nestjs/sequelize';
import { Test, TestingModule } from '@nestjs/testing';
import { Sequelize } from 'sequelize-typescript';
import { GroupsService } from '../../../src/groups/groups.service';
import { Group } from '../../../src/groups/group.model';
import { GroupMember, GroupRole } from '../../../src/groups/group-member.model';
import { OrganizationMember, OrgRole } from '../../../src/organizations/organization-member.model';
import { BrandIdentity } from '../../../src/brand-identities/brand-identity.model';
import { BrandIdentityScore } from '../../../src/brand-identities/brand-identity-score.model';
import { ContentPlan } from '../../../src/content-plans/content-plan.model';

const ORG_ID = 'org-1';
const USER_ID = 'user-1';
const ADMIN_USER_ID = 'admin-1';

const mockTransaction = {
  commit: jest.fn(),
  rollback: jest.fn(),
};

const mockSequelize = {
  transaction: jest.fn().mockResolvedValue(mockTransaction),
};

const mockGroupModel = {
  create: jest.fn(),
  findOne: jest.fn(),
  findByPk: jest.fn(),
  findAll: jest.fn(),
};

const mockGroupMemberModel = {
  create: jest.fn(),
  findOne: jest.fn(),
  findAll: jest.fn(),
};

const mockOrgMemberModel = {
  findOne: jest.fn(),
};

const mockBrandIdentityModel = {
  create: jest.fn(),
};

const mockBrandIdentityScoreModel = {
  create: jest.fn(),
};

const mockContentPlanModel = {
  create: jest.fn(),
};

describe('GroupsService', () => {
  let service: GroupsService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GroupsService,
        { provide: Sequelize, useValue: mockSequelize },
        { provide: getModelToken(Group), useValue: mockGroupModel },
        { provide: getModelToken(GroupMember), useValue: mockGroupMemberModel },
        { provide: getModelToken(OrganizationMember), useValue: mockOrgMemberModel },
        { provide: getModelToken(BrandIdentity), useValue: mockBrandIdentityModel },
        { provide: getModelToken(BrandIdentityScore), useValue: mockBrandIdentityScoreModel },
        { provide: getModelToken(ContentPlan), useValue: mockContentPlanModel },
      ],
    }).compile();

    service = module.get<GroupsService>(GroupsService);
    jest.clearAllMocks();
  });

  describe('addUserToGroups', () => {
    const groups = [
      { id: 'g-1', organizationId: ORG_ID, name: 'Default', isDefault: true },
      { id: 'g-2', organizationId: ORG_ID, name: 'Marketing', isDefault: false },
      { id: 'g-3', organizationId: ORG_ID, name: 'Sales', isDefault: false },
    ];

    it('should add user to ALL groups when allGroups is true', async () => {
      mockGroupModel.findAll.mockResolvedValue(groups);
      mockGroupMemberModel.findOne.mockResolvedValue(null); // not already a member

      await service.addUserToGroups(ORG_ID, USER_ID, true, undefined, GroupRole.EDITOR);

      expect(mockGroupModel.findAll).toHaveBeenCalledWith({ where: { organizationId: ORG_ID } });
      expect(mockGroupMemberModel.create).toHaveBeenCalledTimes(3);
      expect(mockGroupMemberModel.create).toHaveBeenCalledWith({ groupId: 'g-1', userId: USER_ID, role: GroupRole.EDITOR });
      expect(mockGroupMemberModel.create).toHaveBeenCalledWith({ groupId: 'g-2', userId: USER_ID, role: GroupRole.EDITOR });
      expect(mockGroupMemberModel.create).toHaveBeenCalledWith({ groupId: 'g-3', userId: USER_ID, role: GroupRole.EDITOR });
    });

    it('should add user to ALL groups when allGroups is not provided and groupIds is empty', async () => {
      mockGroupModel.findAll.mockResolvedValue(groups);
      mockGroupMemberModel.findOne.mockResolvedValue(null);

      await service.addUserToGroups(ORG_ID, USER_ID, false, [], GroupRole.VIEWER);

      // empty groupIds falls back to all groups
      expect(mockGroupModel.findAll).toHaveBeenCalledWith({ where: { organizationId: ORG_ID } });
      expect(mockGroupMemberModel.create).toHaveBeenCalledTimes(3);
    });

    it('should add user to SPECIFIC groups when allGroups is false and groupIds provided', async () => {
      mockGroupModel.findAll.mockResolvedValue([groups[0], groups[2]]); // g-1, g-3
      mockGroupMemberModel.findOne.mockResolvedValue(null);

      await service.addUserToGroups(ORG_ID, USER_ID, false, ['g-1', 'g-3'], GroupRole.EDITOR);

      expect(mockGroupModel.findAll).toHaveBeenCalledWith({
        where: { organizationId: ORG_ID, id: ['g-1', 'g-3'] },
      });
      expect(mockGroupMemberModel.create).toHaveBeenCalledTimes(2);
      expect(mockGroupMemberModel.create).toHaveBeenCalledWith({ groupId: 'g-1', userId: USER_ID, role: GroupRole.EDITOR });
      expect(mockGroupMemberModel.create).toHaveBeenCalledWith({ groupId: 'g-3', userId: USER_ID, role: GroupRole.EDITOR });
    });

    it('should skip creating membership if user is already in the group', async () => {
      mockGroupModel.findAll.mockResolvedValue([groups[0]]);
      mockGroupMemberModel.findOne.mockResolvedValue({ id: 'existing' }); // already a member

      await service.addUserToGroups(ORG_ID, USER_ID, false, ['g-1'], GroupRole.EDITOR);

      expect(mockGroupMemberModel.create).not.toHaveBeenCalled();
    });

    it('should use the correct group role', async () => {
      mockGroupModel.findAll.mockResolvedValue([groups[0]]);
      mockGroupMemberModel.findOne.mockResolvedValue(null);

      await service.addUserToGroups(ORG_ID, USER_ID, false, ['g-1'], GroupRole.ADMIN);

      expect(mockGroupMemberModel.create).toHaveBeenCalledWith({
        groupId: 'g-1',
        userId: USER_ID,
        role: GroupRole.ADMIN,
      });
    });
  });

  describe('syncUserGroups', () => {
    const groups = [
      { id: 'g-1', organizationId: ORG_ID, name: 'Default', isDefault: true },
      { id: 'g-2', organizationId: ORG_ID, name: 'Marketing', isDefault: false },
      { id: 'g-3', organizationId: ORG_ID, name: 'Sales', isDefault: false },
    ];

    it('should add user to all groups when allGroups is true', async () => {
      mockGroupModel.findAll.mockResolvedValue(groups);
      mockGroupMemberModel.findOne.mockResolvedValue(null);

      await service.syncUserGroups(ORG_ID, USER_ID, true, undefined, GroupRole.EDITOR);

      expect(mockGroupMemberModel.create).toHaveBeenCalledTimes(3);
    });

    it('should add to new groups and remove from old ones', async () => {
      mockGroupModel.findAll.mockResolvedValue(groups);

      // User is currently in g-1 and g-2, we want g-1 and g-3
      const destroyMock = jest.fn();
      mockGroupMemberModel.findOne
        .mockResolvedValueOnce({ groupId: 'g-1', userId: USER_ID }) // g-1: exists, keep
        .mockResolvedValueOnce({ groupId: 'g-2', userId: USER_ID, destroy: destroyMock }) // g-2: exists, remove
        .mockResolvedValueOnce(null); // g-3: doesn't exist, add

      await service.syncUserGroups(ORG_ID, USER_ID, false, ['g-1', 'g-3'], GroupRole.EDITOR);

      // g-1: already exists, no create
      // g-2: exists but not in target → destroy
      expect(destroyMock).toHaveBeenCalled();
      // g-3: doesn't exist → create
      expect(mockGroupMemberModel.create).toHaveBeenCalledTimes(1);
      expect(mockGroupMemberModel.create).toHaveBeenCalledWith({
        groupId: 'g-3',
        userId: USER_ID,
        role: GroupRole.EDITOR,
      });
    });

    it('should remove from all non-target groups', async () => {
      mockGroupModel.findAll.mockResolvedValue(groups);

      const destroy1 = jest.fn();
      const destroy2 = jest.fn();
      mockGroupMemberModel.findOne
        .mockResolvedValueOnce({ groupId: 'g-1', userId: USER_ID }) // g-1: keep (target)
        .mockResolvedValueOnce({ groupId: 'g-2', userId: USER_ID, destroy: destroy1 }) // g-2: remove
        .mockResolvedValueOnce({ groupId: 'g-3', userId: USER_ID, destroy: destroy2 }); // g-3: remove

      await service.syncUserGroups(ORG_ID, USER_ID, false, ['g-1'], GroupRole.EDITOR);

      expect(destroy1).toHaveBeenCalled();
      expect(destroy2).toHaveBeenCalled();
      expect(mockGroupMemberModel.create).not.toHaveBeenCalled();
    });

    it('should handle switching from all groups to specific groups', async () => {
      mockGroupModel.findAll.mockResolvedValue(groups);

      const destroy1 = jest.fn();
      mockGroupMemberModel.findOne
        .mockResolvedValueOnce({ groupId: 'g-1', userId: USER_ID }) // keep
        .mockResolvedValueOnce({ groupId: 'g-2', userId: USER_ID, destroy: destroy1 }) // remove
        .mockResolvedValueOnce({ groupId: 'g-3', userId: USER_ID }); // keep

      await service.syncUserGroups(ORG_ID, USER_ID, false, ['g-1', 'g-3'], GroupRole.VIEWER);

      expect(destroy1).toHaveBeenCalled();
      expect(mockGroupMemberModel.create).not.toHaveBeenCalled();
    });

    it('should add to all groups when switching from specific to allGroups', async () => {
      mockGroupModel.findAll.mockResolvedValue(groups);

      mockGroupMemberModel.findOne
        .mockResolvedValueOnce({ groupId: 'g-1', userId: USER_ID }) // exists
        .mockResolvedValueOnce(null) // g-2: missing → add
        .mockResolvedValueOnce(null); // g-3: missing → add

      await service.syncUserGroups(ORG_ID, USER_ID, true, undefined, GroupRole.EDITOR);

      expect(mockGroupMemberModel.create).toHaveBeenCalledTimes(2);
      expect(mockGroupMemberModel.create).toHaveBeenCalledWith({
        groupId: 'g-2',
        userId: USER_ID,
        role: GroupRole.EDITOR,
      });
      expect(mockGroupMemberModel.create).toHaveBeenCalledWith({
        groupId: 'g-3',
        userId: USER_ID,
        role: GroupRole.EDITOR,
      });
    });
  });

  describe('delete', () => {
    it('should throw if trying to delete the default group', async () => {
      mockOrgMemberModel.findOne.mockResolvedValue({ role: OrgRole.ORG_ADMIN });
      mockGroupModel.findByPk.mockResolvedValue({
        id: 'g-1',
        organizationId: ORG_ID,
        isDefault: true,
        destroy: jest.fn(),
      });

      await expect(
        service.delete('g-1', ORG_ID, ADMIN_USER_ID),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw if user is not org admin', async () => {
      mockOrgMemberModel.findOne.mockResolvedValue({ role: OrgRole.EDITOR });

      await expect(
        service.delete('g-1', ORG_ID, USER_ID),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should delete a non-default group', async () => {
      const destroyMock = jest.fn();
      mockOrgMemberModel.findOne.mockResolvedValue({ role: OrgRole.ORG_ADMIN });
      mockGroupModel.findByPk.mockResolvedValue({
        id: 'g-2',
        organizationId: ORG_ID,
        isDefault: false,
        destroy: destroyMock,
        members: [],
      });

      await service.delete('g-2', ORG_ID, ADMIN_USER_ID);
      expect(destroyMock).toHaveBeenCalled();
    });
  });

  describe('create', () => {
    it('should create a group with brand identity, score, and content plan', async () => {
      mockOrgMemberModel.findOne.mockResolvedValue({ role: OrgRole.ORG_ADMIN });
      mockGroupModel.findOne.mockResolvedValue(null); // no slug conflict
      const createdGroup = { id: 'g-new', organizationId: ORG_ID, name: 'New Group', slug: 'new-group' };
      mockGroupModel.create.mockResolvedValue(createdGroup);
      mockGroupMemberModel.create.mockResolvedValue({});
      const createdBi = { id: 'bi-new' };
      mockBrandIdentityModel.create.mockResolvedValue(createdBi);
      mockBrandIdentityScoreModel.create.mockResolvedValue({});
      mockContentPlanModel.create.mockResolvedValue({});

      const result = await service.create(ORG_ID, { name: 'New Group' }, ADMIN_USER_ID);

      expect(result).toBe(createdGroup);
      expect(mockSequelize.transaction).toHaveBeenCalled();
      expect(mockGroupModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ organizationId: ORG_ID, name: 'New Group', slug: 'new-group', isDefault: false }),
        expect.objectContaining({ transaction: mockTransaction }),
      );
      expect(mockGroupMemberModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ groupId: 'g-new', userId: ADMIN_USER_ID, role: GroupRole.ADMIN }),
        expect.objectContaining({ transaction: mockTransaction }),
      );
      expect(mockBrandIdentityModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ groupId: 'g-new', isDefault: true }),
        expect.objectContaining({ transaction: mockTransaction }),
      );
      expect(mockBrandIdentityScoreModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ brandIdentityId: 'bi-new', overallScore: 0 }),
        expect.objectContaining({ transaction: mockTransaction }),
      );
      expect(mockContentPlanModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ groupId: 'g-new', brandIdentityId: 'bi-new', internal: true }),
        expect.objectContaining({ transaction: mockTransaction }),
      );
      expect(mockTransaction.commit).toHaveBeenCalled();
    });

    it('should rollback transaction on failure', async () => {
      mockOrgMemberModel.findOne.mockResolvedValue({ role: OrgRole.ORG_ADMIN });
      mockGroupModel.findOne.mockResolvedValue(null);
      mockGroupModel.create.mockRejectedValue(new Error('DB error'));

      await expect(
        service.create(ORG_ID, { name: 'Test' }, ADMIN_USER_ID),
      ).rejects.toThrow('DB error');
      expect(mockTransaction.rollback).toHaveBeenCalled();
    });

    it('should throw if user is not org admin', async () => {
      mockOrgMemberModel.findOne.mockResolvedValue({ role: OrgRole.EDITOR });

      await expect(
        service.create(ORG_ID, { name: 'Test' }, USER_ID),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('createDefault', () => {
    it('should create a default group', async () => {
      const createdGroup = { id: 'g-def', organizationId: ORG_ID, isDefault: true };
      mockGroupModel.create.mockResolvedValue(createdGroup);
      mockGroupMemberModel.create.mockResolvedValue({});

      const result = await service.createDefault(ORG_ID, 'My Org', 'my-org', USER_ID);

      expect(result).toBe(createdGroup);
      expect(mockGroupModel.create).toHaveBeenCalledWith({
        organizationId: ORG_ID,
        name: 'My Org',
        slug: 'my-org',
        isDefault: true,
      });
    });
  });

  describe('findAllForOrg', () => {
    it('should return groups ordered by default first', async () => {
      const groups = [{ id: 'g-1' }, { id: 'g-2' }];
      mockGroupModel.findAll.mockResolvedValue(groups);

      const result = await service.findAllForOrg(ORG_ID);

      expect(result).toBe(groups);
      expect(mockGroupModel.findAll).toHaveBeenCalledWith({
        where: { organizationId: ORG_ID },
        order: [['isDefault', 'DESC'], ['name', 'ASC']],
      });
    });
  });

  describe('findOne', () => {
    it('should return a group by id', async () => {
      const group = { id: 'g-1', members: [] };
      mockGroupModel.findByPk.mockResolvedValue(group);

      const result = await service.findOne('g-1');
      expect(result).toBe(group);
    });

    it('should throw if group not found', async () => {
      mockGroupModel.findByPk.mockResolvedValue(null);

      await expect(service.findOne('bad-id')).rejects.toThrow(NotFoundException);
    });
  });

  describe('update', () => {
    it('should update group name and slug', async () => {
      const updateMock = jest.fn();
      mockOrgMemberModel.findOne.mockResolvedValue({ role: OrgRole.ORG_ADMIN });
      mockGroupModel.findByPk.mockResolvedValue({
        id: 'g-2',
        organizationId: ORG_ID,
        isDefault: false,
        update: updateMock,
        members: [],
      });
      mockGroupModel.findOne.mockResolvedValue(null); // no slug conflict

      await service.update('g-2', { name: 'Renamed' }, ORG_ID, ADMIN_USER_ID);

      expect(updateMock).toHaveBeenCalledWith(expect.objectContaining({
        name: 'Renamed',
        slug: 'renamed',
      }));
    });

    it('should set isDefault and unset old default', async () => {
      const updateMock = jest.fn();
      const oldDefaultUpdate = jest.fn();
      mockOrgMemberModel.findOne.mockResolvedValue({ role: OrgRole.ORG_ADMIN });
      mockGroupModel.findByPk.mockResolvedValue({
        id: 'g-2',
        organizationId: ORG_ID,
        isDefault: false,
        update: updateMock,
        members: [],
      });
      // No name in DTO, so slug check is skipped — only default group lookup
      mockGroupModel.findOne.mockResolvedValueOnce({ id: 'g-1', update: oldDefaultUpdate });

      await service.update('g-2', { isDefault: true }, ORG_ID, ADMIN_USER_ID);

      expect(oldDefaultUpdate).toHaveBeenCalledWith({ isDefault: false });
      expect(updateMock).toHaveBeenCalledWith(expect.objectContaining({ isDefault: true }));
    });
  });

  describe('addMember', () => {
    it('should add a member to a group', async () => {
      mockOrgMemberModel.findOne
        .mockResolvedValueOnce({ role: OrgRole.ORG_ADMIN }) // requireOrgAdmin
        .mockResolvedValueOnce({ userId: USER_ID }); // org member check
      mockGroupMemberModel.findOne.mockResolvedValue(null); // not already in group
      const created = { groupId: 'g-1', userId: USER_ID, role: GroupRole.EDITOR };
      mockGroupMemberModel.create.mockResolvedValue(created);

      const result = await service.addMember('g-1', { userId: USER_ID }, ORG_ID, ADMIN_USER_ID);
      expect(result).toBe(created);
    });

    it('should throw if user already in group', async () => {
      mockOrgMemberModel.findOne
        .mockResolvedValueOnce({ role: OrgRole.ORG_ADMIN })
        .mockResolvedValueOnce({ userId: USER_ID });
      mockGroupMemberModel.findOne.mockResolvedValue({ id: 'existing' });

      await expect(
        service.addMember('g-1', { userId: USER_ID }, ORG_ID, ADMIN_USER_ID),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('getMembers', () => {
    it('should return group members', async () => {
      const members = [{ userId: USER_ID }];
      mockGroupMemberModel.findAll.mockResolvedValue(members);

      const result = await service.getMembers('g-1');
      expect(result).toBe(members);
    });
  });

  describe('removeMember', () => {
    it('should remove a member from a group', async () => {
      const destroyMock = jest.fn();
      mockOrgMemberModel.findOne.mockResolvedValue({ role: OrgRole.ORG_ADMIN });
      mockGroupMemberModel.findOne.mockResolvedValue({ destroy: destroyMock });

      await service.removeMember('g-1', USER_ID, ORG_ID, ADMIN_USER_ID);
      expect(destroyMock).toHaveBeenCalled();
    });

    it('should throw if member not found', async () => {
      mockOrgMemberModel.findOne.mockResolvedValue({ role: OrgRole.ORG_ADMIN });
      mockGroupMemberModel.findOne.mockResolvedValue(null);

      await expect(
        service.removeMember('g-1', USER_ID, ORG_ID, ADMIN_USER_ID),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
