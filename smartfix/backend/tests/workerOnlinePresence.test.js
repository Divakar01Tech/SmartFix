const jwt = require('jsonwebtoken');

const mockUserFind = jest.fn();
const mockUserFindById = jest.fn();
const mockUserFindByIdAndUpdate = jest.fn();

jest.mock('../models/User', () => ({
  find: (...args) => mockUserFind(...args),
  findById: (...args) => mockUserFindById(...args),
  findByIdAndUpdate: (...args) => mockUserFindByIdAndUpdate(...args),
}));

jest.mock('../models/Otp', () => ({}));
jest.mock('../models/Booking', () => ({}));
jest.mock('../models/InterviewSession', () => ({}));
jest.mock('../services/kycAiService', () => ({ analyzeKycDocument: jest.fn().mockResolvedValue(null) }));

const workerController = require('../controllers/workerController');
const nearbyWorkersController = require('../controllers/nearbyWorkersController');
const workerAuthController = require('../controllers/workerAuthController');

const JWT_SECRET = process.env.JWT_SECRET || 'smartfix_secret_key_2026';

function createMockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.body = data;
      return this;
    },
  };
  return res;
}

describe('Worker Online Presence & Customer Filtering', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('GET /api/workers enforces isOnline: true for customer/public queries', async () => {
    mockUserFind.mockReturnValue({
      select: jest.fn().mockResolvedValue([
        { _id: 'w1', name: 'Online Pro', role: 'worker', isOnline: true, isAvailable: true, availability: 'available' },
      ]),
    });

    const req = { query: {}, headers: {} };
    const res = createMockRes();
    await workerController.getWorkers(req, res);

    expect(res.statusCode).toBe(200);
    expect(mockUserFind).toHaveBeenCalledTimes(1);
    const filterArg = mockUserFind.mock.calls[0][0];
    const hasOnlineFilter = filterArg.$and.some(
      (cond) => cond.isOnline === true && cond.availability?.$ne === 'offline'
    );
    expect(hasOnlineFilter).toBe(true);
  });

  test('GET /api/workers ignores includeOffline=true unless requester has admin JWT', async () => {
    mockUserFind.mockReturnValue({
      select: jest.fn().mockResolvedValue([]),
    });

    const customerToken = jwt.sign({ id: 'c1', role: 'customer' }, JWT_SECRET);
    const reqNonAdmin = { query: { includeOffline: 'true' }, headers: { authorization: `Bearer ${customerToken}` } };
    const resNonAdmin = createMockRes();
    await workerController.getWorkers(reqNonAdmin, resNonAdmin);

    const nonAdminFilter = mockUserFind.mock.calls[0][0];
    expect(nonAdminFilter.$and.some((cond) => cond.isOnline === true)).toBe(true);

    mockUserFind.mockClear();
    const adminToken = jwt.sign({ id: 'a1', role: 'admin' }, JWT_SECRET);
    const reqAdmin = { query: { includeOffline: 'true' }, headers: { authorization: `Bearer ${adminToken}` } };
    const resAdmin = createMockRes();
    await workerController.getWorkers(reqAdmin, resAdmin);

    const adminFilter = mockUserFind.mock.calls[0][0];
    expect(adminFilter.isOnline).toBeUndefined();
    expect(adminFilter.$and).toBeUndefined();
  });

  test('GET /api/nearby-workers enforces isOnline: true and returns empty array when none online', async () => {
    mockUserFind.mockReturnValue({
      select: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([]),
      }),
    });

    const req = { query: { lat: '9.8433', lng: '78.4809', category: 'Plumbing' } };
    const res = createMockRes();
    await nearbyWorkersController.getNearbyWorkers(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.workers).toEqual([]);
    // Must only query once (no offline fallback query)
    expect(mockUserFind).toHaveBeenCalledTimes(1);
    expect(mockUserFind.mock.calls[0][0].isOnline).toBe(true);
  });

  test('workerHeartbeat marks approved worker online and broadcasts socket event', async () => {
    const emitMock = jest.fn();
    const saveMock = jest.fn().mockResolvedValue(true);
    const workerDoc = {
      _id: 'w_123',
      role: 'worker',
      isApproved: true,
      verificationStatus: 'approved',
      manualOffline: false,
      isOnline: false,
      availability: 'offline',
      availabilityStatus: 'Offline',
      save: saveMock,
    };
    mockUserFindById.mockResolvedValue(workerDoc);

    const req = {
      user: { id: 'w_123' },
      body: { lat: 9.92, lng: 78.12 },
      app: { get: () => ({ emit: emitMock }) },
    };
    const res = createMockRes();

    await workerAuthController.workerHeartbeat(req, res);

    expect(res.statusCode).toBe(200);
    expect(workerDoc.isOnline).toBe(true);
    expect(workerDoc.isAvailable).toBe(true);
    expect(workerDoc.availability).toBe('available');
    expect(saveMock).toHaveBeenCalled();
    expect(emitMock).toHaveBeenCalledWith(
      'worker-online-update',
      expect.objectContaining({ workerId: 'w_123', isOnline: true })
    );
  });

  test('workerHeartbeat with offline=true marks worker offline and broadcasts socket event', async () => {
    const emitMock = jest.fn();
    const saveMock = jest.fn().mockResolvedValue(true);
    const workerDoc = {
      _id: 'w_123',
      role: 'worker',
      isApproved: true,
      verificationStatus: 'approved',
      isOnline: true,
      isAvailable: true,
      availability: 'available',
      save: saveMock,
    };
    mockUserFindById.mockResolvedValue(workerDoc);

    const req = {
      user: { id: 'w_123' },
      body: { offline: true },
      app: { get: () => ({ emit: emitMock }) },
    };
    const res = createMockRes();

    await workerAuthController.workerHeartbeat(req, res);

    expect(res.statusCode).toBe(200);
    expect(workerDoc.isOnline).toBe(false);
    expect(workerDoc.isAvailable).toBe(false);
    expect(workerDoc.availability).toBe('offline');
    expect(emitMock).toHaveBeenCalledWith(
      'worker-online-update',
      expect.objectContaining({ workerId: 'w_123', isOnline: false })
    );
  });

  test('logoutWorker marks worker offline via Bearer token and emits socket update', async () => {
    const emitMock = jest.fn();
    mockUserFindByIdAndUpdate.mockResolvedValue({ _id: 'w_999' });

    const workerToken = jwt.sign({ id: 'w_999', role: 'worker' }, JWT_SECRET);
    const req = {
      headers: { authorization: `Bearer ${workerToken}` },
      body: {},
      app: { get: () => ({ emit: emitMock }) },
    };
    const res = createMockRes();

    await workerAuthController.logoutWorker(req, res);

    expect(res.statusCode).toBe(200);
    expect(mockUserFindByIdAndUpdate).toHaveBeenCalledWith(
      'w_999',
      expect.objectContaining({
        $set: expect.objectContaining({
          isOnline: false,
          isAvailable: false,
          availability: 'offline',
        }),
      })
    );
    expect(emitMock).toHaveBeenCalledWith(
      'worker-online-update',
      expect.objectContaining({ workerId: 'w_999', isOnline: false })
    );
  });
});
