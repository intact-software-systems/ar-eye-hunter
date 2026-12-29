import { useState } from 'react';

import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import { OtherTableStatus, RoundTable } from './round-table.tsx';
import { nightGames, type NightGame } from './round.ts';
import type { EventActions } from './seating.tsx';
import { courtGames } from './table-layout.ts';
import type { RoundSelection } from './use-round.ts';

interface CourtProps extends EventActions {
    readonly game: NightGame;
    readonly view: RoomEvent.View;
    readonly event: RallarRoomEvent;
    readonly index: number;
    readonly selection?: RoundSelection;
    select(round?: RoundSelection): void;
}

export function Court({ view, game, event, index, selection, select, ...actions }: CourtProps) {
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
                        <button
                            disabled={actions.disabled}
                            onClick={() => select({ groupId, occurrence, watch: true })}
                        >
                            Watch
                        </button>
                    )}
                    {view.isOrganizer && <ReleaseTable court={court} interrupted={interrupted} {...actions} />}
                </div>
            )}
        </section>
    );
}

interface ReleaseProps extends EventActions {
    readonly court: RoomEvent.View['courts'][number];
    readonly interrupted: boolean;
}

function ReleaseTable({ court, interrupted, disabled, act }: ReleaseProps) {
    const [activity, setActivity] = useState(court.activity);
    const [confirm, ask] = useState(false);
    if (!confirm) {
        return <button disabled={disabled} onClick={() => ask(true)}>Release table</button>;
    }
    function release() {
        ask(false);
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
            <p>
                {interrupted
                    ? 'End this round without a winner and give the table to the next pair?'
                    : 'Give the table to the next pair? This ends any unfinished round without a winner.'}
            </p>
            {activity && (
                <label>
                    Next game
                    <select disabled={disabled} value={activity} onChange={(event) => setActivity(event.target.value)}>
                        {courtGames.map((id) => <option key={id} value={id}>{nightGames[id]}</option>)}
                    </select>
                </label>
            )}
            <div className="night-actions">
                <button disabled={disabled} onClick={release}>
                    {interrupted ? 'End interrupted round' : 'Confirm release'}
                </button>
                <button onClick={() => ask(false)}>Cancel</button>
            </div>
        </div>
    );
}
