import { Test } from '@nestjs/testing';
import { ConflictException, InternalServerErrorException } from '@nestjs/common';
import { getModelToken } from '@nestjs/sequelize';
import { Sequelize } from 'sequelize-typescript';
import { OnboardingService } from '../../../src/onboarding/onboarding.service';
import { Organization } from '../../../src/organizations/organization.model';
import { OrganizationMember } from '../../../src/organizations/organization-member.model';
import { Group } from '../../../src/groups/group.model';
import { GroupMember } from '../../../src/groups/group-member.model';
import { BrandIdentity } from '../../../src/brand-identities/brand-identity.model';
import { BrandIdentityScore } from '../../../src/brand-identities/brand-identity-score.model';
import { ContentPlan } from '../../../src/content-plans/content-plan.model';
import { OnboardingSetupDto } from '../../../src/onboarding/dto/setup.dto';

const mockCreate = jest.fn();
const mockFindOne = jest.fn();

function makeMockModel() {
  return { create: mockCreate, findOne: mockFindOne };
}

const mockTransaction = {
  commit: jest.fn(),
  rollback: jest.fn(),
};

const mockSequelize = {
  transaction: jest.fn().mockResolvedValue(mockTransaction),
};

describe('OnboardingService', () => {
  let service: OnboardingService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockCreate.mockImplementation(async (data) => ({ id: 'uuid-1', ...data }));
    mockFindOne.mockResolvedValue(null); // No existing org by default

    const module = await Test.createTestingModule({
      providers: [
        OnboardingService,
        { provide: Sequelize, useValue: mockSequelize },
        { provide: getModelToken(Organization), useValue: makeMockModel() },
        { provide: getModelToken(OrganizationMember), useValue: makeMockModel() },
        { provide: getModelToken(Group), useValue: makeMockModel() },
        { provide: getModelToken(GroupMember), useValue: makeMockModel() },
        { provide: getModelToken(BrandIdentity), useValue: makeMockModel() },
        { provide: getModelToken(BrandIdentityScore), useValue: makeMockModel() },
        { provide: getModelToken(ContentPlan), useValue: makeMockModel() },
      ],
    }).compile();

    service = module.get(OnboardingService);
  });

  const validDto: OnboardingSetupDto = {
    organizationName: 'CleverGoat',
    industry: 'marketing',
    timezone: 'Europe/Budapest',
    projectName: 'Main brand',
    tonePreset: 'professional',
    oneLiner: 'AI-first social media platform',
  };

  const userId = 'user-123';
  const userEmail = 'peter@clevergoat.com';

  it('successfully creates org, group, brand identity, content plan in a transaction', async () => {
    const result = await service.setup(validDto, userId, userEmail);

    expect(mockSequelize.transaction).toHaveBeenCalled();
    expect(mockTransaction.commit).toHaveBeenCalled();
    expect(mockTransaction.rollback).not.toHaveBeenCalled();

    // 7 creates: org, orgMember, group, groupMember, brandIdentity, brandIdentityScore, contentPlan
    expect(mockCreate).toHaveBeenCalledTimes(7);

    expect(result).toHaveProperty('organization');
    expect(result).toHaveProperty('project');
    expect(result).toHaveProperty('brandIdentity');
    expect(result.organization.name).toBe('CleverGoat');
    expect(result.project.name).toBe('Main brand');
    expect(result.brandIdentity.name).toBe('Professional');
  });

  it('creates organization with correct slug', async () => {
    await service.setup(validDto, userId, userEmail);

    const orgCreateCall = mockCreate.mock.calls[0];
    expect(orgCreateCall[0]).toMatchObject({
      name: 'CleverGoat',
      slug: 'clevergoat',
      ownerUserId: userId,
    });
  });

  it('creates brand identity with tone preset config', async () => {
    await service.setup(validDto, userId, userEmail);

    // The 5th create call is the brand identity
    const biCreateCall = mockCreate.mock.calls[4];
    expect(biCreateCall[0]).toMatchObject({
      name: 'Professional',
      isDefault: true,
      status: 'active',
      oneLiner: 'AI-first social media platform',
    });
    expect(biCreateCall[0].config).toHaveProperty('toneProfile');
    expect(biCreateCall[0].config.toneProfile.formality).toBe(85);
  });

  it('creates hidden internal content plan', async () => {
    await service.setup(validDto, userId, userEmail);

    // The 7th create call is the content plan
    const cpCreateCall = mockCreate.mock.calls[6];
    expect(cpCreateCall[0]).toMatchObject({
      name: 'Általános',
      internal: true,
      createdBy: userId,
    });
  });

  it('creates brand identity score with initial low score', async () => {
    await service.setup(validDto, userId, userEmail);

    // The 6th create call is the score
    const scoreCreateCall = mockCreate.mock.calls[5];
    expect(scoreCreateCall[0].overallScore).toBe(15);
    expect(scoreCreateCall[0].tips).toBeInstanceOf(Array);
    expect(scoreCreateCall[0].tips.length).toBeGreaterThan(0);
  });

  it('throws ConflictException if user already has an org', async () => {
    mockFindOne.mockResolvedValueOnce({ id: 'existing-org' });

    await expect(service.setup(validDto, userId, userEmail)).rejects.toThrow(ConflictException);
    expect(mockSequelize.transaction).not.toHaveBeenCalled();
  });

  it('rolls back transaction on error', async () => {
    // First findOne returns null (no existing org), second findOne for slug check also null
    mockFindOne.mockResolvedValue(null);
    // Make the 3rd create call (group) fail
    let callCount = 0;
    mockCreate.mockImplementation(async (data) => {
      callCount++;
      if (callCount === 3) throw new Error('DB error');
      return { id: `uuid-${callCount}`, ...data };
    });

    await expect(service.setup(validDto, userId, userEmail)).rejects.toThrow(InternalServerErrorException);
    expect(mockTransaction.rollback).toHaveBeenCalled();
    expect(mockTransaction.commit).not.toHaveBeenCalled();
  });

  it('handles oneLiner being optional', async () => {
    const dtoWithoutOneLiner = { ...validDto, oneLiner: undefined };
    const result = await service.setup(dtoWithoutOneLiner, userId, userEmail);

    expect(result).toHaveProperty('organization');
    const biCreateCall = mockCreate.mock.calls[4];
    expect(biCreateCall[0].oneLiner).toBeNull();
  });

  it('generates unique slug when collision exists', async () => {
    // First findOne: no existing org for user
    // Second findOne (slug check): collision on first try, then null
    mockFindOne
      .mockResolvedValueOnce(null) // No existing org
      .mockResolvedValueOnce({ id: 'other' }) // Slug collision
      .mockResolvedValueOnce(null); // No collision on second try

    await service.setup(validDto, userId, userEmail);

    const orgCreateCall = mockCreate.mock.calls[0];
    expect(orgCreateCall[0].slug).toBe('clevergoat-1');
  });
});
