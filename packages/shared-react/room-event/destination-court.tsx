import { useEffect, useState } from 'react';

import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';

import type { EventActions } from './seat-controls.tsx';

interface DestinationCourtProps extends EventActions {
    readonly event: RallarRoomEvent;
    readonly view: RoomEvent.View;
    readonly index: number;
    readonly destination?: Destination;
}

interface Destination {
    readonly language?: string;
    readonly name: string;
    readonly app: string;
    readonly description: string;
    /** What must have happened before the result can be collected. */
    readonly resultReady: string;
    /** The fewest players a result may hold. Without it the result needs every seat. */
    readonly minimumPlayers?: number;
}

const destinations: Readonly<Record<'trivia' | 'hearts' | 'checkers', Destination>> = {
    trivia: {
        name: 'Trivia',
        app: 'Party',
        description: 'Two to six players. Each player opens Trivia in Party from their own seat.',
        resultReady: 'the match in Party is finished and every player’s page confirmed its result',
        minimumPlayers: 2
    },
    hearts: {
        name: 'Hearts',
        app: 'Cards',
        description: 'Four players. Each player opens their own hand in Cards.',
        resultReady: 'the match in Cards is finished and all four pages confirmed its result'
    },
    checkers: {
        name: 'Checkers',
        app: 'Table',
        description: 'Two players. Open the board in Table from your own seat.',
        resultReady: 'the match in Table is finished and both pages confirmed its result'
    }
};

const acceptedResults = {
    'server-validated': ' result accepted',
    'player-agreed': ' result agreed by the players'
};

export function DestinationCourt(props: DestinationCourtProps) {
    const { view, index } = props;
    const { activity, capacity, availableSeats, accepted } = view.courts[index];
    const destination = props.destination ??
        (activity === 'hearts' || activity === 'checkers' || activity === 'trivia' && capacity === 6
            ? destinations[activity]
            : undefined);
    if (!destination) {
        return <p>Unsupported game</p>;
    }
    const { description, minimumPlayers = capacity } = destination;
    return (
        <section className="night-court" aria-label={'Table ' + (index + 1)}>
            <div className="night-table">
                <span>Table {index + 1} · {destination.name}</span>
                <span>{capacity - availableSeats} of {capacity} seats taken</span>
            </div>
            <p lang={accepted ? undefined : destination.language}>
                {accepted ? destination.name + acceptedResults[accepted] : description}
            </p>
            <CourtActions {...props} {...destination} minimumPlayers={minimumPlayers} />
        </section>
    );
}

interface CourtActionProps extends DestinationCourtProps {
    readonly name: string;
    readonly app: string;
    readonly resultReady: string;
    readonly minimumPlayers: number;
}

function useDestination({ event, view, index, disabled, app, resultReady }: CourtActionProps) {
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
                        : 'Could not collect the result. Once ' + resultReady + ', the host can collect it.'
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
    const { view, index, name, act, minimumPlayers } = props;
    const { blocked, message, offer, request } = useDestination(props);
    const { groupId, occurrence, capacity, availableSeats, accepted } = view.courts[index];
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
                    disabled={blocked}
                    onClick={() => request('launch')}
                >
                    Open {name}
                </button>
            )}
            {!accepted && (view.isOrganizer || offer) && capacity - availableSeats >= minimumPlayers && (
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
