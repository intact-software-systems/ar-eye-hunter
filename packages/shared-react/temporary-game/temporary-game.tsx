import { useEffect, useState, type ReactNode } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import { TemporaryGameFeed, type TemporaryGameObservation } from '@shared-web/game/temporary-game-feed.ts';
import {
    enterTemporaryGame,
    type TemporaryGameEntry,
    type TemporaryGameSeat
} from '@shared-web/game/temporary-game-seat.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupRef, GroupScope } from '@shared/api/group-types.ts';

import { GameAudience } from './game-audience.tsx';
import { GameInvitations, InvitationPreview, privateHostingNotice } from './game-invitations.tsx';
import { PublicGameViewer } from './public-game-viewer.tsx';
import { hasPublicGameLink, readTemporaryGameLink, readTemporaryGameReturn } from './temporary-game-link.ts';

export interface TemporaryGamePlay<T> {
    readonly roomRef: GroupRef;
    readonly revision: number;
    readonly view: T;
    readonly send: (action: object) => void;
    readonly pending: boolean;
}

export interface TemporaryGameProps<T> {
    readonly court?: Extract<TemporaryGameEntry, { kind: 'court'; }>;
    readonly gameTitle?: string;
    readonly renderPublic?: (view: object) => ReactNode;
    readonly hostLabel: string;
    readonly capacity: number;
    readonly scope: GroupScope;
    readonly decodeView: (value: ApiJsonValue) => T;
    readonly received?: (view: T, action: object) => boolean;
    readonly children: (play: TemporaryGamePlay<T>) => ReactNode;
}

export function useTemporaryGameNavigation(readEntry: () => TemporaryGameEntry | undefined) {
    const [entry, setEntry] = useState(readEntry);
    const [link, setLink] = useState(() => location.hash ? location.href : '');
    useEffect(() => {
        if (location.hash || navigationKind() === 'back_forward') {
            history.replaceState(null, '', location.pathname);
        }
        // A cached history entry keeps its JS heap and never reruns readEntry.
        const leave = (event: PageTransitionEvent) => {
            if (event.persisted) {
                history.replaceState(null, '', location.pathname);
                setEntry(undefined);
                setLink('');
            }
        };
        window.addEventListener('pagehide', leave);
        return () => window.removeEventListener('pagehide', leave);
    }, []);
    return { entry, setEntry, link, setLink };
}

export function TemporaryGame<T>(props: TemporaryGameProps<T>) {
    if (hasPublicGameLink(location.search)) {
        return <PublicGameViewer key={location.search} scope={props.scope} renderPublic={props.renderPublic} />;
    }
    return <GuestGame {...props} />;
}

function GuestGame<T>(props: TemporaryGameProps<T>) {
    const { entry, setEntry, link, setLink } = useTemporaryGameNavigation(() =>
        props.court ?? readSavedRoom(props.scope)
    );
    const [error, setError] = useState('');
    const invitation = readTemporaryGameLink(link, location.href, props.scope);
    if (entry) {
        return <GameSession {...props} entry={entry} />;
    }
    return (
        <main className="game-entry">
            {!invitation && (
                <>
                    <button onClick={() => setEntry({ kind: 'host', capacity: props.capacity })}>
                        {props.hostLabel}
                    </button>
                    <p>{privateHostingNotice} Only people with your invitation can join.</p>
                </>
            )}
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
            {invitation && <InvitationPreview publication={!!props.renderPublic} invitation={invitation} key={link} />}
            <button
                onClick={() =>
                    invitation ? setEntry(invitation) : setError('Enter a private invitation for this game.')}
            >
                {invitation?.kind === 'watch' ? 'Watch' : 'Join game'}
            </button>
            {error && <p role="alert">{error}</p>}
        </main>
    );
}

function navigationKind() {
    const navigation = performance.getEntriesByType('navigation')[0];
    return navigation && 'type' in navigation ? navigation.type : undefined;
}

export function readSavedRoom(scope: GroupScope): TemporaryGameEntry | undefined {
    const roomRef = readTemporaryGameReturn(location, scope, navigationKind() === 'back_forward');
    return roomRef ? { kind: 'return', roomRef } : undefined;
}

export interface GameSessionProps<T> extends TemporaryGameProps<T> {
    readonly entry: TemporaryGameEntry;
}

export function GameSession<T>(props: GameSessionProps<T>) {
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
            {seat?.returnUrl
                ? <a href={seat.returnUrl} referrerPolicy="no-referrer">Return to Game Night</a>
                : <a href={location.pathname}>Exit game</a>}
        </>
    );
}

interface GameViewProps<T> extends TemporaryGameProps<T> {
    readonly seat: TemporaryGameSeat;
}

function GameView<T>({ seat, decodeView, children, received, renderPublic, gameTitle }: GameViewProps<T>) {
    const [state, publish] = useState<TemporaryGameObservation<T>>();
    const [feed, setFeed] = useState<TemporaryGameFeed<T>>();
    useEffect(() => {
        const active = new TemporaryGameFeed({ seat, decodeView, publish, received });
        setFeed(active);
        active.start();
        return () => active.stop();
    }, [seat, decodeView, received]);
    return (
        <>
            {feed && state?.snapshot
                ? (
                    <>
                        {state.error && <p role="alert">{state.error}</p>}
                        {state.retry && <button onClick={() => feed.retry()}>Retry action</button>}
                        {children({
                            ...state.snapshot,
                            roomRef: seat.roomRef,
                            pending: state.pending || state.retry,
                            send: (action) => feed.send(action)
                        })}
                    </>
                )
                : (
                    <p role="status">
                        Checking your seat… <button onClick={() => location.reload()}>Reconnect</button>
                    </p>
                )}
            {renderPublic && !seat.returnUrl && (
                <GameAudience
                    key={seat.sessionId}
                    seat={seat}
                    gameTitle={gameTitle ?? seat.roomRef.applicationId}
                    connected={!!state?.snapshot}
                />
            )}
            {state?.snapshot && seat.invitationSecret && <GameInvitations publication={!!renderPublic} seat={seat} />}
        </>
    );
}
