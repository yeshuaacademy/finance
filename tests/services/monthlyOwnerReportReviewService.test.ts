import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  prepareMonthlyAdministratorDelivery,
  prepareMonthlyOwnerPreview,
  stageApprovedMonthlyAdministratorDelivery,
  type MonthlyReviewFacts,
  type OwnerPreviewReceipt,
} from '../../server/services/monthlyOwnerReportReviewService';
import { approveSnapshot, prepareDispatch } from '../../server/services/reportApprovalDispatchService';

vi.mock('../../server/services/reportApprovalDispatchService', () => ({
  approveSnapshot: vi.fn(),
  prepareDispatch: vi.fn(),
}));

const artifact = (format: 'HTML' | 'PDF' | 'XLSX', value: string) => ({
  format,
  filename: `monthly.${format.toLowerCase()}`,
  content: Buffer.from(value),
  sha256: createHash('sha256').update(value).digest('hex'),
});

const fixture = (): MonthlyReviewFacts => ({
  workspaceId: 'ws-test',
  ready: true,
  owner: { actorId: 'owner-test', email: ' Owner@example.test ' },
  administrators: [
    { email: 'Second@example.test', name: 'Second', active: true },
    { email: 'first@example.test', name: 'First', active: true },
    { email: 'inactive@example.test', active: false },
  ],
  fromAddress: 'reports@example.test',
  subject: 'Monthly test report',
  snapshot: {
    id: 'snapshot-test',
    workspaceId: 'ws-test',
    snapshotHash: 'a'.repeat(64),
    kind: 'MONTHLY',
    year: 2026,
    month: 11,
    periodCloses: [{ id: 'close-test', version: 1, status: 'CLOSED' }],
    artifacts: [artifact('PDF', 'pdf'), artifact('HTML', '<p>test</p>'), artifact('XLSX', 'excel')],
  },
});

function ownerApproval(facts: MonthlyReviewFacts) {
  const { reviewKey } = prepareMonthlyOwnerPreview(facts);
  return {
    actor: { userId: 'db-user-test', actorId: 'owner-test', role: 'admin' },
    confirmed: true,
    expectedReviewKey: reviewKey,
    preview: {
      reviewKey,
      recipient: 'owner@example.test',
      status: 'SENT',
      providerMessageId: 'fake-provider-message',
    } satisfies OwnerPreviewReceipt as OwnerPreviewReceipt,
  };
}

