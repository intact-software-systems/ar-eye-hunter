import { useEffect, useState } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';

import { NightDiagnostics, useNightDiagnostics } from '../diagnostics/night.ts';
import { isCupGame } from '../tournament/cup.ts';
import { TournamentNight } from '../tournament/tournament-night.tsx';
import { toGameNightReference, useTableAlert } from './alerts/table-alerts-opened.tsx';
import { TableAlerts } from './alerts/table-alerts.tsx';
import { Court } from './court.tsx';
import type { GameNightEntry, GameNightVisit } from './event.ts';
import { gameNightNavigation } from './game-night-navigation.ts';
import { HostingOffer, OrganizerControls } from './organizer-controls.tsx';
import type { NightGame } from './round.ts';
import {
    Seating,
    type EventActions
} from './seating.tsx';
import { Scoreboard, TvView } from './standings/scoreboard.tsx';
import { tableRollout } from './table-rollout.ts';
import { toParticipantCode } from './to-participant-code.ts';
import { SendPlace } from './transfer/send-place.tsx';
import { UnavailableLobby } from './unavailable-lobby.tsx';
import type { RoundSelection } from './use-round.ts';

interface PendingAction {
    readonly description: string;
    readonly action: RallarRoomEvent.Action['action'] | 'claim';
}

function changesHosting(action: PendingAction['action']) {
    return action === 'accept-handover' || action === 'claim-organizer' ||
        action === 'offer-handover' || action === 'cancel-handover';
}

function useLobbyReturn(event: RallarRoomEvent) {
    const [state, setState] = useState(event.getState());
    const [failure, report] = useState('');
    useEffect(() => event.onChange(setState), [event]);
    const { view, busy, retryPending } = state;
    const offer = view?.offer;
    const open = view && !view.closed;
    const room = rallar.session()?.guestRoom;
    const returning = open && room && room.groupId !== view.lobby.groupId &&
        !(offer?.deadline === null && offer.groupId === room.groupId);
    useEffect(() => {
        if (!returning || busy || retryPending || failure) {
            return;
        }
        void event.returnToLobby().catch(() => report('Could not return to the lobby. Reload to recover your place.'));
    }, [event, returning, busy, retryPending, failure]);
    return { state, failure, report, disabled: busy || retryPending || !!returning };
}

function useCourts(event: RallarRoomEvent) {
    const { state, failure, report, disabled } = useLobbyReturn(event);
    const [selection, select] = useState<RoundSelection>();
    const [hostingFailure, reportHosting] = useState('');
    const [pending, setPending] = useState<PendingAction>();
    const night = useNightDiagnostics(event, state.view, rallar.ws);
    const { dismiss } = useTableAlert(event);

    function begin(description: string, action: PendingAction['action']) {
        report('');
        reportHosting('');
        setPending({ description, action });
    }

    async function act(description: string, command: RallarRoomEvent.Action) {
        begin(description, command.action);
        await event.act(command);
        if (command.action === 'decline-offer' || command.action === 'propose') {
            void dismiss();
        }
        if (changesHosting(command.action) && event.getState().error) {
            reportHosting('Could not confirm the hosting change. Check who is hosting before trying again.');
            await event.refresh();
        }
    }
    const actions: EventActions = { disabled, act };

    async function takeSeat() {
        const offer = state.view?.offer;
        if (!offer) {
            return;
        }
        begin('taking your seat', 'claim');
        try {
            await event.enterCourt();
            night?.record('Claim confirmed');
            void dismiss();
            select({ groupId: offer.groupId, occurrence: offer.occurrence, watch: false });
        }
        catch {
            night?.record('Claim unconfirmed');
            await event.refresh();
            report('Could not take that seat. Check your current offer and try again.');
        }
    }

    return { state, actions, pending, failure: failure || hostingFailure, selection, select, takeSeat, begin, night };
}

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
}

function LobbyCourts({ game, view, event, courts }: LobbyCourtsProps) {
    const selection = visibleRound(view, courts.selection);
    const courtProps = { game, view, event, ...courts.actions };
    return (
        <>
            <Seating {...courtProps} playing={selection?.watch === false} takeSeat={courts.takeSeat} />
            {courtOrder(view, selection).map(({ court, index }) => (
                <Court
                    key={court.groupId + ':' + court.occurrence}
                    {...courtProps}
                    index={index}
                    selection={selection}
                    select={courts.select}
                />
            ))}
        </>
    );
}

export function ActiveLobby({ event, visit, game, turnSeconds }: Extract<GameNightEntry, { kind: 'active'; }>) {
    const courts = useCourts(event);
    const [tv, setTv] = useState(false);
    const [scores, setScores] = useState(false);
    const [tournament, setTournament] = useState(false);
    const { state, actions } = courts;
    const { view } = state;
    if (!view || view.closed) {
        return <UnavailableLobby visit={visit} closed={!!view?.closed} />;
    }
    const canWatch = !view.queue && !view.offer;
    const canEnterTournament = canWatch && isCupGame(game);
    if (tournament && canEnterTournament) {
        return (
            <TournamentNight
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
            <h1>Game Night lobby</h1>
            {turnSeconds && <p>{turnSeconds} seconds per turn. The clock runs even if you disconnect.</p>}
            <p>
                Welcome, <bdi>{visit.displayName}</bdi> <bdi>{toParticipantCode(view.principalId)}</bdi>.{' '}
                {view.isOrganizer ? 'You are hosting.' : 'You joined as a guest.'}
            </p>
            {!view.isOrganizer && <HostingOffer view={view} {...actions} />}
            {canEnterTournament && <button onClick={() => setTournament(true)}>Tournament Night</button>}
            <LobbyCourts game={game} view={view} event={event} courts={courts} />
            <p>{toGameNightReference(view.lobby.groupId)}</p>
            {tableRollout.showStandings && (
                <div className="night-actions">
                    {canWatch && <button disabled={actions.disabled} onClick={() => setTv(true)}>TV view</button>}
                    <button aria-expanded={scores} onClick={() => setScores(!scores)}>Evening standings</button>
                </div>
            )}
            {scores && <Scoreboard view={view} />}
            <LobbyActions view={view} event={event} courts={courts} visit={visit} />
        </NightDiagnostics>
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
            {view.isOrganizer && <OrganizerControls event={event} visit={visit} {...actions} view={view} />}
            <p>Your place stays reserved while you’re away. Return from the library or reopen your invitation.</p>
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
