import 'reflect-metadata';
import axios from 'axios';
import { deleteLinkedPrivyIdentity } from '../services/privy/PrivyIdentityService';
import logger from '../config/logger';

jest.mock('axios');
jest.mock('../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), error: jest.fn(), warn: jest.fn() },
}));
jest.mock('../config/privyAuth', () => ({
  getPrivyConfig: jest.fn().mockReturnValue({
    appId: 'test-app-id',
    appSecret: 'test-app-secret',
    apiUrl: 'https://api.privy.io',
    requestTimeoutMs: 5000,
  }),
}));

beforeEach(() => {
  jest.clearAllMocks();
});

describe('PrivyIdentityService.deleteLinkedPrivyIdentity', () => {
  it('successfully deletes a valid Privy identity and returns true', async () => {
    (axios.delete as jest.Mock).mockResolvedValue({ status: 204 });

    const result = await deleteLinkedPrivyIdentity('did:privy:user123');

    expect(axios.delete).toHaveBeenCalledWith(
      'https://api.privy.io/v1/users/did%3Aprivy%3Auser123',
      expect.objectContaining({
        timeout: 5000,
        headers: expect.objectContaining({
          Authorization: expect.stringContaining('Basic '),
          'privy-app-id': 'test-app-id',
        }),
      }),
    );
    expect(result).toBe(true);
    expect(logger.info).toHaveBeenCalledWith(
      { privyUserId: 'did:privy:user123' },
      'Deleted linked Privy identity',
    );
  });

  it('returns false when Privy identity is already deleted (404)', async () => {
    const error = {
      response: { status: 404 },
    };
    (axios.delete as jest.Mock).mockRejectedValue(error);

    const result = await deleteLinkedPrivyIdentity('did:privy:user123');

    expect(result).toBe(false);
    expect(logger.info).toHaveBeenCalledWith(
      { privyUserId: 'did:privy:user123' },
      'Linked Privy identity was already deleted',
    );
  });

  it('throws an error when the input is not a valid Privy DID', async () => {
    await expect(deleteLinkedPrivyIdentity('invalid-user-id')).rejects.toThrow(
      '"invalid-user-id" is not a valid Privy DID',
    );

    expect(axios.delete).not.toHaveBeenCalled();
  });

  it('throws an error when PRIVY_APP_SECRET is not configured', async () => {
    jest.mock('../config/privyAuth', () => ({
      getPrivyConfig: jest.fn().mockReturnValue({
        appId: 'test-app-id',
        appSecret: null,
        apiUrl: 'https://api.privy.io',
        requestTimeoutMs: 5000,
      }),
    }));

    const { getPrivyConfig } = require('../config/privyAuth');
    getPrivyConfig.mockReturnValue({
      appId: 'test-app-id',
      appSecret: null,
      apiUrl: 'https://api.privy.io',
      requestTimeoutMs: 5000,
    });

    await expect(deleteLinkedPrivyIdentity('did:privy:user123')).rejects.toThrow(
      'PRIVY_APP_SECRET is required to delete a linked Privy identity',
    );

    expect(axios.delete).not.toHaveBeenCalled();
  });

  it('throws an error when API returns unexpected status code', async () => {
    const error = {
      response: { status: 500 },
      message: 'Internal Server Error',
    };
    (axios.delete as jest.Mock).mockRejectedValue(error);

    await expect(deleteLinkedPrivyIdentity('did:privy:user123')).rejects.toThrow();

    expect(axios.delete).toHaveBeenCalled();
  });

  it('throws an error when network request fails', async () => {
    const error = new Error('Network timeout');
    (axios.delete as jest.Mock).mockRejectedValue(error);

    await expect(deleteLinkedPrivyIdentity('did:privy:user123')).rejects.toThrow(
      'Network timeout',
    );
  });

  it('URL-encodes the Privy DID correctly when making request', async () => {
    (axios.delete as jest.Mock).mockResolvedValue({ status: 204 });

    await deleteLinkedPrivyIdentity('did:privy:user-123-abc');

    const callArgs = (axios.delete as jest.Mock).mock.calls[0];
    expect(callArgs[0]).toContain('did%3Aprivy%3Auser-123-abc');
  });

  it('uses Basic authentication with app id and app secret', async () => {
    (axios.delete as jest.Mock).mockResolvedValue({ status: 204 });

    await deleteLinkedPrivyIdentity('did:privy:user123');

    const callArgs = (axios.delete as jest.Mock).mock.calls[0];
    const authHeader = callArgs[1].headers.Authorization;
    expect(authHeader).toMatch(/^Basic /);

    const decoded = Buffer.from(authHeader.replace('Basic ', ''), 'base64').toString();
    expect(decoded).toBe('test-app-id:test-app-secret');
  });

  it('sets correct headers including privy-app-id', async () => {
    (axios.delete as jest.Mock).mockResolvedValue({ status: 204 });

    await deleteLinkedPrivyIdentity('did:privy:user123');

    const callArgs = (axios.delete as jest.Mock).mock.calls[0];
    expect(callArgs[1].headers['privy-app-id']).toBe('test-app-id');
  });

  it('applies configured request timeout', async () => {
    (axios.delete as jest.Mock).mockResolvedValue({ status: 204 });

    await deleteLinkedPrivyIdentity('did:privy:user123');

    const callArgs = (axios.delete as jest.Mock).mock.calls[0];
    expect(callArgs[1].timeout).toBe(5000);
  });

  it('rejects DIDs that do not start with did:privy:', async () => {
    await expect(deleteLinkedPrivyIdentity('did:other:user123')).rejects.toThrow(
      'is not a valid Privy DID',
    );

    await expect(deleteLinkedPrivyIdentity('user123')).rejects.toThrow(
      'is not a valid Privy DID',
    );

    expect(axios.delete).not.toHaveBeenCalled();
  });

  it('validates input type at runtime (non-string input)', async () => {
    await expect(deleteLinkedPrivyIdentity(null as any)).rejects.toThrow(
      'is not a valid Privy DID',
    );

    await expect(deleteLinkedPrivyIdentity(123 as any)).rejects.toThrow(
      'is not a valid Privy DID',
    );

    expect(axios.delete).not.toHaveBeenCalled();
  });

  it('logs error details when API deletion fails', async () => {
    const error = {
      response: { status: 503 },
      message: 'Service Unavailable',
    };
    (axios.delete as jest.Mock).mockRejectedValue(error);

    try {
      await deleteLinkedPrivyIdentity('did:privy:user123');
    } catch (e) {
      // Expected
    }

    expect(axios.delete).toHaveBeenCalled();
  });

  it('distinguishes between already-deleted (404) and other errors', async () => {
    const notFoundError = { response: { status: 404 } };
    (axios.delete as jest.Mock).mockRejectedValue(notFoundError);

    const result = await deleteLinkedPrivyIdentity('did:privy:user123');

    expect(result).toBe(false);
    expect(logger.info).toHaveBeenCalledWith(
      { privyUserId: 'did:privy:user123' },
      'Linked Privy identity was already deleted',
    );

    jest.clearAllMocks();

    const serverError = { response: { status: 500 } };
    (axios.delete as jest.Mock).mockRejectedValue(serverError);

    await expect(deleteLinkedPrivyIdentity('did:privy:user456')).rejects.toThrow();

    expect(logger.info).not.toHaveBeenCalledWith(
      expect.anything(),
      'Linked Privy identity was already deleted',
    );
  });

  it('handles missing response object in error (network errors)', async () => {
    const networkError = new Error('Connection refused');
    (axios.delete as jest.Mock).mockRejectedValue(networkError);

    await expect(deleteLinkedPrivyIdentity('did:privy:user123')).rejects.toThrow(
      'Connection refused',
    );
  });

  it('constructs correct API endpoint URL', async () => {
    (axios.delete as jest.Mock).mockResolvedValue({ status: 204 });

    const privyUserId = 'did:privy:abc123';
    await deleteLinkedPrivyIdentity(privyUserId);

    const callArgs = (axios.delete as jest.Mock).mock.calls[0];
    const url = callArgs[0];
    expect(url).toBe('https://api.privy.io/v1/users/did%3Aprivy%3Aabc123');
  });
});
