import { useState } from 'react';

import { CHEER_KINDS, type CheerFeed, type CheerKind } from './cheer-feed.ts';
import { CheerIcon } from './cheer-icon.tsx';
import { ShownCheers } from './shown-cheers.tsx';

const LABELS: Readonly<Record<CheerKind, string>> = { clap: 'Clap', heart: 'Send a heart', star: 'Send a star' };

/** The phone's own cheers, and everyone's unless this phone hides them. */
export function CheerControls({ feed }: { readonly feed: CheerFeed; }) {
    const [isHidden, setHidden] = useState(false);
    return (
        <section className="cheers" aria-label="Cheers">
            {!isHidden && <ShownCheers feed={feed} />}
            <div className="cheer-buttons">
                {CHEER_KINDS.map((kind) => (
                    <button
                        key={kind}
                        type="button"
                        aria-label={LABELS[kind]}
                        onClick={() => void feed.send(kind)}
                    >
                        <CheerIcon kind={kind} />
                    </button>
                ))}
            </div>
            <button type="button" className="text-button" onClick={() => setHidden(!isHidden)}>
                {isHidden ? 'Show cheers' : 'Hide cheers'}
            </button>
        </section>
    );
}
