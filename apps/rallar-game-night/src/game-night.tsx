import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { StillTryingStatus } from '@shared-react/disconnection/still-trying-status.tsx';
import { CatalogueBrand } from '@shared-react/game-catalogue/game-catalogue.tsx';
import { DestinationCourt } from '@shared-react/room-event/destination-court.tsx';
import { LobbyConnectionStatus } from '@shared-react/room-event/lobby-connection-status.tsx';
import { HostingOffer, OrganizerControls } from '@shared-react/room-event/organizer-controls.tsx';
import { PendingActionStatus } from '@shared-react/room-event/pending-action-status.tsx';
import { SeatControls } from '@shared-react/room-event/seat-controls.tsx';
import { useEventActions } from '@shared-react/room-event/use-event-actions.ts';
import {
    GameInvitation
} from '@shared-react/temporary-game/game-invitations.tsx';
import { isAccessEnded, isApiUnreachable } from '@shared-web/browser/api/read-api-view.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { GuestLobbyConnection } from '@shared-web/browser/rooms/connection/guest-lobby-connection.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import { toParticipantCode } from '@shared/api/room-events/to-participant-code.ts';

import { activityNames, isNightCourt } from '../night-activities.ts';
import { readEntry, startEvening, type Entry, type Evening } from './evening.ts';
import { PairTelevision } from './pair-television.tsx';
import { Players } from './players.tsx';
import { Reactions } from './reactions.tsx';
import { Television } from './television.tsx';
import { typingDestination } from './typing-court.tsx';
import { useEvening, WelcomeForm, type WelcomeProps } from './welcome.tsx';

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

function Welcome(props: WelcomeProps) {
    const { evening, enter, busy, failed } = useEvening(props);
    if (evening) {
        return <Lobby {...evening} />;
    }
    return (
        <>
            {failed && <p role="alert">Could not open the evening. Check your invitation and connection.</p>}
            {failed && <Home />}
            {props.entry.kind === 'return'
                ? <button disabled={busy} onClick={() => enter('')}>Reconnect</button>
                : <WelcomeForm entry={props.entry} busy={busy} enter={enter} />}
        </>
    );
}

function Home() {
    return <a href="/" onClick={() => history.replaceState(null, '', location.pathname)}>Home</a>;
}

function Lobby(visit: Evening) {
    const { event, connection } = visit;
    const { actions, takeSeat, ...lobby } = useEventActions(event, connection);
    const { link, state: { view, retryPending, busy } } = lobby;
    if (!view || view.closed) {
        return (
            <>
                {view?.closed ? <p role="status">Game Night is closed.</p> : <MissingLobby {...visit} link={link} />}
                <Home />
            </>
        );
    }
    return (
        <>
            <LobbyConnectionStatus connection={connection} link={link} />
            <LobbyHeader visit={visit} view={view} />
            {!view.isOrganizer && <HostingOffer view={view} {...actions} />}
            <EveningProgress view={view} />
            <PendingActionStatus {...lobby} view={view} busy={busy} retryPending={retryPending} />
            <SeatControls
                {...actions}
                view={{
                    ...view,
                    courts: view.courts.filter(({ activity, capacity }) => isNightCourt(activity, capacity))
                }}
                event={event}
                takeSeat={takeSeat}
                activityNames={activityNames}
                fallback="Game"
                playing
            />
            {view.courts.map(({ groupId, occurrence, activity, capacity }, index) => (
                <div key={groupId + ':' + occurrence} className="illustrated" data-game={activity}>
                    <DestinationCourt
                        {...actions}
                        view={view}
                        event={event}
                        index={index}
                        destination={typingDestination(activity, capacity)}
                    />
                </div>
            ))}
            {!view.isOrganizer && <p>Your player code · {toParticipantCode(view.principalId)}</p>}
            {view.isOrganizer && (
                <OrganizerControls {...actions} visit={visit} event={event} view={view}>
                    <p>Your player code · {toParticipantCode(view.principalId)}</p>
                </OrganizerControls>
            )}
        </>
    );
}

interface MissingLobbyProps extends Pick<Evening, 'event' | 'connection'> {
    readonly link: GuestLobbyConnection.State;
}

function MissingLobby({ event, connection, link }: MissingLobbyProps) {
    const failure = event.getReadFailure();
    if (!rallar.session() || failure && isAccessEnded(failure)) {
        return <p role="alert">Game Night is closed or your access has ended.</p>;
    }
    if (link.connection.kind !== 'steady') {
        return <LobbyConnectionStatus connection={connection} link={link} />;
    }
    if (link.isReturning || failure && isApiUnreachable(failure)) {
        return <StillTryingStatus />;
    }
    return (
        <>
            {failure
                ? <p role="alert">Could not load Game Night. This page asks again by itself.</p>
                : <p role="status">Waiting for the lobby…</p>}
            <button onClick={() => event.refresh()}>Reconnect</button>
        </>
    );
}

function LobbyHeader({ visit, view }: { readonly visit: Evening; readonly view: RoomEvent.View; }) {
    const { displayName, lobby, invitationSecret } = visit;
    return (
        <>
            <header className="lobby">
                <h1>
                    {view.isOrganizer && <bdi>{displayName}’s</bdi>} Game Night
                </h1>
                <p>{view.isOrganizer ? 'You are hosting.' : 'You joined as a guest.'}</p>
                <Players view={view} name={displayName} />
            </header>
            <Reactions view={view} />
            {view.isOrganizer && (
                <div className="tools">
                    <GameInvitation kind="join" roomRef={lobby} secret={invitationSecret} />
                    <PairTelevision lobbyId={lobby.groupId} />
                </div>
            )}
        </>
    );
}

function EveningProgress({ view }: { readonly view: RoomEvent.View; }) {
    return (
        <>
            {view.queuePosition && <p>Queue position · {view.queuePosition}</p>}
            {view.eveningStanding && (
                <p>
                    Your rank · {view.eveningStanding.rank} of {view.eveningStanding.participants}
                    {view.eveningStanding.tied && ' (tied)'}
                </p>
            )}
            {view.eveningPoints !== undefined && <p>Evening points · {view.eveningPoints}</p>}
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
        }
        visit += 1;
        app.render(
            <>
                <CatalogueBrand name="Rallar Game Night" />
                <main className="catalogue-page">
                    {location.pathname === '/tv' ? <Television /> : <GameNight key={visit} entry={readEntry()} />}
                </main>
            </>
        );
    }
    window.addEventListener('hashchange', openEntry);
    openEntry();
    import.meta.hot?.dispose(() => {
        window.removeEventListener('hashchange', openEntry);
        app.unmount();
    });
}
