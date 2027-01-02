import { useSyncExternalStore } from 'react';

import type { CheerFeed } from './cheer-feed.ts';
import { CheerIcon } from './cheer-icon.tsx';

/** A decoration over the page: it takes no room and no taps, and is not read out. */
export function ShownCheers({ feed }: { readonly feed: CheerFeed; }) {
    const shown = useSyncExternalStore(feed.onChange, feed.getShown);
    return (
        <div className="shown-cheers" aria-hidden="true">
            {shown.map(({ number, kind }) => (
                // Neighbours in time land far from each other.
                <span key={number} data-cheer={kind} style={{ left: `${number * 37 % 90}%` }}>
                    <CheerIcon kind={kind} />
                </span>
            ))}
        </div>
    );
}
