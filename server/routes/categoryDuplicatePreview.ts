import type { Request, Response } from 'express';
import { requireAdmin } from '../auth/requestContext';
import { prisma } from '../prismaClient';
import { categoryDuplicateKey, getCategoryDuplicatePreview, type SemanticAliasHint } from '../services/categoryDuplicatePreviewService';

function readHints(raw: unknown): SemanticAliasHint[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > 25) return null;
  const hints: SemanticAliasHint[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const { left, right } = item;
    if (typeof left !== 'string' || typeof right !== 'string' || left.length > 200 || right.length > 200
      || !categoryDuplicateKey(left) || !categoryDuplicateKey(right)) return null;
    hints.push({ left, right });
  }
  return hints;
}

export async function postCategoryDuplicatePreview(req: Request, res: Response) {
  const actor = await requireAdmin(req, res);
  if (!actor) return;
  if (!actor.workspaceId) return res.status(503).json({ error: 'Werkruimte niet geconfigureerd.' });
  const hints = readHints(req.body?.hints);
  if (!hints) {
    return res.status(422).json({ error: 'Geef maximaal 25 paren van twee geldige categorielabels op.' });
  }

  try {
    res.set('Cache-Control', 'no-store');
    return res.json(await getCategoryDuplicatePreview(prisma, actor.workspaceId, hints));
  } catch {
    return res.status(500).json({ error: 'De categoriecontrole kon niet worden voltooid.' });
  }
}
