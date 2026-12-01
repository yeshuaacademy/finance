import type { Request, Response } from 'express';
import { requireAdmin } from '../auth/requestContext';
import { prisma } from '../prismaClient';
import { planRetrospectiveCategoryReview, type ConfirmedCorrection } from '../services/retrospectiveCategoryReview';
import { toHistorySuggestionFacts } from '../services/transactionSuggestionFacts';

const MAX_BOOKINGS = 10_000;

export async function getRetrospectiveCategoryReview(req: Request, res: Response) {
  const actor = await requireAdmin(req, res);
  if (!actor) return;
  res.set('Cache-Control', 'no-store');
  const workspaceId = actor.workspaceId;
  if (!workspaceId) return res.status(503).json({ error: 'Werkruimte niet geconfigureerd.' });
  try {
    const rows = await prisma.transactionBooking.findMany({
      where: { workspaceId, project: { workspaceId }, transactionType: { workspaceId }, category: { workspaceId } },
      orderBy: { id: 'asc' },
      take: MAX_BOOKINGS + 1,
      select: {
        id: true, transactionId: true, evidenceHash: true,
        projectId: true, transactionTypeId: true, categoryId: true,
        transaction: { select: {
          id: true, date: true, accountId: true, counterparty: true, direction: true,
          amountMinor: true, description: true, reference: true, rawRow: true,
          ledger: { select: { lockedAt: true, periodCloses: {
            where: { workspaceId, status: 'CLOSED' }, select: { id: true }, take: 1,
          } } },
          reviewDecisions: {
            where: { workspaceId },
            orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }],
            take: 1,
            select: { id: true, action: true, actorId: true, evidenceHash: true, afterBookingId: true,
              beforeProjectId: true, beforeTypeId: true, beforeCategoryId: true,
              afterProjectId: true, afterTypeId: true, afterCategoryId: true },
          },
        } },
      },
    });
    if (rows.length > MAX_BOOKINGS) {
      return res.status(422).json({ error: 'Te veel boekingen voor deze controle. Er is niets gewijzigd.' });
    }
    const currentBookings = rows.map((row) => {
      const t = row.transaction;
      const f = toHistorySuggestionFacts(t);
      return {
        workspaceId, transactionId: row.transactionId, bookingId: row.id, bookingEvidenceHash: row.evidenceHash,
        dimensions: { projectId: row.projectId, typeId: row.transactionTypeId, categoryId: row.categoryId },
        accountId: f.accountId, counterpartyIban: f.counterpartyIban, direction: f.direction,
        amountMinor: f.amountMinor, description: f.description, paymentPurpose: f.paymentPurpose,
        date: f.date.toISOString().slice(0, 10), locked: !t.ledger || Boolean(t.ledger.lockedAt || t.ledger.periodCloses.length),
      };
    });
    const confirmedCorrections: ConfirmedCorrection[] = rows.flatMap((row) => {
      const d = row.transaction.reviewDecisions[0];
      if (!d || d.action !== 'CHANGE_BOOKING' || d.afterBookingId !== row.id ||
        !d.beforeProjectId || !d.beforeTypeId || !d.beforeCategoryId ||
        !d.afterProjectId || !d.afterTypeId || !d.afterCategoryId) return [];
      return [{
        workspaceId, sourceTransactionId: row.transactionId, currentBookingId: row.id,
        decisionId: d.id, evidenceHash: d.evidenceHash, action: 'CHANGE_BOOKING', confirmedBy: d.actorId,
        before: { projectId: d.beforeProjectId, typeId: d.beforeTypeId, categoryId: d.beforeCategoryId },
        after: { projectId: d.afterProjectId, typeId: d.afterTypeId, categoryId: d.afterCategoryId },
      }];
    });
    return res.json(planRetrospectiveCategoryReview({ workspaceId, currentBookings, confirmedCorrections }));
  } catch {
    return res.status(500).json({ error: 'De historische controle kon niet worden voltooid.' });
  }
}
