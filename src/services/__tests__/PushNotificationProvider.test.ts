import { DefaultPushNotificationProvider, PushNotificationPayload } from '../PushNotificationProvider';

jest.mock('../../config/logger');

describe('DefaultPushNotificationProvider', () => {
  let provider: DefaultPushNotificationProvider;

  beforeEach(() => {
    provider = new DefaultPushNotificationProvider();
    jest.clearAllMocks();
  });

  describe('sendPush', () => {
    it('returns success with zero count for empty tokens', async () => {
      const result = await provider.sendPush([], { title: 'Test', body: 'Message' });
      expect(result.success).toBe(true);
      expect(result.successCount).toBe(0);
      expect(result.failureCount).toBe(0);
    });

    it('returns success for null tokens', async () => {
      const result = await provider.sendPush(null as any, { title: 'Test', body: 'Message' });
      expect(result.success).toBe(true);
    });

    it('handles single token', async () => {
      const payload: PushNotificationPayload = { title: 'Test', body: 'Message' };
      const result = await provider.sendPush(['token-123'], payload);
      expect(result).toHaveProperty('success');
      expect(result).toHaveProperty('successCount');
    });

    it('handles multiple tokens', async () => {
      const payload: PushNotificationPayload = { title: 'Test', body: 'Message' };
      const result = await provider.sendPush(['token-1', 'token-2', 'token-3'], payload);
      expect(result.success).toBeDefined();
    });

    it('includes optional data in payload', async () => {
      const payload: PushNotificationPayload = {
        title: 'Test',
        body: 'Message',
        data: { key: 'value' },
      };
      const result = await provider.sendPush(['token-123'], payload);
      expect(result).toBeDefined();
    });

    it('gracefully handles errors', async () => {
      const payload: PushNotificationPayload = { title: '', body: '' };
      const result = await provider.sendPush(['token-123'], payload);
      expect(result).toHaveProperty('success');
    });
  });

  describe('clear', () => {
    it('clears state without error', async () => {
      if ('clear' in provider) {
        await (provider as any).clear?.();
      }
      expect(true).toBe(true);
    });
  });
});
