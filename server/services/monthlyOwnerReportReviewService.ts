/**
 * Two-stage monthly report delivery. The existing explicit-send endpoint is
 * intentionally independent of this workflow.
 *
 * Inputs are server-side facts, not an HTTP request body: load current
 * workspace settings, reconciliation/close data, and the persisted provider
 * receipt before calling this service. No function here sends email.
 */
import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { approveSnapshot, prepareDispatch, type ApprovalActor } from './reportApprovalDispatchService';
import type { ReportEmailPayload } from './reportEmailProvider';
import { normalizeRecipients } from './recipientNormalization';

type Format = 'HTML' | 'PDF' | 'XLSX';
type Artifact = { format: Format; filename: string; sha256: string; content: Uint8Array };

export type MonthlyReviewFacts = {
  workspaceId: string;
  owner: { actorId: string; email: string };
  administrators: Array<{ email: string; name?: string | null; active: boolean }>;
  snapshot: {
    id: string;
    workspaceId: string;
    snapshotHash: string;
    kind: 'MONTHLY' | 'YEARLY';
    year: number;
    month: number | null;
    periodCloses: Array<{ id: string; version: number; status: string }>;
    artifacts: Artifact[];
  };
  /** True only when the persisted statement reconciliation is balanced and all bookings reviewed. */
  ready: boolean;
  fromAddress: string;
  subject: string;
};

export type OwnerPreviewReceipt = {
  reviewKey: string;
  recipient: string;
  status: 'PENDING' | 'SENT' | 'FAILED';
  providerMessageId: string | null;
};

export class MonthlyOwnerReviewError extends Error {
  constructor(public readonly code: 'NOT_READY' | 'CONFIGURATION' | 'ARTIFACT_INTEGRITY' |
    'OWNER_REQUIRED' | 'PREVIEW_REQUIRED' | 'STALE_REVIEW', message: string) {
    super(message);
    this.name = 'MonthlyOwnerReviewError';
  }
}

const sha256 = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
const formats: readonly Format[] = ['HTML', 'PDF', 'XLSX'];

function prepareReview(facts: MonthlyReviewFacts) {
  const { snapshot, workspaceId, owner, fromAddress, subject } = facts;
  if (!workspaceId || snapshot.workspaceId !== workspaceId || snapshot.kind !== 'MONTHLY' ||
    !snapshot.id || !/^[a-f0-9]{64}$/.test(snapshot.snapshotHash) ||
    !Number.isInteger(snapshot.year) || !snapshot.month || !Number.isInteger(snapshot.month) ||
    snapshot.month < 1 || snapshot.month > 12 || !facts.ready ||
    snapshot.periodCloses.length === 0 || snapshot.periodCloses.some((p) => p.status !== 'CLOSED')) {
    throw new MonthlyOwnerReviewError('NOT_READY', 'A reconciled, fully reviewed, closed monthly snapshot is required.');
  }

  const active = facts.administrators.filter((administrator) => administrator.active);
  const addresses = (() => {
    try {
      return {
        owner: normalizeRecipients([{ email: owner.email }]).recipients[0].email,
        final: normalizeRecipients(active),
      };
    } catch {
      throw new MonthlyOwnerReviewError('CONFIGURATION', 'One or more report recipients is invalid.');
    }
  })();
  if (!owner.actorId.trim() || !fromAddress.trim() || !subject.trim() ||
    active.length !== 2 || addresses.final.recipients.length !== 2 ||
    addresses.final.recipients.some((r) => r.email === addresses.owner)) {
    throw new MonthlyOwnerReviewError('CONFIGURATION', 'Configure a review owner and two distinct active administrators.');
  }

  const artifacts = formats.map((format) => {
    const matches = snapshot.artifacts.filter((a) => a.format === format);
    const artifact = matches[0];
    if (matches.length !== 1 || !artifact.filename.trim() || artifact.content.byteLength === 0 ||
      sha256(artifact.content) !== artifact.sha256) {
      throw new MonthlyOwnerReviewError('ARTIFACT_INTEGRITY', 'The stored report artifacts are incomplete or changed.');
    }
    return artifact;
  });
  const [html, ...attachments] = artifacts;
  const contentHash = sha256(JSON.stringify(artifacts.map(({ format, filename, sha256 }) =>
    ({ format, filename, sha256 }))));
  const periodCloses = [...snapshot.periodCloses].sort((a, b) => a.id.localeCompare(b.id))
    .map(({ id, version }) => ({ id, version }));
  const reviewKey = sha256(JSON.stringify({
    protocol: 'monthly-owner-report-v1',
    workspaceId,
    snapshotId: snapshot.id,
    snapshotHash: snapshot.snapshotHash,
    year: snapshot.year,
    month: snapshot.month,
    periodCloses,
    contentHash,
    ownerId: owner.actorId,
    ownerEmail: addresses.owner,
    administratorHash: addresses.final.recipientHash,
    fromAddress,
    subject,
  }));

  const payload = {
    from: fromAddress,
    subject,
    html: Buffer.from(html.content).toString('utf8'),
    attachments: attachments.map((a) => ({ filename: a.filename, content: Buffer.from(a.content) })),
  };

  return { reviewKey, addresses, payload, contentHash };
}

