import { useState } from 'react';

import { HostingOffer } from '@shared-react/room-event/organizer-controls.tsx';
import { changesHosting, type PendingAction } from '@shared-react/room-event/use-event-actions.ts';
import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import { toParticipantCode } from '@shared/api/room-events/to-participant-code.ts';

import { NightDiagnostics } from '../diagnostics/night.ts';
import { TournamentNight } from '../tournament/tournament-night.tsx';
import { toGameNightReference } from './alerts/table-alerts-opened.tsx';
import { TableAlerts } from './alerts/table-alerts.tsx';
import { Court } from './court.tsx';
import type { GameNightEntry, GameNightVisit } from './event.ts';
import { gameNightNavigation } from './game-night-navigation.ts';
import { useCourts } from './lobby/use-courts.ts';
import {
    activityNames,
    clockLabel,
    type NightGame
} from './round.ts';
import { Seating } from './seating.tsx';
import { Scoreboard, TvView } from './standings/scoreboard.tsx';
import { isEventGame } from './table-layout.ts';
import { TableOrganizerControls } from './table-organizer-controls.tsx';
import { SendPlace } from './transfer/send-place.tsx';
import { UnavailableLobby } from './unavailable-lobby.tsx';
import type { RoundSelection } from './use-round.ts';

function visibleRound(view: RoomEvent.View | null, selection?: RoundSelection) {
    const current = view?.courts.find((c) => c.groupId === selection?.groupId && c.occurrence === selection.occurrence);
    const offer = view?.offer;
    const seated = offer?.deadline === null;
    const visible = current && (selection?.watch ? !seated : seated && offer.groupId === current.groupId);
    return visible ? selection : undefined;
}

function courtOrder(view: RoomEvent.View, selection?: RoundSelection) {
    const tables = view.courts.map((court, index) => ({ court, index }));
    const active = tables.find(({ court }) => court.groupId === selection?.groupId);
    return active ? [active, ...tables.filter((table) => table !== active)] : tables;
}

interface LobbyProps {
    readonly view: RoomEvent.View;
    readonly event: RallarRoomEvent;
    readonly courts: ReturnType<typeof useCourts>;
}

interface LobbyCourtsProps extends LobbyProps {
    readonly game: NightGame;
    readonly rotation?: readonly NightGame[];
}

function LobbyCourts({ game, rotation, view, event, courts }: LobbyCourtsProps) {
    const selection = visibleRound(view, courts.selection);
    const courtProps = { game, view, event, ...courts.actions };
    return (
        <>
            <Seating
                {...courtProps}
                fallback={activityNames[game]}
                activityNames={activityNames}
                playing={selection?.watch === false}
                takeSeat={courts.takeSeat}
            />
            {courtOrder(view, selection).map(({ court, index }) => (
                <Court
                    key={court.groupId + ':' + court.occurrence}
                    {...courtProps}
                    game={isEventGame(court.activity) ? court.activity : game}
                    rotation={rotation}
                    index={index}
                    selection={selection}
                    select={courts.select}
                />
            ))}
        </>
    );
}

