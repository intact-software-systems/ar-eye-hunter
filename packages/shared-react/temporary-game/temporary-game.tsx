import { useEffect, useState, type ReactNode } from 'react';
import { renderSVG } from 'uqr';

import { rallar } from '@shared-web/browser/rallar.ts';
import { TemporaryGameFeed, type TemporaryGameObservation } from '@shared-web/game/temporary-game-feed.ts';
import {
    enterTemporaryGame,
    type TemporaryGameEntry,
    type TemporaryGameSeat
} from '@shared-web/game/temporary-game-seat.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupRef, GroupScope } from '@shared/api/group-types.ts';
import { validateRallarRouteId } from '@shared/api/rallar-validation.ts';

import { readTemporaryGameLink, toTemporaryGameLink } from './temporary-game-link.ts';

export interface TemporaryGamePlay<T> {
    readonly roomRef: GroupRef;
    readonly revision: number;
    readonly view: T;
    readonly send: (action: object) => void;
    readonly pending: boolean;
    readonly invitation: string | null;
}

export interface TemporaryGameProps<T> {
    readonly hostLabel: string;
    readonly capacity: number;
    readonly scope: GroupScope;
    readonly decodeView: (value: ApiJsonValue) => T;
    readonly received?: (view: T, action: object) => boolean;
    readonly children: (play: TemporaryGamePlay<T>) => ReactNode;
}

export function TemporaryGame<T>(props: TemporaryGameProps<T>) {
    const [entry, setEntry] = useState<TemporaryGameEntry | undefined>(() => savedRoom(props.scope));
    const [link, setLink] = useState(() => location.hash ? location.href : '');
    const [error, setError] = useState('');
    const invitation = readTemporaryGameLink(link, location.href, props.scope);
    useEffect(() => {
        if (location.hash) {
            history.replaceState(null, '', location.pathname);
        }
    }, []);
    if (entry) {
        return <GameSession {...props} entry={entry} />;
    }
    return (
        <main className="game-entry">
            <button onClick={() => setEntry({ kind: 'host', capacity: props.capacity })}>{props.hostLabel}</button>
            <label>
                Private invitation
                <input
                    type="url"
                    autoComplete="off"
                    value={link}
                    onChange={(event) => {
                        setLink(event.target.value);
                        setError('');
                    }}
                />
            </label>
            <button
                onClick={() =>
                    invitation ? setEntry(invitation) : setError('Enter a private invitation for this game.')}
            >
                Join game
            </button>
            {error && <p role="alert">{error}</p>}
        </main>
    );
}

function savedRoom(scope: GroupScope): TemporaryGameEntry | undefined {
    const groupId = new URLSearchParams(location.search).get('game');
    return !location.hash && groupId && validateRallarRouteId(groupId).ok
        ? { kind: 'return', roomRef: { ...scope, groupId } }
        : undefined;
}

interface GameSessionProps<T> extends TemporaryGameProps<T> {
    readonly entry: TemporaryGameEntry;
}

function GameSession<T>(props: GameSessionProps<T>) {
    const [seat, setSeat] = useState<TemporaryGameSeat>();
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const { entry, scope } = props;
    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        setFailed(false);
        void enterTemporaryGame(scope, entry, signal).then((result) => {
            if (!signal.aborted) {
                history.replaceState(
                    null,
                    '',
                    location.pathname + '?game=' + encodeURIComponent(result.roomRef.groupId)
                );
                setSeat(result);
            }
        }).catch(() => {
            if (!signal.aborted) {
                setFailed(true);
            }
        });
        return () => {
            controller.abort();
            void rallar.disconnect();
        };
    }, [entry, scope, attempt]);

    return (
        <>
            {seat ? <GameView {...props} seat={seat} /> : failed
                ? (
                    <section role="alert">
                        Could not enter. The room may be full, expired or offline.
                        <button onClick={() => setAttempt(attempt + 1)}>Retry</button>
                    </section>
                )
                : <p role="status">Connecting…</p>}
            <a href={location.pathname}>Exit game</a>
        </>
    );
}

interface GameViewProps<T> extends TemporaryGameProps<T> {
    readonly seat: TemporaryGameSeat;
}

function GameView<T>({ seat, decodeView, children, received }: GameViewProps<T>) {
    const [state, publish] = useState<TemporaryGameObservation<T>>();
    const [feed, setFeed] = useState<TemporaryGameFeed<T>>();
    useEffect(() => {
        const active = new TemporaryGameFeed({ seat, decodeView, publish, received });
        setFeed(active);
        active.start();
        return () => active.stop();
    }, [seat, decodeView, received]);
    if (!feed || !state?.snapshot) {
        return (
            <p role="status">
                Checking your seat… <button onClick={() => location.reload()}>Reconnect</button>
            </p>
        );
    }
    const invitation = seat.invitationSecret
        ? toTemporaryGameLink(location.href, seat.roomRef, { kind: 'join', secret: seat.invitationSecret })
        : null;
    return (
        <>
            {state.error && <p role="alert">{state.error}</p>}
            {state.retry && <button onClick={() => feed.retry()}>Retry action</button>}
            {children({
                ...state.snapshot,
                roomRef: seat.roomRef,
                invitation,
                pending: state.pending || state.retry,
                send: (action) => feed.send(action)
            })}
            {invitation && <GameInvitation invitation={invitation} />}
        </>
    );
}

function GameInvitation({ invitation }: { readonly invitation: string; }) {
    return (
        <details>
            <summary>Invite players</summary>
            <img
                alt="Scan to join the private game"
                width="220"
                height="220"
                src={'data:image/svg+xml,' + encodeURIComponent(renderSVG(invitation))}
            />
            <label>
                Private link <input readOnly value={invitation} onFocus={(event) => event.target.select()} />
            </label>
        </details>
    );
}
