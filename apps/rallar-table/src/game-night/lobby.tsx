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
import type { GameNightChoices } from './pending-creation.ts';
import { activityNames, nightGames, turnSeconds } from './round.ts';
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
    async function open(link: string) {
        setEntry(undefined);
        const next = await openGameNight(link, signal).catch((error): GameNightEntry => {
            const failure = gameNightFailure(toError(error));
            return gameNightNavigation.active ? failure : { kind: 'unavailable', message: failure.message };
        });
        if (!signal.aborted) {
            setEntry(next);
        }
    }
    useEffect(() => {
        void open(link);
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
            <LobbyContent entry={entry} signal={signal} entered={setEntry} reopen={() => open('')} />
        </main>
    );
}

interface LobbyContentProps {
    readonly entry: GameNightEntry | undefined;
    readonly signal: AbortSignal;
    entered(value: GameNightEntry): void;
    /** Opens the Game Night this page remembers, without leaving the page. */
    reopen(): void;
}

function LobbyContent({ entry, signal, entered, reopen }: LobbyContentProps) {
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
                    <button onClick={reopen}>Retry</button>
                </>
            );
        case 'invalid':
        case 'pending':
            return <RecoverCreation entry={entry} signal={signal} entered={entered} />;
        case 'host':
        case 'join':
            return <Welcome entry={entry} signal={signal} entered={entered} />;
    }
}

export interface WelcomeProps<Kind extends GameNightEntry['kind']> extends Omit<LobbyContentProps, 'reopen'> {
    readonly entry: Extract<GameNightEntry, { kind: Kind; }>;
}

function RecoverCreation({ entry, signal, entered }: WelcomeProps<'invalid' | 'pending'>) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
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
                setError('Could not discard the request. Try again.');
            }
        }
    }
    async function retry() {
        if (entry.kind !== 'pending') {
            return;
        }
        setBusy(true);
        const next = await hostGameNight(entry.choices, signal, entry.requestId).catch((error) =>
            gameNightFailure(toError(error))
        );
        if (signal.aborted) {
            return;
        }
        setBusy(false);
        if (next.kind === 'reconnect' && !gameNightNavigation.active) {
            setError(next.message);
            return;
        }
        setError('');
        entered(next);
    }
    return (
        <>
            <h1>Host Game Night</h1>
            <p role="alert">
                {entry.kind === 'pending'
                    ? <PendingSettings choices={entry.choices} />
                    : 'This browser can’t recover the saved Game Night request.'}{' '}
                If you discard this request, you may lose access to the original evening.
                {error && ' ' + error}
            </p>
            {entry.kind === 'pending' && <button className="primary" disabled={busy} onClick={retry}>Retry</button>}
            <button disabled={busy} onClick={discard}>Discard saved request</button>
        </>
    );
}

function PendingSettings({ choices }: { readonly choices: GameNightChoices; }) {
    return (
        <>
            A {nightGames[choices.game]}
            {choices.secondGame && ' + ' + activityNames[choices.secondGame]} Game Night is pending for{' '}
            <bdi>{choices.displayName}</bdi> with {tableLayouts[choices.layout].label}
            {choices.timed && ' and ' + turnSeconds + ' seconds per turn'}. {choices.match
                ? 'Retry can invite the matched party. Discarding won’t cancel an invitation already sent.'
                : 'Retry to recover this private Game Night.'}
        </>
    );
}
