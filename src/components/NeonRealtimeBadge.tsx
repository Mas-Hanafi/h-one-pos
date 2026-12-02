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
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#FDECEB] text-[#C23B2B] text-xs font-bold"
        title={error?.message}
      >
        <AlertCircle className="w-3.5 h-3.5" />
        Neon Realtime: Error
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#E8F5ED] text-[#2F7D4E] border border-[#2F7D4E]/25 text-xs font-bold tabular-nums">
      <Radio className="w-3.5 h-3.5 animate-pulse" />
      <span>Neon Realtime: Live</span>
      <span className="px-1.5 py-0.5 rounded-full bg-[#2F7D4E] text-white text-[10px]">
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
        if (!cancelled) setSealError(err instanceof Error ? err.message : 'Seal failed');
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
        Realtime Offline
      </span>
    );
  }
  if (!sealed) {
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#EDE5D8] text-[#5A4638] text-xs font-bold">
        <Radio className="w-3.5 h-3.5" />
        Menghubungkan Realtime...
      </span>
    );
  }

  return <LiveOrdersSubscription outletId={outletId} sealedQuery={sealed} />;
};
