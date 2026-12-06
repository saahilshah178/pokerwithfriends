import { variantRules } from '@pwf/shared';
import type { HandSummary } from '@pwf/shared';
import clsx from 'clsx';
import { ChevronRight, History, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { PlayingCard } from '../../components/PlayingCard';
import { send } from '../../lib/connection';
import { formatChips, formatSigned } from '../../lib/format';
import { useRoom } from '../../store/room';
import { useUI } from '../../store/ui';
import { EmptyState, sendQuietly, timeOfDay } from '../ui';

const PAGE = 20;

export function HandsTab() {
  const hands = useRoom((s) => s.hands);
  const handsMore = useRoom((s) => s.handsMore);
  const handCount = useRoom((s) => s.view?.handCount ?? 0);
  const status = useRoom((s) => s.status);
  const openReplay = useUI((s) => s.openReplay);
  const [loadingMore, setLoadingMore] = useState(false);

  // Refresh the newest page whenever the tab opens (and after reconnecting).
  useEffect(() => {
    if (status === 'open') sendQuietly({ type: 'getHands', limit: PAGE });
  }, [status]);

  // A newly finished hand: fetch it so the list stays current while open.
  useEffect(() => {
    if (handCount > 0 && status === 'open' && (hands[0]?.n ?? 0) < handCount) {
      sendQuietly({ type: 'getHands', limit: 5 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handCount]);

  useEffect(() => setLoadingMore(false), [hands.length, handsMore]);

  if ((handCount === 0 || !handsMore) && hands.length === 0) {
    return <EmptyState icon={History} title="No hands played yet" body="Finished hands appear here. Tap one to replay it." />;
  }

  if (hands.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted">
        <Loader2 size={16} className="animate-spin" /> Loading hands…
      </div>
    );
  }

  const oldest = hands[hands.length - 1]?.n;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <ul className="divide-y divide-line/60">
        {hands.map((h) => (
          <HandRow key={h.n} hand={h} onOpen={() => openReplay(h.n)} />
        ))}
      </ul>
      {handsMore && oldest !== undefined && oldest > 1 && (
        <div className="p-3">
          <button
            type="button"
            className="btn btn-secondary w-full"
            disabled={loadingMore}
            onClick={() => {
              if (send({ type: 'getHands', before: oldest, limit: PAGE })) setLoadingMore(true);
            }}
          >
            {loadingMore && <Loader2 size={15} className="animate-spin" />}
            Load older hands
          </button>
        </div>
      )}
    </div>
  );
}

function HandRow({ hand: h, onOpen }: { hand: HandSummary; onOpen: () => void }) {
  const winners = h.winners.map((w) => w.name).join(', ');
  // Summaries from before variants existed have none: they were Hold'em.
  const game = variantRules(h.variant);
  return (
    <li>
      <button type="button" onClick={onOpen} className="group flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-surface-2/60">
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-sm font-semibold text-ink">
              #{h.n}
              <span className="ml-2 text-[11px] font-normal text-faint">{timeOfDay(h.endedAt)}</span>
              {game.id !== 'holdem' && <span className="pill ml-2 py-0 text-[10.5px] font-medium">{game.name}</span>}
            </span>
            <span className="chips shrink-0 text-xs text-gold">Pot {formatChips(h.totalPot)}</span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-[3px]">
            {h.board.length === 0 ? (
              <span className="text-[11px] italic text-faint">No flop</span>
            ) : (
              h.board.map((c) => <PlayingCard key={c} card={c} size="xs" />)
            )}
            {h.yourCards && (
              <span className="ml-auto flex items-center gap-[3px] pl-2">
                <span className="mr-1 text-[10px] uppercase tracking-wider text-faint">You</span>
                {h.yourCards.map((c) => (
                  <PlayingCard key={c} card={c} size="xs" />
                ))}
              </span>
            )}
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2 text-xs">
            <span className="min-w-0 truncate text-muted" title={winners}>
              {h.winners.length === 0 ? 'No winner' : <>Won by <span className="text-ink">{winners}</span></>}
            </span>
            {h.yourNet !== null && (
              <span
                className={clsx(
                  'chips shrink-0',
                  h.yourNet > 0 ? 'text-accent' : h.yourNet < 0 ? 'text-danger' : 'text-muted',
                )}
              >
                {formatSigned(h.yourNet)}
              </span>
            )}
          </div>
        </div>
        <ChevronRight size={16} className="shrink-0 text-faint transition group-hover:translate-x-0.5 group-hover:text-muted" />
      </button>
    </li>
  );
}
