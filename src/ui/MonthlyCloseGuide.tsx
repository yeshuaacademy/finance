'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { isFinanceSessionReady } from '@/helpers/client-auth-readiness';
import { getMonthlyCloseStep, readReconciliationStatus, type MonthlyCloseStep, type ReconciliationStatus } from '@/helpers/monthly-close-guide';
import { AUTH_ENABLED } from '@/utils/auth';
import { useUser } from '@/utils/clerkClient';

const reconciliationLabels: Record<ReconciliationStatus, string> = {
  loading: 'Status wordt opgehaald',
  unavailable: 'Status niet beschikbaar',
  missing: 'Geen afschriftcontrole gevonden',
  blocked: 'Controlepunten staan open',
  ready: 'Gereed om af te sluiten',
  closed: 'Afschriften afgesloten',
};

export function MonthlyCloseGuide({ monthKey, transactionCount, reviewCount, reportHref }: {
  monthKey: string;
  transactionCount: number;
  reviewCount: number;
  reportHref: string;
}) {
  const { isLoaded, isSignedIn } = useUser();
  const sessionReady = isFinanceSessionReady({ authEnabled: AUTH_ENABLED, isLoaded, isSignedIn });
  const [snapshot, setSnapshot] = useState<{ monthKey: string; status: ReconciliationStatus } | null>(null);
  const reconciliation = sessionReady && snapshot?.monthKey === monthKey ? snapshot.status : 'loading';

  useEffect(() => {
    if (!sessionReady) return;
    const abort = new AbortController();
    const [year, month] = monthKey.split('-');
    const query = new URLSearchParams({ year, month: String(Number(month)) });
    fetch(`/api/reconciliation/statement-periods/close-preview?${query}`, {
      credentials: 'include',
      cache: 'no-store',
      signal: abort.signal,
    })
      .then(async (response) => {
        if (response.ok) return readReconciliationStatus(await response.json(), monthKey);
        if (response.status === 404) {
          const data = await response.json() as { error?: string } | null;
          if (data?.error === 'Grootboek niet gevonden.' || data?.error === 'Geen bankafschriften voor deze maand.') return 'missing' as const;
        }
        return 'unavailable' as const;
      })
      .then((status) => {
        if (!abort.signal.aborted) setSnapshot({ monthKey, status });
      })
      .catch(() => {
        if (!abort.signal.aborted) setSnapshot({ monthKey, status: 'unavailable' });
      });
    return () => abort.abort();
  }, [monthKey, sessionReady]);

  const currentStep = getMonthlyCloseStep({ transactionCount, reviewCount, reconciliation });
  const steps: { key: MonthlyCloseStep; title: string; status: string; action: string; href: string }[] = [
    {
      key: 'import',
      title: 'ING-export importeren',
      status: transactionCount === 1 ? '1 transactie zichtbaar' : `${transactionCount} transacties zichtbaar`,
      action: 'Open import',
      href: `/ledger?period=${monthKey}#importeren`,
    },
    {
      key: 'review',
      title: 'Categorieën controleren',
      status: transactionCount === 0 ? 'Nog geen transacties zichtbaar' : reviewCount === 0 ? 'Geen open beoordelingen zichtbaar' : `${reviewCount} te beoordelen in deze maand`,
      action: 'Open alle open beoordelingen',
      href: '/review',
    },
    {
      key: 'reconcile',
      title: 'Afschriften afstemmen',
      status: reconciliationLabels[reconciliation],
      action: 'Open afschriftcontrole',
      href: `${reportHref}#maandafsluiting`,
    },
    {
      key: 'report',
      title: 'Maandrapport controleren',
      status: 'Verzending vraagt bevestiging',
      action: 'Open maandrapport',
      href: reportHref,
    },
  ];

  return (
    <section aria-labelledby="monthly-close-title" className="mb-6 rounded-[2rem] border border-[#ded5c8] bg-[#fbf8f2] p-5 shadow-[0_24px_70px_rgba(87,67,45,0.08)] md:p-6">
      <h3 id="monthly-close-title" className="text-xl font-semibold tracking-[-0.03em] text-[#251f1a]">Maandafsluiting</h3>
      <p className="mt-1 text-sm text-[#6f6253]">Van ING-export tot gecontroleerd maandrapport.</p>
      <ol className="mt-4 grid list-none gap-3 md:grid-cols-2 xl:grid-cols-4">
        {steps.map((step, index) => {
          const active = step.key === currentStep;
          return (
            <li key={step.key} aria-current={active ? 'step' : undefined} className={`flex min-w-0 flex-col rounded-2xl border p-4 ${active ? 'border-[#1f5f4a] bg-[#edf5ec]' : 'border-[#ded5c8] bg-[#f5f1ea]'}`}>
              <p className="text-xs font-semibold text-[#574b3f]">Stap {index + 1}{active ? ' · Volgende stap' : ''}</p>
              <h4 className="mt-2 text-sm font-semibold text-[#251f1a]">{step.title}</h4>
              <p className="mt-1 grow text-sm text-[#574b3f]">{step.status}</p>
              <Link href={step.href} className={`mt-4 self-start rounded-xl text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1f5f4a] ${active ? 'bg-[#1f5f4a] px-3 py-2 text-white' : 'py-1 text-[#1f5f4a] underline underline-offset-2'}`}>
                {step.action}
              </Link>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
