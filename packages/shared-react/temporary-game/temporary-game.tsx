import {
    useContext,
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
import { GameMessagesContext } from './game-messages.ts';
import { PublicGameViewer } from './public-game-viewer.tsx';
import {
    hasPublicGameLink,
    readTemporaryGameLink,
    readTemporaryGameReturn
} from './temporary-game-link.ts';
import { useInvitationProblem } from './use-invitation-problem.ts';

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

interface GuestEntryOptions {
    readonly catalogue?: GuestCatalogue;
    readonly court?: Extract<TemporaryGameEntry, { kind: 'court'; }>;
    readonly hostLabel: string;
    readonly capacity: number;
    readonly scope: GroupScope;
}

export interface GuestEntryProps extends GuestEntryOptions {
    /** Whether an invitation mentions that the players can show a match in Arena. */
    readonly publication: boolean;
    readonly children: (entry: TemporaryGameEntry) => ReactNode;
}

export interface TemporaryGameProps<T> extends GuestEntryOptions {
    readonly gameTitle?: string;
    readonly renderPublic?: (view: object) => ReactNode;
    readonly decodeView: (value: ApiJsonValue) => T;
    readonly received?: (view: T, action: object) => boolean;
    readonly children: (play: TemporaryGamePlay<T>) => ReactNode;
}

const brokenInvitation =
    'This invitation is cut off or is for another game. Paste the full link, or ask for a new one.';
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
    return (
        <GuestEntry {...props} publication={!!props.renderPublic}>
            {(entry) => <GameSession {...props} entry={entry} />}
        </GuestEntry>
    );
}

/** Lets a guest host a room, or join or watch one by its link, until the page knows which room it enters. */
export function GuestEntry(
    { catalogue, court, hostLabel, capacity, scope, publication, children }: GuestEntryProps
) {
    const { entry, setEntry, link, setLink } = useTemporaryGameNavigation(() => court ?? readSavedRoom(scope));
    const [problem, setProblem] = useInvitationProblem(entry, scope, setLink);
    const field = useRef<HTMLInputElement>(null);
    const invitation = readTemporaryGameLink(link, location.href, scope);
    if (entry) {
        return <>{children(entry)}</>;
    }
    const host = () => setEntry({ kind: 'host', capacity });
    return (
        <main className={catalogue && !invitation ? 'catalogue-page' : 'game-entry'}>
            {problem === 'arrival' && <p role="alert">{brokenInvitation}</p>}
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
                            setProblem(undefined);
                        }}
                    />
                </label>
                {invitation && <InvitationPreview publication={publication} invitation={invitation} key={link} />}
                <button
                    onClick={() => invitation ? setEntry(invitation) : setProblem('join')}
                >
                    {invitation?.kind === 'watch' ? 'Watch' : 'Join game'}
                </button>
                {problem === 'join' && (
                    <p role="alert">{link ? brokenInvitation : 'Enter a private invitation for this game.'}</p>
                )}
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
    return (
        <SeatedGame entry={props.entry} scope={props.scope}>
            {(seat) => <GameView {...props} seat={seat} />}
        </SeatedGame>
    );
}

export interface SeatedGameProps {
    readonly entry: TemporaryGameEntry;
    readonly scope: GroupScope;
    readonly children: (seat: TemporaryGameSeat) => ReactNode;
}

/** Takes this browser's seat in the game's room, shows the game while it has one, and leaves with the page. */
export function SeatedGame({ entry, scope, children }: SeatedGameProps) {
    const text = useContext(GameMessagesContext);
    const [seat, setSeat] = useState<TemporaryGameSeat>();
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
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
            {seat ? children(seat) : failed
                ? (
                    <section role="alert">
                        {text.entryFailed}
                        <button onClick={() => setAttempt(attempt + 1)}>{text.retry}</button>
                    </section>
                )
                : <p role="status">{text.connecting}</p>}
            {seat?.court
                ? <a href={seat.court.returnUrl} referrerPolicy="no-referrer">{text.returnToNight}</a>
                : <a href={location.pathname}>{text.exit}</a>}
        </>
    );
}

interface GameViewProps<T> extends TemporaryGameProps<T> {
    readonly seat: TemporaryGameSeat;
}

function GameView<T>({ seat, decodeView, children, received, renderPublic, gameTitle }: GameViewProps<T>) {
    const text = useContext(GameMessagesContext);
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
                        {state.reconnecting && <p role="status">{text.reconnecting}</p>}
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
                        {text.checkingSeat} <button onClick={() => location.reload()}>Reconnect</button>
                    </p>
                )}
            {renderPublic && !seat.court && (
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
