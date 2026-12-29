import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { DestinationCourt } from '@shared-react/room-event/destination-court.tsx';
import { HostingOffer, OrganizerControls } from '@shared-react/room-event/organizer-controls.tsx';
import { SeatControls } from '@shared-react/room-event/seat-controls.tsx';
import { useEventActions } from '@shared-react/room-event/use-event-actions.ts';
import { GameInvitation, InvitationPreview } from '@shared-react/temporary-game/game-invitations.tsx';
import { rallar } from '@shared-web/browser/rallar.ts';
import { toParticipantCode } from '@shared/api/room-events/to-participant-code.ts';

import { enterEvening, readEntry, startEvening, type Entry, type Evening } from './evening.ts';
import { PairTelevision } from './pair-television.tsx';
import { Television } from './television.tsx';

const activityNames = { checkers: 'Checkers', hearts: 'Hearts' };

function GameNight({ entry }: { readonly entry: Entry; }) {
    const [controller] = useState(() => new AbortController());
    const [ready, setReady] = useState(false);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        const { signal } = controller;
        void startEvening(signal).then(() => setReady(true)).catch(() => {
            if (!signal.aborted) {
                setFailed(true);
            }
        });
        return () => {
            controller.abort();
            void rallar.disconnect();
        };
    }, [controller]);
    if (failed || entry.kind === 'invalid') {
        return <p role="alert">Game Night is unavailable. Check your connection or ask for a new link.</p>;
    }
    return ready ? <Welcome entry={entry} signal={controller.signal} /> : <p role="status">Opening Game Night…</p>;
}

interface WelcomeProps {
    readonly entry: Entry;
    readonly signal: AbortSignal;
}

function useEvening({ entry, signal }: WelcomeProps) {
    const [evening, show] = useState<Evening>();
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    async function enter(name: string) {
        setBusy(true);
        setFailed(false);
        try {
            const result = await enterEvening(entry, name, signal);
            if (!signal.aborted) {
                show(result);
                setFailed(!result);
            }
        }
        catch {
            if (!signal.aborted) {
                setFailed(true);
            }
        }
        finally {
            if (!signal.aborted) {
                setBusy(false);
            }
        }
    }
    useEffect(() => {
        if (entry.kind === 'return') {
            void enter('');
        }
    }, [entry]);
    return { evening, enter, busy, failed };
}

function Welcome(props: WelcomeProps) {
    const { entry } = props;
    const { evening, enter, busy, failed } = useEvening(props);
    if (evening) {
        return <Lobby {...evening} />;
    }
    return (
        <>
            <h1>Game Night</h1>
            {failed && <p role="alert">Could not open the evening. Check your invitation and connection.</p>}
            {failed && <Home />}
            {entry.kind === 'return'
                ? <button disabled={busy} onClick={() => enter('')}>Reconnect</button>
                : (
                    <form
                        onSubmit={(e) => {
                            e.preventDefault();
                            void enter(String(new FormData(e.currentTarget).get('name')).trim());
                        }}
                    >
                        {entry.kind === 'join'
                            ? <InvitationPreview invitation={entry.invitation} />
                            : <p>Invite friends to a private evening of games.</p>}
                        <label>
                            Display name<input name="name" required maxLength={64} autoComplete="nickname" />
                        </label>
                        <button disabled={busy} className="primary">
                            {entry.kind === 'join' ? 'Join Game Night' : 'Host Game Night'}
                        </button>
                    </form>
                )}
            {entry.kind === 'host' && (
                <p>
                    <a href="/tv">Show on TV</a>
                </p>
            )}
        </>
    );
}

function Home() {
    return <a href="/" onClick={() => history.replaceState(null, '', location.pathname)}>Home</a>;
}

function Lobby(visit: Evening) {
    const { event, displayName, lobby, invitationSecret } = visit;
    const { state, actions, failure, takeSeat } = useEventActions(event);
    const { view, error, retryPending, busy } = state;
    if (!view || view.closed) {
        return (
            <>
                {view?.closed
                    ? <p role="status">Game Night is closed.</p>
                    : error
                    ? <p role="alert">Could not load the lobby. Check your connection and reconnect.</p>
                    : <p role="status">Waiting for the lobby…</p>}
                {!view && <button onClick={() => event.refresh()}>Reconnect</button>}
                <Home />
            </>
        );
    }
    return (
        <>
            <h1>Game Night</h1>
            <p>
                <bdi>{displayName}</bdi> {toParticipantCode(view.principalId)}
            </p>
            <p>{view.isOrganizer ? 'You are hosting.' : 'You joined as a guest.'}</p>
            {!view.isOrganizer && <HostingOffer view={view} {...actions} />}
            {view.queuePosition && <p>Queue position · {view.queuePosition}</p>}
            {view.eveningStanding && (
                <p>
                    Your rank · {view.eveningStanding.rank} of {view.eveningStanding.participants}
                    {view.eveningStanding.tied && ' (tied)'}
                </p>
            )}
            {view.eveningPoints !== undefined && <p>Evening points · {view.eveningPoints}</p>}
            {(error || failure) && <p role="alert">{failure || 'Check your connection and refresh the lobby.'}</p>}
            {retryPending && <button disabled={busy} onClick={() => location.reload()}>Reopen lobby</button>}
            <SeatControls
                {...actions}
                view={view}
                event={event}
                activityNames={activityNames}
                fallback="Game"
                playing
                takeSeat={takeSeat}
            />
            {view.courts.map(({ groupId, occurrence }, index) => (
                <DestinationCourt
                    key={groupId + ':' + occurrence}
                    {...actions}
                    view={view}
                    event={event}
                    index={index}
                />
            ))}
            {view.isOrganizer && (
                <OrganizerControls {...actions} visit={visit} event={event} view={view}>
                    <GameInvitation kind="join" roomRef={lobby} secret={invitationSecret} />
                    <PairTelevision lobbyId={lobby.groupId} />
                </OrganizerControls>
            )}
        </>
    );
}

const root = document.getElementById('night');
if (root) {
    const app = createRoot(root);
    let visit = 0;
    function openEntry() {
        if (location.pathname === '/tv') {
            history.replaceState(null, '', location.pathname);
            app.render(<Television />);
            return;
        }
        const entry = readEntry();
        visit += 1;
        app.render(<GameNight key={visit} entry={entry} />);
    }
    window.addEventListener('hashchange', openEntry);
    openEntry();
    import.meta.hot?.dispose(() => {
        window.removeEventListener('hashchange', openEntry);
        app.unmount();
    });
}