export function ActiveLobby(
    { event, visit, game, rotation, turnSeconds }: Extract<GameNightEntry, { kind: 'active'; }>
) {
    const courts = useCourts(event);
    const [tv, setTv] = useState(false);
    const [scores, setScores] = useState(false);
    const [tournament, setTournament] = useState(false);
    const { state: { view }, actions } = courts;
    if (!view || view.closed) {
        return (
            <UnavailableLobby
                visit={visit}
                closed={!!view?.closed}
                requestedClose={courts.pending?.action === 'close'}
            />
        );
    }
    const canWatch = !view.queue && !view.offer;
    const canEnterTournament = canWatch && !view.courts[0]?.activity;
    if (tournament && canEnterTournament) {
        return (
            <TournamentNight
                game={game}
                key={view.lobby.groupId + ':' + view.principalId + ':' + view.isOrganizer}
                lobbyId={view.lobby.groupId}
                organizer={view.isOrganizer}
                invitationSecret={visit.invitationSecret}
                name={visit.displayName}
                back={() => setTournament(false)}
            />
        );
    }
    if (tv && canWatch) {
        return (
            <NightDiagnostics value={courts.night}>
                <TvView view={view} game={game} event={event} exit={() => setTv(false)} />
            </NightDiagnostics>
        );
    }
    return (
        <NightDiagnostics value={courts.night}>
            <LobbyHeading game={game} view={view} visit={visit} turnSeconds={turnSeconds} />
            {!view.isOrganizer && <HostingOffer view={view} {...actions} />}
            {canEnterTournament && <button onClick={() => setTournament(true)}>Tournament Night</button>}
            {view.eveningPoints !== undefined && <p>Evening points · {view.eveningPoints}</p>}
            <LobbyCourts game={game} rotation={rotation} view={view} event={event} courts={courts} />
            <p>{toGameNightReference(view.lobby.groupId)}</p>
            <div className="night-actions">
                {canWatch && <button disabled={actions.disabled} onClick={() => setTv(true)}>TV view</button>}
                <button aria-expanded={scores} onClick={() => setScores(!scores)}>Evening standings</button>
            </div>
            {scores && <Scoreboard view={view} />}
            <LobbyActions view={view} event={event} courts={courts} visit={visit} />
        </NightDiagnostics>
    );
}

interface LobbyHeadingProps {
    readonly game: NightGame;
    readonly view: RoomEvent.View;
    readonly visit: GameNightVisit;
    readonly turnSeconds?: number;
}

function LobbyHeading({ game, view, visit, turnSeconds }: LobbyHeadingProps) {
    return (
        <>
            <h1>Game Night lobby</h1>
            {turnSeconds && (
                <p>
                    {clockLabel(game, turnSeconds)}.{game === 'battleship' && ' Setup is untimed.'}{' '}
                    The clock runs even if you disconnect.
                </p>
            )}
            <p>
                Welcome, <bdi>{visit.displayName}</bdi> <bdi>{toParticipantCode(view.principalId)}</bdi>.{' '}
                {view.isOrganizer ? 'You are hosting.' : 'You joined as a guest.'}
            </p>
        </>
    );
}

interface LobbyActionsProps extends LobbyProps {
    readonly visit: GameNightVisit;
}

function LobbyActions({ view, event, courts, visit }: LobbyActionsProps) {
    const { state, actions, pending, failure } = courts;
    const { busy, error, retryPending } = state;
    const waitingParty = view.queue?.id ?? (view.offer?.deadline === null ? undefined : view.offer?.partyId);
    return (
        <>
            <TableAlerts
                key={view.principalId}
                event={event}
                disabled={actions.disabled}
                onConsentChange={(action) => courts.begin('alerts', action)}
            />
            {!view.isOrganizer && waitingParty && (
                <SendPlace key={waitingParty} lobby={view.lobby} disabled={actions.disabled} />
            )}
            {error && !failure && <p role="alert">Could not complete the action. Check your connection.</p>}
            {failure && <p role="alert">{failure}</p>}
            {busy && pending && <p role="status">Pending {pending.description}…</p>}
            {retryPending && pending && <RetryAction event={event} pending={pending} busy={busy} view={view} />}
            {view.isOrganizer && <TableOrganizerControls event={event} visit={visit} {...actions} view={view} />}
            <p>
                Your place stays reserved while you’re away. Return from the library
                {visit.invitationSecret !== null && ' or reopen your invitation'}.
            </p>
            <button onClick={() => gameNightNavigation.returnToLibrary(true)}>Back to library</button>
        </>
    );
}

interface RetryActionProps {
    readonly event: RallarRoomEvent;
    readonly pending: PendingAction;
    readonly busy: boolean;
    readonly view: RoomEvent.View;
}

function RetryAction({ event, pending, busy, view }: RetryActionProps) {
    const { action } = pending;
    if (
        action === 'remove' || changesHosting(action) ||
        (!view.isOrganizer && (action === 'close' || action === 'release'))
    ) {
        return <button disabled={busy} onClick={() => location.reload()}>Reopen lobby to check current access</button>;
    }
    return <button disabled={busy} onClick={() => event.retry()}>Retry {pending.description}</button>;
}
