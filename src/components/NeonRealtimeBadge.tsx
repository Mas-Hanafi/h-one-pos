import React, { useCallback, useEffect, useState } from 'react';
import { useLiveQuery } from '@neon/realtime-react';
import type { SealedLiveQuery } from '@neon/realtime/client';
import { Radio, AlertCircle } from 'lucide-react';
import {
  fetchSealedRealtimeOrders,
  isNeonRealtimeConfigured,
  type RealtimeOrderRow,
} from '../lib/neonClient';

interface LiveOrdersInnerProps {
  outletId: string;
  sealedQuery: SealedLiveQuery<RealtimeOrderRow>;
}

const LiveOrdersSubscription: React.FC<LiveOrdersInnerProps> = ({ outletId, sealedQuery }) => {
  const refreshQuery = useCallback(() => fetchSealedRealtimeOrders(outletId), [outletId]);
  const { data, status, error } = useLiveQuery(sealedQuery, { refreshQuery });

  if (status === 'error') {
    return (
      <span
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#FEE2E2] text-[#991B1B] text-xs font-bold"
        title={error?.message}
      >
        <AlertCircle className="w-3.5 h-3.5" />
        Realtime Terputus
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#E0F7F4] text-[#0F4C5C] border border-[#2A9D8F]/40 text-xs font-bold tabular-nums">
      <Radio className="w-3.5 h-3.5 text-[#2A9D8F] animate-pulse" />
      <span>Neon Realtime: Live</span>
      <span className="px-2 py-0.5 rounded-full bg-[#187C81] text-[#F7FFFD] text-[10px]">
        {data ? `${data.length} cloud` : '...'}
      </span>
    </span>
  );
};

export const NeonRealtimeBadge: React.FC<{ outletId: string }> = ({ outletId }) => {
  const [sealed, setSealed] = useState<SealedLiveQuery<RealtimeOrderRow> | null>(null);
  const [sealError, setSealError] = useState<string | null>(null);

  useEffect(() => {
    if (!isNeonRealtimeConfigured || !outletId) return;
    let cancelled = false;
    setSealed(null);
    setSealError(null);
    fetchSealedRealtimeOrders(outletId)
      .then((q) => {
        if (!cancelled) setSealed(q);
      })
      .catch((err) => {
        if (!cancelled) setSealError(err instanceof Error ? err.message : 'Realtime offline');
      });
    return () => {
      cancelled = true;
    };
  }, [outletId]);

  if (!isNeonRealtimeConfigured) return null;
  if (sealError) {
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#FEF3C7] text-[#92400E] text-xs font-bold">
        <AlertCircle className="w-3.5 h-3.5" />
        Mode Lokal (Realtime Siaga)
      </span>
    );
  }
  if (!sealed) {
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#E0F7F4] text-[#3A6B74] text-xs font-bold">
        <Radio className="w-3.5 h-3.5 text-[#187C81]" />
        Menghubungkan Realtime...
      </span>
    );
  }

  return <LiveOrdersSubscription outletId={outletId} sealedQuery={sealed} />;
};
