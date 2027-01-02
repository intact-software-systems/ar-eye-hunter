import { useEffect, useState } from 'react';

import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { COURT_RECEIPT_TRUSTS } from '@shared/api/room-events/court-receipt.ts';
import type { PendingDisplay } from '@shared/api/room-events/pending-display.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';

import { activityNames, isNightCourt } from '../night-activities.ts';
import { isReaction } from '../reactions.ts';
import type { NightDisplay, NightTile } from '../server/night-display.ts';
import { Burst } from './reactions.tsx';
import { requestDisplay } from './request-display.ts';

const confirmedResults = { 'server-validated': 'Result confirmed', 'player-agreed': 'Result agreed' };

type Screen = PendingDisplay | NightDisplay | { readonly status: 'offline' | 'revoked'; };

function useTelevision() {
    const [key, replace] = useState(() => crypto.randomUUID());
    const [screen, update] = useState<Screen>();
    useEffect(() => {
        const lifetime = new AbortController();
        const { signal } = lifetime;
        let generation = 0;
        function clear() {
            generation++;
            update({ status: 'offline' });
        }
        window.addEventListener('offline', clear, { signal });
        window.addEventListener('pagehide', clear, { signal });
        const stop = startRepeating({
            timers: createDefaultTimers(),
            firstRun: 'now',
            intervalMs: 1000,
            async run() {
                const read = generation;
                try {
                    const response = await requestDisplay({ kind: 'display', key }, signal);
                    if (!signal.aborted && read === generation && navigator.onLine) {
                        const next = toScreen(response);
                        update(next);
                        if (next.status === 'revoked') {
                            lifetime.abort();
                        }
                    }
                }
                catch {
                    if (!signal.aborted) {
                        clear();
                    }
                }
            }
        });
        signal.addEventListener('abort', stop, { once: true });
        return () => lifetime.abort();
    }, [key]);

    return { screen, replace };
}

export function Television() {
    const { screen, replace } = useTelevision();
    return (
        <section className="night-tv">
            <h1>Game Night</h1>
            {!screen && <p role="status">Connecting…</p>}
            {screen?.status === 'pending' && (
                <>
                    <p>Ask the host to choose Pair TV and enter this code.</p>
                    <output aria-label="Pairing code">{screen.code}</output>
                </>
            )}
            {screen?.status === 'offline' && <p role="status">TV offline</p>}
            {screen?.status === 'revoked' && (
                <>
                    <p role="status">TV disconnected</p>
                    <button onClick={() => replace(crypto.randomUUID())}>New code</button>
                </>
            )}
            {screen?.status === 'live' && (
                <div className="tiles">
                    {screen.tiles.map((tile, index) => (
                        <article key={index + ':' + tile.round} data-game={tile.activity}>
                            <span className="ribbon">Table {index + 1} · Round {tile.round}</span>
                            <div className="game-art" />
                            <h2>{activityNames[tile.activity]}</h2>
                            <div className="places" aria-hidden="true">
                                {Array.from(
                                    { length: tile.capacity },
                                    (_, seat) => <span key={seat} className={seat < tile.seats ? 'taken' : ''} />
                                )}
                            </div>
                            <p>
                                {tile.result
                                    ? confirmedResults[tile.result]
                                    : tile.seats + ' of ' + tile.capacity + ' seats taken'}
                            </p>
                        </article>
                    ))}
                    {screen.burst && <Burst key={screen.burst.id} reaction={screen.burst.reaction} />}
                </div>
            )}
        </section>
    );
}

function toScreen(response: ApiJsonValue): Screen {
    if (isApiJsonObject(response)) {
        const { status, code, expiresAt, tiles, burst } = response;
        if (status === 'pending' && typeof code === 'string' && /^\d{6}$/.test(code) && typeof expiresAt === 'number') {
            return { status, code, expiresAt };
        }
        if (status === 'live' && Array.isArray(tiles) && tiles.every(isTile)) {
            if (
                isApiJsonObject(burst) && typeof burst.id === 'string' &&
                (burst.reaction === 'arrival' || isReaction(burst.reaction))
            ) {
                return { status, tiles, burst: { id: burst.id, reaction: burst.reaction } };
            }
            return { status, tiles };
        }
    }
    return { status: 'revoked' };
}

function isTile(value: unknown): value is NightTile {
    return isApiJsonObject(value) && typeof value.activity === 'string' && typeof value.capacity === 'number' &&
        isNightCourt(value.activity, value.capacity) &&
        (value.result === null || COURT_RECEIPT_TRUSTS.some((trust) => trust === value.result)) &&
        typeof value.round === 'number' &&
        typeof value.seats === 'number' && Number.isInteger(value.seats) && value.seats >= 0 &&
        value.seats <= value.capacity;
}
