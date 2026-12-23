import { useEffect, useState } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';

import { CheckersTable } from './checkers-table.tsx';
import type { GameNightEntry } from './event.ts';
import { gameNightNavigation } from './game-night-navigation.ts';
import { OrganizerControls } from './organizer-controls.tsx';
import {
    ReleaseTable,
    Seating,
    type EventActions
} from './seating.tsx';
import type { RoundSelection } from './use-round.ts';

interface PendingAction {
    readonly description: string;
    readonly action: RallarRoomEvent.Action['action'] | 'claim';
}

function useCourts(event: RallarRoomEvent) {
    const [state, setState] = useState(event.getState());
    const [selection, select] = useState<RoundSelection>();
    const [failure, report] = useState('');
    const [pending, setPending] = useState<PendingAction>();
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

    const actions: EventActions = {
        disabled: busy || retryPending || !!returning,
        act(description, command) {
            report('');
            setPending({ description, action: command.action });
            void event.act(command);
        }
    };

    async function takeSeat() {
        if (!offer) {
            return;
        }
        report('');
        setPending({ description: 'taking your seat', action: 'claim' });
        try {
            await event.enterCourt();
            select({ groupId: offer.groupId, occurrence: offer.occurrence, watch: false });
        }
        catch {
            await event.refresh();
            report('Could not take that seat. Check your current offer and try again.');
        }
    }

    const current = view?.courts.find((c) => c.groupId === selection?.groupId && c.occurrence === selection.occurrence);
    const seated = offer?.deadline === null;
    const visible = current && (selection?.watch ? !seated : seated && offer.groupId === current.groupId);
    return { state, actions, pending, failure, selection: visible ? selection : undefined, select, takeSeat };
}

export function ActiveLobby({ event, visit }: Extract<GameNightEntry, { kind: 'active'; }>) {
    const { state, actions, pending, failure, selection, select, takeSeat } = useCourts(event);
    const { view, busy, error, retryPending } = state;
    const open = !!view && !view.closed;
    return (
        <>
            <h1>Game Night lobby</h1>
            {view?.closed && <p role="status">Game Night is closed.</p>}
            {!view && (
                <p role="alert">
                    Game Night is closed or your access has ended. Check your connection and reopen your invitation.
                </p>
            )}
            {open && (
                <>
                    <p>
                        Welcome, <bdi>{visit.displayName}</bdi>.{' '}
                        {view.isOrganizer ? 'You are hosting.' : 'You joined as a guest.'}
                    </p>
                    <Seating
                        view={view}
                        event={event}
                        {...actions}
                        playing={selection?.watch === false}
                        takeSeat={takeSeat}
                    />
                    {view.courts.map((court, index) => (
                        <Court
                            key={court.groupId + ':' + court.occurrence}
                            view={view}
                            event={event}
                            index={index}
                            selection={selection}
                            select={select}
                            {...actions}
                        />
                    ))}
                </>
            )}
            {view && error && <p role="alert">Could not complete the action. Check your connection.</p>}
            {open && failure && <p role="alert">{failure}</p>}
            {busy && pending && <p role="status">Pending {pending.description}…</p>}
            {retryPending && pending && (pending.action === 'remove'
                ? <button disabled={busy} onClick={() => location.reload()}>Reopen lobby to check participants</button>
                : <button disabled={busy} onClick={() => event.retry()}>Retry {pending.description}</button>)}
            <OrganizerControls event={event} visit={visit} {...actions} visible={open && view.isOrganizer} />
            {open && (
                <p>Your place stays reserved while you’re away. Return from the library or reopen your invitation.</p>
            )}
            <button onClick={() => gameNightNavigation.returnToLibrary(open)}>Back to library</button>
        </>
    );
}

interface CourtProps extends EventActions {
    readonly view: RoomEvent.View;
    readonly event: RallarRoomEvent;
    readonly index: number;
    readonly selection?: RoundSelection;
    select(round?: RoundSelection): void;
}

function Court({ view, event, index, selection, select, ...actions }: CourtProps) {
    const court = view.courts[index];
    const { groupId, occurrence, capacity, availableSeats } = court;
    const occupied = capacity - availableSeats;
    const visible = selection?.groupId === groupId && selection.occurrence === occurrence;
    const seated = view.offer?.deadline === null;
    return (
        <section className="night-court" aria-label={'Table ' + (index + 1)}>
            <div className="night-table">
                <span>Table {index + 1} · Checkers</span>
                <span>{occupied} of {capacity} seats taken</span>
            </div>
            {visible && (
                <CheckersTable
                    key={selection.watch ? 'watch' : 'play'}
                    {...selection}
                    event={event}
                    lobbyId={view.lobby.groupId}
                    onBack={() => select()}
                />
            )}
            {occupied > 0 && (
                <div className="night-actions">
                    {!seated && !visible && (
                        <button onClick={() => select({ groupId, occurrence, watch: true })}>Watch</button>
                    )}
                    {view.isOrganizer && <ReleaseTable court={court} {...actions} />}
                </div>
            )}
        </section>
    );
}
