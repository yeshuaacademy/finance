import { parseLedgerPeriod } from '@/helpers/monthly-close-guide';
import FinanceLedgerPage from '@/ui/FinanceLedgerPage';

export default function LedgerPage({ searchParams }: { searchParams?: { period?: string | string[] } }) {
  const initialPeriod = parseLedgerPeriod(searchParams?.period);
  return <FinanceLedgerPage key={initialPeriod} initialPeriod={initialPeriod} />;
}
