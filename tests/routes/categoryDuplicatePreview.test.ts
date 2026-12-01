import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setRequestActor } from '../../server/auth/requestContext';
import { postCategoryDuplicatePreview } from '../../server/routes/categoryDuplicatePreview';

const database = vi.hoisted(() => ({ $queryRaw: vi.fn() }));
vi.mock('../../server/prismaClient', () => ({ prisma: database }));

const makeRequest = (role: 'admin' | 'viewer', body: unknown) => {
  const request = { body };
  setRequestActor(request, {
    userId: 'tester',
    workspaceId: 'authenticated-workspace',
    role,
    actorId: 'tester',
    actorEmail: 'tester@example.test',
  });
  return request;
};

const makeResponse = () => ({
  statusCode: 200,
  headers: {} as Record<string, string>,
  body: undefined as unknown,
  status(code: number) { this.statusCode = code; return this; },
  set(name: string, value: string) { this.headers[name] = value; return this; },
  json(payload: unknown) { this.body = payload; return this; },
});

describe('read-only category duplicate preview route', () => {
  beforeEach(() => {
    database.$queryRaw.mockReset();
    database.$queryRaw.mockResolvedValue([]);
  });

  it('rejects viewers before querying', async () => {
    const response = makeResponse();
    await postCategoryDuplicatePreview(makeRequest('viewer', {}) as never, response as never);
    expect(response.statusCode).toBe(403);
    expect(database.$queryRaw).not.toHaveBeenCalled();
  });

  it('always derives its workspace from the authenticated actor', async () => {
    const response = makeResponse();
    await postCategoryDuplicatePreview(makeRequest('admin', {
      workspaceId: 'untrusted-workspace',
      hints: [{ left: 'Websitekosten', right: 'Hosting' }],
    }) as never, response as never);
    expect(database.$queryRaw).toHaveBeenCalledOnce();
    expect(database.$queryRaw.mock.calls[0][0].values).toEqual(['authenticated-workspace']);
    expect(response.body).toEqual({ dryRun: true, writesPerformed: false, scopes: [] });
    expect(response.headers['Cache-Control']).toBe('no-store');
  });

  it.each([
    { hints: null },
    { hints: ['not a pair'] },
    { hints: [{ left: ' ', right: 'Hosting' }] },
    { hints: [{ left: 'a'.repeat(201), right: 'Hosting' }] },
    { hints: Array(26).fill({ left: 'One', right: 'Two' }) },
  ])('rejects malformed or oversized hints: %j', async (body) => {
    const response = makeResponse();
    await postCategoryDuplicatePreview(makeRequest('admin', body) as never, response as never);
    expect(response.statusCode).toBe(422);
    expect(database.$queryRaw).not.toHaveBeenCalled();
  });
});
