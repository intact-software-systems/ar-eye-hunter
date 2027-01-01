import { useEffect, useState } from 'react';

import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';

import type { EventActions } from './seat-controls.tsx';

interface DestinationCourtProps extends EventActions {
    readonly event: RallarRoomEvent;
    readonly view: RoomEvent.View;
    readonly index: number;
}

const unfinishedServerGame = 'No verified result available yet. Finish the match in ';

const destinations = {
    trivia: {
        name: 'Trivia',
        app: 'Party',
        uncollected: unfinishedServerGame + 'Party and try again.',
        description: 'All six players must take their seats before opening Trivia in Party.'
    },
    hearts: {
        name: 'Hearts',
        app: 'Cards',
        uncollected: unfinishedServerGame + 'Cards and try again.',
        description: 'Four players. Each player opens their own hand in Cards.'
    },
    checkers: {
        name: 'Checkers',
        app: 'Table',
        uncollected:
            'No agreed result yet. A result counts once the match in Table is over and both pages confirmed it.',
        description: 'Two players. Open the board in Table from your own seat.'
    }
};

const acceptedResults = {
    'server-validated': ' result accepted',
    'player-agreed': ' result agreed by the players'
};

export function DestinationCourt(props: DestinationCourtProps) {
    const { view, index } = props;
    const { activity, capacity, availableSeats, accepted } = view.courts[index];
    if (activity !== 'hearts' && activity !== 'checkers' && !(activity === 'trivia' && capacity === 6)) {
        return <p>Unsupported game</p>;
    }
    const { description, ...destination } = destinations[activity];
    return (
        <section className="night-court" aria-label={'Table ' + (index + 1)}>
            <div className="night-table">
                <span>Table {index + 1} · {destination.name}</span>
                <span>{capacity - availableSeats} of {capacity} seats taken</span>
            </div>
            <p>{accepted ? destination.name + acceptedResults[accepted] : description}</p>
            <CourtActions {...props} {...destination} />
        </section>
    );
}

interface CourtActionProps extends DestinationCourtProps {
    readonly name: string;
    readonly app: string;
    /** Why no result can be collected yet. */
    readonly uncollected: string;
}

function useDestination({ event, view, index, disabled, app, uncollected }: CourtActionProps) {
    const { groupId, occurrence } = view.courts[index];
    const offer =
        view.offer?.groupId === groupId && view.offer.occurrence === occurrence && view.offer.deadline === null
            ? view.offer
            : null;
    const [pending, setPending] = useState<AbortController>();
    const [message, setMessage] = useState('');
    useEffect(() => () => pending?.abort(), [pending]);

    async function request(action: 'launch' | 'collect') {
        if (disabled || pending) {
            return;
        }
        const controller = new AbortController();
        setPending(controller);
        setMessage('');
        try {
            if (action === 'launch' && offer) {
                const url = await event.issueCourtLaunch(offer, controller.signal);
                controller.signal.throwIfAborted();
                setMessage('If ' + app + ' did not open, try again to resume this match.');
                location.assign(url.href);
            }
            else if (action === 'collect') {
                await event.collectCourtResult(groupId, occurrence, controller.signal);
            }
        }
        catch {
            if (!controller.signal.aborted) {
                setMessage(
                    action === 'launch'
                        ? 'Could not open ' + app + '. Check your seat and try again.'
                        : uncollected
                );
                await event.refresh();
            }
        }
        finally {
            if (!controller.signal.aborted) {
                setPending(undefined);
            }
        }
    }
    return { blocked: disabled || !!pending, message, offer, request };
}

function CourtActions(props: CourtActionProps) {
    const { view, index, name, act } = props;
    const { blocked, message, offer, request } = useDestination(props);
    const { groupId, occurrence, capacity, availableSeats, accepted, activity, allClaimed } = view.courts[index];
    const waiting = activity === 'trivia' && !allClaimed;
    const [confirm, setConfirm] = useState(false);
    function release() {
        act('releasing ' + name, {
            action: 'release',
            groupId,
            occurrence,
            requeue: false,
            ...(!accepted && { abandon: true })
        });
    }
    return (
        <div className="night-actions">
            {offer && !accepted && (
                <button
                    className="primary"
                    disabled={blocked || waiting}
                    onClick={() => request('launch')}
                >
                    Open {name}
                </button>
            )}
            {!accepted && !waiting && (view.isOrganizer || offer) && availableSeats === 0 && (
                <button
                    disabled={blocked}
                    onClick={() => request('collect')}
                >
                    Collect {name} result
                </button>
            )}
            {view.isOrganizer && availableSeats < capacity &&
                (accepted ? <button disabled={blocked} onClick={release}>Release {name}</button> : confirm
                    ? (
                        <>
                            <span>End this match without awarding points?</span>
                            <button disabled={blocked} onClick={release}>Confirm abandonment</button>
                            <button onClick={() => setConfirm(false)}>Cancel</button>
                        </>
                    )
                    : <button disabled={blocked} onClick={() => setConfirm(true)}>Abandon {name}</button>)}
            {!accepted && message && <p role="status">{message}</p>}
        </div>
    );
}
