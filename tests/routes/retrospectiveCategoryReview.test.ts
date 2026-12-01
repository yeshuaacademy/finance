import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setRequestActor } from '../../server/auth/requestContext';
import { getRetrospectiveCategoryReview } from '../../server/routes/retrospectiveCategoryReview';

const findMany = vi.hoisted(() => vi.fn());
vi.mock('../../server/prismaClient', () => ({ prisma: { transactionBooking: { findMany } } }));

const request = (role: 'admin' | 'viewer') => {
  const req = { query: { workspaceId: 'external' } };
  setRequestActor(req, { userId: 'admin1', workspaceId: 'trusted', role, actorId: 'admin1', actorEmail: 'fixture@example.test' });
  return req as never;
};

const response = () => ({
  statusCode: 200,
  headers: {} as Record<string, string>,
  body: undefined as unknown,
  status(code: number) { this.statusCode = code; return this; },
  set(name: string, value: string) { this.headers[name] = value; return this; },
  json(body: unknown) { this.body = body; return this; },
});

const booking = (id: string, date: string, categoryId: string, correction = false) => ({
  id: 'b-' + id, transactionId: id, evidenceHash: 'eh-' + id,
  projectId: 'project', transactionTypeId: 'type', categoryId,
  transaction: {
    id, date: new Date(date), accountId: 'acct', counterparty: 'private fixture merchant',
    direction: 'debit', amountMinor: 100n, description: 'private fixture description', reference: 'fixed subscription',
    rawRow: { 'Counterparty IBAN': 'NL89INGB1234567890' },
    ledger: { lockedAt: null, periodCloses: correction ? [] : [{ id: 'closed' }] },
    reviewDecisions: correction ? [{
      id: 'decision', actorId: 'admin1', action: 'CHANGE_BOOKING', evidenceHash: 'correction-evidence',
      afterBookingId: 'b-' + id, beforeProjectId: 'project', beforeTypeId: 'type', beforeCategoryId: 'old',
      afterProjectId: 'project', afterTypeId: 'type', afterCategoryId: categoryId,
    }] : [],
  },
});

describe('retrospective review route', () => {
  beforeEach(() => findMany.mockReset());
  it('rejects viewers before querying', async () => {
    const res = response();
    await getRetrospectiveCategoryReview(request('viewer'), res as never);
    expect(res.statusCode).toBe(403);
    expect(findMany).not.toHaveBeenCalled();
  });
  it('derives scope from the actor and reports only a guarded review proposal', async () => {
    const res = response();
    findMany.mockResolvedValue([booking('old','2026-01-01','old'), booking('new','2026-02-01','fixed',true)]);
    await getRetrospectiveCategoryReview(request('admin'), res as never);
    expect(findMany.mock.calls[0][0].where).toEqual({workspaceId:'trusted',project:{workspaceId:'trusted'},transactionType:{workspaceId:'trusted'},category:{workspaceId:'trusted'}});
    expect(res.headers['Cache-Control']).toBe('no-store');
    expect(res.body).toMatchObject({ writesPerformed:false,bankMovementDeltaMinor:'0',
      candidates:[{ transactionId:'old',disposition:'LOCKED_REOPEN_REQUIRED',proposed:{categoryId:'fixed'} }] });
    expect(JSON.stringify(res.body)).not.toContain('private fixture');
  });
  it('exposes no partial correction plan when the scope cap is exceeded', async () => {
    const res = response();
    findMany.mockResolvedValue(Array(10001).fill({}));
    await getRetrospectiveCategoryReview(request('admin'), res as never);
    expect(res.statusCode).toBe(422);
  });
});
