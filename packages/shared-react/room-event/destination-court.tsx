import { useEffect, useState } from 'react';

import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';

import type { EventActions } from './seat-controls.tsx';

interface DestinationCourtProps extends EventActions {
    readonly event: RallarRoomEvent;
    readonly view: RoomEvent.View;
    readonly index: number;
}

const destinations = {
    trivia: {
        name: 'Trivia',
        app: 'Party',
        description: 'Two to six players. Take a seat, then open Trivia in Party before the quiz starts.'
    },
    hearts: { name: 'Hearts', app: 'Cards', description: 'Four players. Each player opens their own hand in Cards.' },
    checkers: {
        name: 'Checkers',
        app: 'Table',
        description: 'Two players. Open the board in Table from your own seat.'
    }
};

export function DestinationCourt(props: DestinationCourtProps) {
    const { view, index } = props;
    const { activity, capacity, availableSeats, accepted, playersNeeded } = view.courts[index];
    if (activity !== 'hearts' && activity !== 'checkers' && !(activity === 'trivia' && capacity === 6)) {
        return <p>Unsupported game</p>;
    }
    const { name, app, description } = destinations[activity];
    return (
        <section className="night-court" aria-label={'Table ' + (index + 1)}>
            <div className="night-table">
                <span>Table {index + 1} · {name}</span>
                <span>{capacity - availableSeats} of {capacity} seats taken</span>
            </div>
            <p>{accepted ? name + ' result accepted' : description}</p>
            {!accepted && !!playersNeeded && (
                <p role="status">
                    {playersNeeded} more {playersNeeded === 1 ? 'player' : 'players'} must take a seat before {name}
                    {' '}
                    can open.
                </p>
            )}
            <CourtActions {...props} name={name} app={app} />
        </section>
    );
}

interface CourtActionProps extends DestinationCourtProps {
    readonly name: string;
    readonly app: string;
}

function useDestination({ event, view, index, disabled, app }: CourtActionProps) {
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
                        : 'No verified result available yet. Finish the match in ' + app + ' and try again.'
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
    const { groupId, occurrence, capacity, availableSeats, accepted, activity, playersNeeded } = view.courts[index];
    const waiting = activity === 'trivia' && playersNeeded !== 0;
    const playable = activity === 'trivia' ? !waiting : availableSeats === 0;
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
            {!accepted && playable && (view.isOrganizer || offer) && (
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
