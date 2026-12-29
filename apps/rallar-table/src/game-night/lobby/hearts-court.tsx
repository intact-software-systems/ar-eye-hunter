import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import { useEffect, useState } from 'react';
import type { EventActions } from '../seating.tsx';

interface Props extends EventActions {
    readonly event: RallarRoomEvent;
    readonly view: RoomEvent.View;
    readonly index: number;
}

export function HeartsCourt({ event, view, index, disabled, act }: Props) {
    const { groupId, occurrence, capacity, availableSeats, accepted } = view.courts[index];
    const offer = view.offer?.groupId === groupId && view.offer.deadline === null ? view.offer : null;
    const [pending, setPending] = useState<AbortController>();
    const [message, setMessage] = useState('');
    const [confirm, setConfirm] = useState(false);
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
                if (!controller.signal.aborted) {
                    setMessage('If Cards did not open, try again to resume this match.');
                    location.assign(url.href);
                }
            }
            else if (action === 'collect') {
                await event.collectCourtResult(groupId, occurrence, controller.signal);
            }
        }
        catch {
            setMessage(
                action === 'launch'
                    ? 'Could not open Cards. Check your seat and try again.'
                    : 'No verified result available yet. Finish the match in Cards and try again.'
            );
            await event.refresh();
        }
        finally {
            setPending(undefined);
        }
    }
    function release() {
        act('releasing Hearts', {
            action: 'release',
            groupId,
            occurrence,
            requeue: false,
            ...(!accepted && { abandon: true })
        });
    }
    const blocked = disabled || !!pending;
    return (
        <section className="night-court" aria-label={'Table ' + (index + 1)}>
            <div className="night-table">
                <span>Table {index + 1} · Hearts</span>
                <span>{capacity - availableSeats} of {capacity} seats taken</span>
            </div>
            {accepted ? <p>Hearts result accepted</p> : <p>Four players. Each player opens their own hand in Cards.</p>}
            <div className="night-actions">
                {offer && !accepted && (
                    <button className="primary" disabled={blocked} onClick={() => request('launch')}>
                        Open Hearts
                    </button>
                )}
                {!accepted && (view.isOrganizer || offer) && availableSeats === 0 && (
                    <button
                        disabled={blocked}
                        onClick={() => request('collect')}
                    >
                        Collect Hearts result
                    </button>
                )}
                {view.isOrganizer && availableSeats < capacity &&
                    (accepted ? <button disabled={blocked} onClick={release}>Release Hearts</button> : confirm
                        ? (
                            <>
                                <span>End this match without awarding points?</span>
                                <button disabled={blocked} onClick={release}>Confirm abandonment</button>
                                <button onClick={() => setConfirm(false)}>Cancel</button>
                            </>
                        )
                        : <button disabled={blocked} onClick={() => setConfirm(true)}>Abandon Hearts</button>)}
            </div>
            {!accepted && message && <p role="status">{message}</p>}
        </section>
    );
}