describe('monthly owner report review', () => {
  beforeEach(() => vi.clearAllMocks());

  it('prepares an owner-only preview and the same immutable artifacts for two administrators', () => {
    const facts = fixture();
    const preview = prepareMonthlyOwnerPreview(facts);
    const final = prepareMonthlyAdministratorDelivery(facts, ownerApproval(facts));
    expect(preview.payload.to).toEqual(['owner@example.test']);
    expect(preview.payload.subject).toBe('[Ter beoordeling] Monthly test report');
    expect(final.payload.to).toEqual(['first@example.test', 'second@example.test']);
    expect(final.payload.subject).toBe('Monthly test report');
    expect(final.payload.html).toBe(preview.payload.html);
    expect(final.payload.attachments).toEqual(preview.payload.attachments);
    expect(final.deliveryKey).not.toBe(preview.deliveryKey);
    facts.administrators.reverse();
    facts.snapshot.artifacts.reverse();
    expect(prepareMonthlyOwnerPreview(facts).deliveryKey).toBe(preview.deliveryKey);
    expect(prepareMonthlyAdministratorDelivery(facts, ownerApproval(facts)).deliveryKey).toBe(final.deliveryKey);
  });

  it.each([
    { userId: 'other', actorId: 'other-admin', role: 'admin', confirmed: true },
    { userId: 'owner-test', actorId: 'owner-test', role: 'reviewer', confirmed: true },
    { userId: 'owner-test', actorId: 'owner-test', role: undefined, confirmed: true },
    { userId: 'owner-test', actorId: 'owner-test', role: 'admin', confirmed: false },
  ])('does not stage dispatch without an explicit authenticated owner approval', async ({ confirmed, ...actor }) => {
    const facts = fixture();
    const tx = {} as Prisma.TransactionClient;
    await expect(stageApprovedMonthlyAdministratorDelivery(tx, facts, {
      ...ownerApproval(facts), actor, confirmed,
    })).rejects.toMatchObject({ code: 'OWNER_REQUIRED' });
    expect(approveSnapshot).not.toHaveBeenCalled();
    expect(prepareDispatch).not.toHaveBeenCalled();
  });

  it.each(['PENDING', 'FAILED', 'MISSING', 'WRONG_RECIPIENT', 'WRONG_REVIEW', 'NO_MESSAGE_ID'])(
    'rejects nonmatching owner receipts: %s',
    (kind) => {
      const facts = fixture();
      const approval = ownerApproval(facts);
      const receipt = approval.preview;
      if (kind === 'PENDING' || kind === 'FAILED') receipt.status = kind;
      if (kind === 'WRONG_RECIPIENT') receipt.recipient = 'first@example.test';
      if (kind === 'WRONG_REVIEW') receipt.reviewKey = 'wrong-key';
      if (kind === 'NO_MESSAGE_ID') receipt.providerMessageId = null;
      expect(() => prepareMonthlyAdministratorDelivery(facts, {
        ...approval,
        preview: kind === 'MISSING' ? null : receipt,
      })).toThrow(expect.objectContaining({ code: 'PREVIEW_REQUIRED' }));
    },
  );

  it('requires a new preview if administrator contacts, approval subject, or verified bytes change', () => {
    const facts = fixture();
    const approvedFacts = ownerApproval(facts);
    facts.administrators[0].email = 'replacement@example.test';
    expect(() => prepareMonthlyAdministratorDelivery(facts, approvedFacts)).toThrow(
      expect.objectContaining({ code: 'STALE_REVIEW' }),
    );
    facts.administrators[0].email = 'second@example.test';
    facts.subject = 'Replacement subject';
    expect(() => prepareMonthlyAdministratorDelivery(facts, approvedFacts)).toThrow(
      expect.objectContaining({ code: 'STALE_REVIEW' }),
    );
    facts.subject = 'Monthly test report';
    facts.snapshot.artifacts[0] = artifact('PDF', 'replacement');
    expect(() => prepareMonthlyAdministratorDelivery(facts, approvedFacts)).toThrow(
      expect.objectContaining({ code: 'STALE_REVIEW' }),
    );
  });

  it('rejects tampered bytes, missing artifacts, and a reopened period', () => {
    const facts = fixture();
    facts.snapshot.artifacts[0].content = Buffer.from('tampered pdf');
    expect(() => prepareMonthlyOwnerPreview(facts)).toThrow(
      expect.objectContaining({ code: 'ARTIFACT_INTEGRITY' }),
    );
    facts.snapshot.artifacts.shift();
    expect(() => prepareMonthlyOwnerPreview(facts)).toThrow(
      expect.objectContaining({ code: 'ARTIFACT_INTEGRITY' }),
    );
    facts.snapshot.periodCloses[0].status = 'REOPENED';
    expect(() => prepareMonthlyOwnerPreview(facts)).toThrow(expect.objectContaining({ code: 'NOT_READY' }));
  });

  it('rejects incomplete or unbound snapshots and missing, duplicated, or owner-alias recipients', () => {
    const facts = fixture();
    facts.ready = false;
    expect(() => prepareMonthlyOwnerPreview(facts)).toThrow(expect.objectContaining({ code: 'NOT_READY' }));
    facts.ready = true;
    facts.snapshot.workspaceId = 'wrong-tenant';
    expect(() => prepareMonthlyOwnerPreview(facts)).toThrow(expect.objectContaining({ code: 'NOT_READY' }));
    facts.snapshot.workspaceId = facts.workspaceId;
    facts.snapshot.periodCloses = [];
    expect(() => prepareMonthlyOwnerPreview(facts)).toThrow(expect.objectContaining({ code: 'NOT_READY' }));
    facts.snapshot.periodCloses = fixture().snapshot.periodCloses;
    facts.administrators[0].email = 'owner@example.test';
    expect(() => prepareMonthlyOwnerPreview(facts)).toThrow(expect.objectContaining({ code: 'CONFIGURATION' }));
    facts.administrators[0].email = ' FIRST@example.test ';
    expect(() => prepareMonthlyOwnerPreview(facts)).toThrow(expect.objectContaining({ code: 'CONFIGURATION' }));
    facts.administrators[0].active = false;
    expect(() => prepareMonthlyOwnerPreview(facts)).toThrow(expect.objectContaining({ code: 'CONFIGURATION' }));
  });

  it('stages an approval and uniquely keyed dispatch in the same transaction without a provider', async () => {
    const facts = fixture();
    const approval = ownerApproval(facts);
    const tx = {} as Prisma.TransactionClient;
    const final = prepareMonthlyAdministratorDelivery(facts, approval);
    vi.mocked(approveSnapshot).mockResolvedValueOnce({ approvalId: 'approval' } as Awaited<ReturnType<typeof approveSnapshot>>);
    vi.mocked(prepareDispatch).mockResolvedValueOnce({ dispatchId: 'dispatch' } as Awaited<ReturnType<typeof prepareDispatch>>);
    expect(await stageApprovedMonthlyAdministratorDelivery(tx, facts, approval)).toEqual({
      approvalId: 'approval', dispatchId: 'dispatch',
    });
    expect(approveSnapshot).toHaveBeenCalledWith(tx, {
      actor: approval.actor,
      workspaceId: facts.workspaceId,
      reportSnapshotId: facts.snapshot.id,
      expectedSnapshotHash: facts.snapshot.snapshotHash,
    });
    expect(prepareDispatch).toHaveBeenCalledWith(tx, expect.objectContaining({
      reportApprovalId: 'approval',
      deliveryKey: final.deliveryKey,
      recipients: final.recipients,
      recipientHash: final.recipientHash,
      contentHash: final.contentHash,
    }));
  });
});
