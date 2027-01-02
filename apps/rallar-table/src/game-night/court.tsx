import { useState } from 'react';

import { DestinationCourt } from '@shared-react/room-event/destination-court.tsx';
import type { EventActions } from '@shared-react/room-event/seat-controls.tsx';
import type { GuestLobbyConnection } from '@shared-web/browser/rooms/connection/guest-lobby-connection.ts';
import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';

import { heartsCourt } from '../../../rallar-cards/public-description.ts';
import { OtherTableStatus, RoundTable } from './round-table.tsx';
import { nightGames, type NightGame } from './round.ts';
import type { RoundSelection } from './use-round.ts';

interface CourtProps extends EventActions {
    readonly game: NightGame;
    readonly rotation?: readonly NightGame[];
    readonly view: RoomEvent.View;
    readonly event: RallarRoomEvent;
    readonly link: GuestLobbyConnection.State;
    readonly index: number;
    readonly selection?: RoundSelection;
    select(round?: RoundSelection): void;
    reopen(): void;
}

export function Court(
    { view, game, rotation = [], event, link, index, selection, select, reopen, ...actions }: CourtProps
) {
    const [interrupted, setInterrupted] = useState(false);
    const court = view.courts[index];
    const { groupId, occurrence, capacity, availableSeats } = court;
    if (court.activity === 'hearts') {
        return <DestinationCourt {...actions} destination={heartsCourt} event={event} view={view} index={index} />;
    }
    const fixed = view.courts.some((c) => c.activity === 'hearts');
    const occupied = capacity - availableSeats;
    const visible = selection?.groupId === groupId && selection.occurrence === occurrence;
    const seated = view.offer?.deadline === null;
    const canWatch = occupied > 0 && !seated && !visible;
    const canRelease = view.isOrganizer && (occupied > 0 || !fixed && rotation.length > 1);
    const connection = { game, event, link, lobbyId: view.lobby.groupId, groupId, occurrence, setInterrupted };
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
                    onReopen={reopen}
                />
            )}
            {occupied > 0 && view.isOrganizer && seated && view.offer.groupId !== groupId && (
                <OtherTableStatus {...connection} />
            )}
            {(canWatch || canRelease) && (
                <div className="night-actions">
                    {canWatch && (
                        <button
                            disabled={actions.disabled}
                            onClick={() => select({ groupId, occurrence, watch: true })}
                        >
                            Watch
                        </button>
                    )}
                    {canRelease && (
                        <ReleaseTable
                            key={occupied ? 'release' : 'change'}
                            court={fixed ? { ...court, activity: undefined } : court}
                            available={rotation}
                            interrupted={interrupted}
                            {...actions}
                        />
                    )}
                </div>
            )}
        </section>
    );
}

interface ReleaseProps extends EventActions {
    readonly court: RoomEvent.View['courts'][number];
    readonly interrupted: boolean;
    readonly available: readonly NightGame[];
}

function ReleaseTable({ court, interrupted, disabled, act, available }: ReleaseProps) {
    const [activity, setActivity] = useState<string>();
    const empty = court.capacity === court.availableSeats;
    if (activity === undefined) {
        return (
            <button disabled={disabled} onClick={() => setActivity(court.activity ?? '')}>
                {empty ? 'Change game' : 'Release table'}
            </button>
        );
    }
    function release() {
        setActivity(undefined);
        act('releasing the table', {
            action: 'release',
            groupId: court.groupId,
            occurrence: court.occurrence,
            ...(activity && { activity }),
            requeue: false
        });
    }
    return (
        <div>
            {!empty && (
                <p>
                    {interrupted
                        ? 'End this round without a winner and give the table to the next pair?'
                        : 'Give the table to the next pair? This ends any unfinished round without a winner.'}
                </p>
            )}
            {activity && available.length > 1 && (
                <label>
                    Next game
                    <select disabled={disabled} value={activity} onChange={(event) => setActivity(event.target.value)}>
                        {available.map((id) => <option key={id} value={id}>{nightGames[id]}</option>)}
                    </select>
                </label>
            )}
            <div className="night-actions">
                <button disabled={disabled || (empty && activity === court.activity)} onClick={release}>
                    {empty ? 'Confirm change' : interrupted ? 'End interrupted round' : 'Confirm release'}
                </button>
                <button onClick={() => setActivity(undefined)}>Cancel</button>
            </div>
        </div>
    );
}
