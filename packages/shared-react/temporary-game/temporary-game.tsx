import {
    useContext,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    type ReactNode
} from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import {
    enterTemporaryGame,
    type TemporaryGameEntry,
    type TemporaryGameSeat
} from '@shared-web/game/temporary-game-seat.ts';
import type { GroupScope } from '@shared/api/group-types.ts';

import { CatalogueCard, CatalogueHeading } from '../game-catalogue/game-catalogue.tsx';
import {
    InvitationPreview,
    privateHostingNotice
} from './game-invitations.tsx';
import { GameMessagesContext } from './game-messages.ts';
import {
    readTemporaryGameLink,
    readTemporaryGameReturn
} from './temporary-game-link.ts';
import { useInvitationProblem } from './use-invitation-problem.ts';

export interface GuestCatalogue {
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

export interface GuestEntryProps {
    readonly catalogue?: GuestCatalogue;
    readonly court?: Extract<TemporaryGameEntry, { kind: 'court'; }>;
    readonly hostLabel: string;
    readonly capacity: number;
    readonly scope: GroupScope;
    readonly children: (entry: TemporaryGameEntry) => ReactNode;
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

/** Lets a guest host a room, or join or watch one by its link, until the page knows which room it enters. */
export function GuestEntry(
    { catalogue, court, hostLabel, capacity, scope, children }: GuestEntryProps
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
                {invitation && <InvitationPreview invitation={invitation} key={link} />}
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