/** A scheduler/worker must persist and claim this delivery key before sending. */
export function prepareMonthlyOwnerPreview(facts: MonthlyReviewFacts): {
  reviewKey: string;
  deliveryKey: string;
  payload: ReportEmailPayload;
} {
  const { reviewKey, addresses, payload } = prepareReview(facts);
  return {
    reviewKey,
    deliveryKey: sha256(`preview:${reviewKey}`),
    payload: { ...payload, subject: `[Ter beoordeling] ${payload.subject}`, to: [addresses.owner] },
  };
}

export function prepareMonthlyAdministratorDelivery(
  facts: MonthlyReviewFacts,
  approval: {
    actor: ApprovalActor;
    confirmed: boolean;
    expectedReviewKey: string;
    /** Load from persisted owner-only dispatch; never trust a client-supplied receipt. */
    preview: OwnerPreviewReceipt | null;
  },
) {
  const approverId = approval.actor.actorId ?? approval.actor.userId;
  if (approval.actor.role !== 'admin' || approverId !== facts.owner.actorId || approval.confirmed !== true) {
    throw new MonthlyOwnerReviewError('OWNER_REQUIRED', 'The report owner must explicitly approve this delivery.');
  }

  const { reviewKey, addresses, payload, contentHash } = prepareReview(facts);
  if (approval.expectedReviewKey !== reviewKey) {
    throw new MonthlyOwnerReviewError('STALE_REVIEW', 'The report or its delivery configuration changed. Review a new preview.');
  }
  if (approval.preview?.status !== 'SENT' || approval.preview.reviewKey !== reviewKey ||
    approval.preview.recipient !== addresses.owner || !approval.preview.providerMessageId?.trim()) {
    throw new MonthlyOwnerReviewError('PREVIEW_REQUIRED', 'The exact report must be sent to the owner before approval.');
  }

  return {
    reviewKey,
    deliveryKey: sha256(`administrators:${reviewKey}`),
    recipients: addresses.final.recipients,
    recipientHash: addresses.final.recipientHash,
    contentHash,
    payload: { ...payload, to: addresses.final.recipients.map((recipient) => recipient.email) },
  };
}

/**
 * Persist approval and stage a uniquely keyed dispatch in the caller's single
 * database transaction. A worker is responsible for a durable claim before
 * calling a provider, and for checking the approval has not been revoked.
 */
export async function stageApprovedMonthlyAdministratorDelivery(
  tx: Prisma.TransactionClient,
  facts: MonthlyReviewFacts,
  approval: Parameters<typeof prepareMonthlyAdministratorDelivery>[1],
) {
  const plan = prepareMonthlyAdministratorDelivery(facts, approval);
  const snapshot = await approveSnapshot(tx, {
    actor: approval.actor,
    workspaceId: facts.workspaceId,
    reportSnapshotId: facts.snapshot.id,
    expectedSnapshotHash: facts.snapshot.snapshotHash,
  });
  const dispatch = await prepareDispatch(tx, {
    actor: approval.actor,
    workspaceId: facts.workspaceId,
    reportSnapshotId: facts.snapshot.id,
    reportApprovalId: snapshot.approvalId,
    deliveryKey: plan.deliveryKey,
    fromAddress: plan.payload.from,
    subject: plan.payload.subject,
    recipients: plan.recipients,
    recipientHash: plan.recipientHash,
    contentHash: plan.contentHash,
  });
  return { approvalId: snapshot.approvalId, dispatchId: dispatch.dispatchId };
}
