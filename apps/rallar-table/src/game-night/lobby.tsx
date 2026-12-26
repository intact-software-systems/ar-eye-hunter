import { useEffect, useState } from 'react';

import { toError } from '@shared/resilience/to-error.ts';

import { NextGameNight } from '../tournament/reuse-roster.tsx';
import { ActiveLobby } from './active-lobby.tsx';
import {
    hostGameNight,
    openGameNight,
    stopGameNight,
    type GameNightEntry
} from './event.ts';
import { gameNightFailure } from './game-night-failure.ts';
import { gameNightNavigation } from './game-night-navigation.ts';
import { nightGames, turnSeconds } from './round.ts';
import { tableLayouts } from './table-layout.ts';
import { ReceiveTransfer } from './transfer/receive-transfer.tsx';
import { Welcome } from './welcome.tsx';
import './lobby.css';

export function Lobby({ link }: { readonly link: string; }) {
    const [names, setNames] = useState<readonly string[]>([]);
    const [night, selectNight] = useState(0);
    const [reviewing, review] = useState(false);
    function host() {
        selectNight(night + 1);
        review(true);
    }
    function keep(names: readonly string[]) {
        setNames(names);
        review(false);
    }
    function remove(index: number) {
        setNames((current) => current.filter((_, position) => position !== index));
    }
    return (
        <NextGameNight.Provider value={{ names, keep, remove, reviewing, host }}>
            <GameNight key={night} link={night === 0 ? link : ''} />
        </NextGameNight.Provider>
    );
}

function GameNight({ link }: { readonly link: string; }) {
    const [entry, setEntry] = useState<GameNightEntry>();
    const [lifetime] = useState(() => new AbortController());
    const { signal } = lifetime;
    useEffect(() => {
        async function open() {
            const next = await openGameNight(link, signal).catch((error): GameNightEntry => {
                const failure = gameNightFailure(toError(error));
                return gameNightNavigation.active ? failure : { kind: 'unavailable', message: failure.message };
            });
            if (!signal.aborted) {
                setEntry(next);
            }
        }
        void open();
        function dispose() {
            lifetime.abort();
            stopGameNight();
        }
        window.addEventListener('pagehide', (event) => {
            if (!event.persisted) {
                dispose();
            }
        }, { signal });
        return dispose;
    }, [link, lifetime, signal]);

    return (
        <main className="page lobby night">
            {entry?.kind !== 'active' && (
                <button
                    className="back"
                    onClick={() => gameNightNavigation.returnToLibrary(entry?.kind !== 'unavailable')}
                >
                    Back to library
                </button>
            )}
            <LobbyContent entry={entry} signal={signal} entered={setEntry} />
        </main>
    );
}

interface LobbyContentProps {
    readonly entry: GameNightEntry | undefined;
    readonly signal: AbortSignal;
    entered(value: GameNightEntry): void;
}

function LobbyContent({ entry, signal, entered }: LobbyContentProps) {
    const [transferring, setTransferring] = useState(false);
    switch (entry?.kind) {
        case 'transfer':
            return (
                <ReceiveTransfer
                    entry={entry}
                    signal={signal}
                    entered={entered}
                    busy={transferring}
                    setBusy={setTransferring}
                />
            );
        case undefined:
            return <p role="status">Opening Game Night…</p>;
        case 'active':
            return <ActiveLobby {...entry} />;
        case 'unavailable':
            return <p role="alert">{entry.message}</p>;
        case 'reconnect':
            return (
                <>
                    <p role="alert">{entry.message}</p>
                    <button onClick={() => location.reload()}>Retry</button>
                </>
            );
        case 'invalid':
            return <DiscardCreation entry={entry} signal={signal} entered={entered} />;
        case 'pending':
            return <RetryCreation entry={entry} signal={signal} entered={entered} />;
        case 'host':
        case 'join':
            return <Welcome entry={entry} signal={signal} entered={entered} />;
    }
}

export interface WelcomeProps<Kind extends GameNightEntry['kind']> extends LobbyContentProps {
    readonly entry: Extract<GameNightEntry, { kind: Kind; }>;
}

function DiscardCreation({ entry, signal, entered }: WelcomeProps<'invalid'>) {
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState(
        'This browser can’t recover the saved Game Night request. Discard it to start again. You may lose access to the original evening.'
    );
    async function discard() {
        setBusy(true);
        try {
            await entry.discard();
            if (!signal.aborted) {
                entered({ kind: 'host' });
            }
        }
        catch {
            if (!signal.aborted) {
                setBusy(false);
                setMessage('Could not discard the request. Try again.');
            }
        }
    }
    return (
        <>
            <p role="alert">{message}</p>
            <button className="primary" disabled={busy} onClick={discard}>Discard saved request</button>
        </>
    );
}

function RetryCreation({ entry, signal, entered }: WelcomeProps<'pending'>) {
    const [busy, setBusy] = useState(false);
    async function retry() {
        setBusy(true);
        const next = await hostGameNight(entry.choices, signal, entry.requestId).catch((error) =>
            gameNightFailure(toError(error))
        );
        if (!signal.aborted) {
            setBusy(false);
            entered(next);
        }
    }
    return (
        <>
            <h1>Host Game Night</h1>
            <p role="alert">
                A {nightGames[entry.choices.game]} Game Night is pending for <bdi>{entry.choices.displayName}</bdi> with
                {' '}
                {tableLayouts[entry.choices.layout].label}
                {entry.choices.timed && ' and ' + turnSeconds + ' seconds per turn'}. Retry to recover it with these
                settings.
            </p>
            <button className="primary" disabled={busy} onClick={retry}>{busy ? 'Retrying…' : 'Retry'}</button>
        </>
    );
}
