import { useEffect, useState } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';

import { NightDiagnostics, useNightDiagnostics } from '../diagnostics/night.ts';
import { toGameNightReference, useTableAlert } from './alerts/table-alerts-opened.tsx';
import { TableAlerts } from './alerts/table-alerts.tsx';
import type { GameNightEntry } from './event.ts';
import { gameNightNavigation } from './game-night-navigation.ts';
import {
    HostingOffer,
    OrganizerControls,
    toParticipantCode
} from './organizer-controls.tsx';
import { OtherTableStatus, RoundTable } from './round-table.tsx';
import { nightGames, type NightGame } from './round.ts';
import {
    ReleaseTable,
    Seating,
    type EventActions
} from './seating.tsx';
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

export function ActiveLobby({ event, visit, game }: Extract<GameNightEntry, { kind: 'active'; }>) {
    const courts = useCourts(event);
    const { state, actions, pending, failure, select, takeSeat } = courts;
    const { view, busy, error, retryPending } = state;
    if (!view || view.closed) {
        return <UnavailableLobby visit={visit} closed={!!view?.closed} />;
    }
    const selection = visibleRound(view, courts.selection);
    const waitingParty = view.queue?.id ?? (view.offer?.deadline === null ? undefined : view.offer?.partyId);
    return (
        <NightDiagnostics value={courts.night}>
            <h1>Game Night lobby</h1>
            <p>
                Welcome, <bdi>{visit.displayName}</bdi> <bdi>{toParticipantCode(view.principalId)}</bdi>.{' '}
                {view.isOrganizer ? 'You are hosting.' : 'You joined as a guest.'}
            </p>
            {!view.isOrganizer && <HostingOffer view={view} {...actions} />}
            <Seating
                game={game}
                view={view}
                event={event}
                {...actions}
                playing={selection?.watch === false}
                takeSeat={takeSeat}
            />
            {courtOrder(view, selection).map(({ court, index }) => (
                <Court
                    game={game}
                    key={court.groupId + ':' + court.occurrence}
                    view={view}
                    event={event}
                    index={index}
                    selection={selection}
                    select={select}
                    {...actions}
                />
            ))}
            <p>{toGameNightReference(view.lobby.groupId)}</p>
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
        </NightDiagnostics>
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

interface CourtProps extends EventActions {
    readonly game: NightGame;
    readonly view: RoomEvent.View;
    readonly event: RallarRoomEvent;
    readonly index: number;
    readonly selection?: RoundSelection;
    select(round?: RoundSelection): void;
}

function Court({ view, game, event, index, selection, select, ...actions }: CourtProps) {
    const [interrupted, setInterrupted] = useState(false);
    const court = view.courts[index];
    const { groupId, occurrence, capacity, availableSeats } = court;
    const occupied = capacity - availableSeats;
    const visible = selection?.groupId === groupId && selection.occurrence === occurrence;
    const seated = view.offer?.deadline === null;
    const connection = { game, event, lobbyId: view.lobby.groupId, groupId, occurrence, setInterrupted };
    return (
        <section className="night-court" aria-label={'Table ' + (index + 1)}>
            <div className="night-table">
                <span>Table {index + 1} · {nightGames[game]}{capacity === 1 && ' · Computer'}</span>
                <span>{occupied} of {capacity} seats taken</span>
            </div>
            {visible && (
                <RoundTable
                    key={selection.watch ? 'watch' : 'play'}
                    {...connection}
                    watch={selection.watch}
                    onBack={() => select()}
                />
            )}
            {occupied > 0 && view.isOrganizer && seated && view.offer.groupId !== groupId && (
                <OtherTableStatus {...connection} />
            )}
            {occupied > 0 && (
                <div className="night-actions">
                    {!seated && !visible && (
                        <button onClick={() => select({ groupId, occurrence, watch: true })}>Watch</button>
                    )}
                    {view.isOrganizer && <ReleaseTable court={court} interrupted={interrupted} {...actions} />}
                </div>
            )}
        </section>
    );
}
