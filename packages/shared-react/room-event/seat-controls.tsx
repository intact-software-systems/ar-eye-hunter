import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';

import { useCountdown } from './use-countdown.ts';

export interface EventActions {
    readonly disabled: boolean;
    act(label: string, command: RallarRoomEvent.Action): void;
}

export interface SeatingProps extends EventActions {
    readonly fallback: string;
    readonly activityNames: Readonly<Record<string, string>>;
    readonly view: RoomEvent.View;
    readonly event: RallarRoomEvent;
    readonly playing: boolean;
    takeSeat(): void;
}

export function SeatControls(props: SeatingProps) {
    const { view, disabled, act, takeSeat, playing, activityNames } = props;
    if (view.offer) {
        if (view.offer.deadline === null) {
            return playing
                ? null
                : <button className="primary" disabled={disabled} onClick={takeSeat}>Resume seat</button>;
        }
        return <SeatOffer {...props} offer={view.offer} deadline={view.offer.deadline} />;
    }
    if (view.queue) {
        return (
            <div className="night-actions">
                <span role="status">
                    Waiting for a seat{view.queue.activity && activityNames[view.queue.activity] &&
                        ' · ' + activityNames[view.queue.activity]}
                </span>
                <button disabled={disabled} onClick={() => act('leaving the queue', { action: 'leave-queue' })}>
                    Leave queue
                </button>
            </div>
        );
    }
    const activities = [...new Set(view.courts.map((court) => court.activity))];
    return (
        <div className="night-actions">
            {view.lastExpiredOffer && <span role="status">Your offer expired. You can queue again.</span>}
            {activities.map((activity) => (
                <button
                    key={activity ?? 'next'}
                    className="primary"
                    disabled={disabled}
                    onClick={() =>
                        act('joining the queue', {
                            action: 'propose',
                            ...(activity && { activity }),
                            partyId: crypto.randomUUID(),
                            players: [view.principalId]
                        })}
                >
                    {activity && activityNames[activity] ? 'Play ' + activityNames[activity] : 'Play next'}
                </button>
            ))}
        </div>
    );
}

interface SeatOfferProps extends SeatingProps {
    readonly offer: RoomEvent.Offer;
    readonly deadline: number;
}

function SeatOffer({ view, fallback, activityNames, offer, deadline, event, takeSeat, act, disabled }: SeatOfferProps) {
    const remaining = useCountdown(deadline, () => void event.refresh());
    const { groupId, occurrence, partyId, offerRevision } = offer;
    const table = view.courts.findIndex((c) => c.groupId === groupId) + 1;
    const activity = view.courts[table - 1]?.activity;
    const computer = view.courts[table - 1]?.capacity === 1;
    return (
        <div className="night-offer">
            <span role="status">
                Your seat is ready at Table {table} · {activity ? activityNames[activity] ?? fallback : fallback}
                {computer && ' · Computer'}
            </span>
            <span role="timer">
                {remaining === undefined ? 'Waiting for server time' : remaining + 's remaining'}
            </span>
            <div className="night-actions">
                <button
                    className="primary"
                    disabled={disabled || !remaining}
                    onClick={takeSeat}
                >
                    {computer ? 'Play against computer' : 'Take seat'}
                </button>
                <button
                    disabled={disabled}
                    onClick={() =>
                        act('declining the seat', {
                            action: 'decline-offer',
                            groupId,
                            occurrence,
                            partyId,
                            offerRevision
                        })}
                >
                    Decline
                </button>
            </div>
        </div>
    );
}
