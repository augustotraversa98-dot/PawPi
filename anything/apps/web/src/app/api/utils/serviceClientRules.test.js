import { describe, it, expect, vi, beforeEach } from 'vitest';
import sql from '@/app/api/utils/sql';
import { serviceRules, loadServiceRules, clientChangeOptions, SERVICE_RULE_DEFAULTS } from './serviceClientRules';

vi.mock('@/app/api/utils/sql', () => ({ default: vi.fn() }));

beforeEach(() => vi.clearAllMocks());

describe('serviceRules', () => {
  it('falls back to cancel=yes, reschedule=no (before 0201 or no service)', () => {
    expect(serviceRules(undefined)).toEqual(SERVICE_RULE_DEFAULTS);
    expect(serviceRules({ client_can_cancel: null, client_can_reschedule: null })).toEqual({
      client_can_cancel: true,
      client_can_reschedule: false,
    });
  });
  it('reads booleans and the to_jsonb text form', () => {
    expect(serviceRules({ client_can_cancel: 'false', client_can_reschedule: 'true' })).toEqual({
      client_can_cancel: false,
      client_can_reschedule: true,
    });
    expect(serviceRules({ client_can_cancel: false, client_can_reschedule: true })).toEqual({
      client_can_cancel: false,
      client_can_reschedule: true,
    });
  });
});

describe('loadServiceRules', () => {
  it('no service id → defaults, no query', async () => {
    expect(await loadServiceRules(null)).toEqual(SERVICE_RULE_DEFAULTS);
    expect(sql).not.toHaveBeenCalled();
  });
  it('reads the service row', async () => {
    sql.mockResolvedValueOnce([{ client_can_cancel: 'false', client_can_reschedule: 'true' }]);
    expect(await loadServiceRules(9)).toEqual({ client_can_cancel: false, client_can_reschedule: true });
  });
});

describe('clientChangeOptions', () => {
  const both = { client_can_cancel: true, client_can_reschedule: true };
  const live = { provider_id: 3, booking_status: 'confirmed', payment_state: 'paid' };

  it('an upcoming business booking follows the service switches', () => {
    expect(clientChangeOptions(live, both)).toEqual({ can_cancel: true, can_reschedule: true, refund_pending: false });
    expect(clientChangeOptions(live, { client_can_cancel: false, client_can_reschedule: false })).toEqual({
      can_cancel: false,
      can_reschedule: false,
      refund_pending: false,
    });
  });
  it('a personal appointment (no business) is not governed here', () => {
    expect(clientChangeOptions({ ...live, provider_id: null }, both).can_cancel).toBe(false);
  });
  it('a released or declined payment has nothing to cancel or move', () => {
    for (const payment_state of ['expired', 'failed']) {
      const o = clientChangeOptions({ ...live, booking_status: 'requested', payment_state }, both);
      expect(o.can_cancel).toBe(false);
      expect(o.can_reschedule).toBe(false);
    }
  });
  it('an unpaid hold can be cancelled but not moved', () => {
    const o = clientChangeOptions({ ...live, booking_status: 'requested', payment_state: 'awaiting' }, both);
    expect(o.can_cancel).toBe(true);
    expect(o.can_reschedule).toBe(false);
  });
  it('a cancelled booking paid online waits for the business refund', () => {
    expect(clientChangeOptions({ ...live, booking_status: 'cancelled' }, both)).toEqual({
      can_cancel: false,
      can_reschedule: false,
      refund_pending: true,
    });
  });
});
