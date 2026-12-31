import {
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    type ReactNode
} from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import { TemporaryGameFeed, type TemporaryGameObservation } from '@shared-web/game/temporary-game-feed.ts';
import {
    enterTemporaryGame,
    type TemporaryGameEntry,
    type TemporaryGameSeat
} from '@shared-web/game/temporary-game-seat.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupRef, GroupScope } from '@shared/api/group-types.ts';

import { CatalogueCard, CatalogueHeading } from '../game-catalogue/game-catalogue.tsx';
import { GameAudience } from './game-audience.tsx';
import {
    GameInvitations,
    InvitationPreview,
    privateHostingNotice
} from './game-invitations.tsx';
import { PublicGameViewer } from './public-game-viewer.tsx';
import {
    hasPublicGameLink,
    readTemporaryGameLink,
    readTemporaryGameReturn
} from './temporary-game-link.ts';

export interface TemporaryGamePlay<T> {
    readonly roomRef: GroupRef;
    readonly revision: number;
    readonly view: T;
    readonly send: (action: object) => void;
    readonly pending: boolean;
}

interface GuestCatalogue {
    readonly title: string;
    readonly host: {
        readonly image: string;
        readonly category: string;
        readonly title: string;
        readonly description: string;
    };
    readonly rules: ReactNode;
    readonly actions?: ReactNode;
    readonly otherGames?: ReactNode;
}

export interface TemporaryGameProps<T> {
    readonly catalogue?: GuestCatalogue;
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

const hostingNotice = privateHostingNotice + ' Only people with your invitation can join.';

export function useTemporaryGameNavigation(readEntry: () => TemporaryGameEntry | undefined) {
    const [entry, setEntry] = useState(readEntry);
    const [link, setLink] = useState(() => location.hash ? location.href : '');
    useLayoutEffect(() => {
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

function useInvitationFragment(
    entry: TemporaryGameEntry | undefined,
    setLink: (link: string) => void,
    setError: (error: string) => void
) {
    useLayoutEffect(() => {
        function openInvitation() {
            if (!location.hash) {
                return;
            }
            const invitation = location.href;
            history.replaceState(null, '', location.pathname + location.search);
            if (!entry) {
                setLink(invitation);
                setError('');
            }
        }
        window.addEventListener('hashchange', openInvitation);
        return () => window.removeEventListener('hashchange', openInvitation);
    }, [entry, setLink, setError]);
}

function GuestGame<T>(props: TemporaryGameProps<T>) {
    const { entry, setEntry, link, setLink } = useTemporaryGameNavigation(() =>
        props.court ?? readSavedRoom(props.scope)
    );
    const [error, setError] = useState('');
    useInvitationFragment(entry, setLink, setError);
    const field = useRef<HTMLInputElement>(null);
    const invitation = readTemporaryGameLink(link, location.href, props.scope);
    if (entry) {
        return <GameSession {...props} entry={entry} />;
    }
    const { catalogue, hostLabel } = props;
    const host = () => setEntry({ kind: 'host', capacity: props.capacity });
    return (
        <main className={catalogue && !invitation ? 'catalogue-page' : 'game-entry'}>
            {!invitation && catalogue && (
                <GuestLibrary
                    catalogue={catalogue}
                    hostLabel={hostLabel}
                    host={host}
                    join={() => field.current?.focus()}
                />
            )}
            <div className="guest-invitation">
                {!invitation && !catalogue && <button onClick={host}>{hostLabel}</button>}
                {!invitation && !catalogue && <p>{hostingNotice}</p>}
                <label>
                    Private invitation
                    <input
                        ref={field}
                        type="url"
                        autoComplete="off"
                        value={link}
                        onChange={(event) => {
                            setLink(event.target.value);
                            setError('');
                        }}
                    />
                </label>
                {invitation && (
                    <InvitationPreview publication={!!props.renderPublic} invitation={invitation} key={link} />
                )}
                <button
                    onClick={() =>
                        invitation ? setEntry(invitation) : setError('Enter a private invitation for this game.')}
                >
                    {invitation?.kind === 'watch' ? 'Watch' : 'Join game'}
                </button>
                {error && <p role="alert">{error}</p>}
            </div>
        </main>
    );
}

interface GuestLibraryProps {
    readonly catalogue: GuestCatalogue;
    readonly hostLabel: string;
    host(): void;
    join(): void;
}

function GuestLibrary({ catalogue, hostLabel, host, join }: GuestLibraryProps) {
    const rules = useRef<HTMLDialogElement>(null);
    return (
        <>
            <CatalogueHeading title={catalogue.title} note={hostingNotice}>
                <button onClick={join}>Join with link</button>
                <button onClick={() => rules.current?.showModal()}>How to play</button>
                {catalogue.actions}
            </CatalogueHeading>
            <dialog ref={rules} className="catalogue-rules" aria-label="How to play">
                {catalogue.rules}
                <form method="dialog">
                    <button>Close</button>
                </form>
            </dialog>
            <div className="catalogue-grid">
                <CatalogueCard {...catalogue.host} action={hostLabel} aria-label={hostLabel} onClick={host} />
                {catalogue.otherGames}
            </div>
        </>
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
