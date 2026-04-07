import { Test, TestingModule } from '@nestjs/testing';
import { getConnectionToken } from '@nestjs/sequelize';
import { HealthController } from '../../../src/health/health.controller';

const mockSequelize = {
  authenticate: jest.fn(),
};

describe('HealthController', () => {
  let controller: HealthController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [{ provide: getConnectionToken(), useValue: mockSequelize }],
    }).compile();

    controller = module.get<HealthController>(HealthController);
    jest.clearAllMocks();
  });

  it('returns ok when database is connected', async () => {
    mockSequelize.authenticate.mockResolvedValue(undefined);

    const result = await controller.check();

    expect(result.status).toBe('ok');
    expect(result.database).toBe('connected');
    expect(result.timestamp).toBeDefined();
  });

  it('throws when database is unavailable', async () => {
    mockSequelize.authenticate.mockRejectedValue(
      new Error('Connection refused'),
    );

    await expect(controller.check()).rejects.toThrow('Connection refused');
  });
});
