import {
    useContext,
    useEffect,
    useState
} from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import { courtAlertStatus } from '@shared-web/browser/rooms/events/court-alert-notification.ts';
import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import type { CourtAlertMessage } from '@shared/api/room-events/court-alert-message.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';

import { NightDiagnostics } from '../diagnostics/night.ts';
import { useTableAlert } from './alerts/table-alerts-opened.tsx';
import { gameNightNavigation } from './game-night-navigation.ts';
import { nightGames, type NightGame } from './round.ts';
import { courtGames, isCourtGame } from './table-layout.ts';
import { useCountdown } from './use-countdown.ts';

export interface EventActions {
    readonly disabled: boolean;
    act(label: string, command: RallarRoomEvent.Action): void;
}

interface SeatingProps extends EventActions {
    readonly game: NightGame;
    readonly view: RoomEvent.View;
    readonly event: RallarRoomEvent;
    readonly playing: boolean;
    takeSeat(): void;
}

function useAlertVerification({ event, view }: SeatingProps) {
    const { alert, dismiss } = useTableAlert(event);
    const night = useContext(NightDiagnostics);
    const [confirmed, confirm] = useState<CourtAlertMessage>();
    const [retry, setRetry] = useState(0);
    useEffect(() => {
        if (alert) {
            night?.record('Alert click recovered');
        }
    }, [night, alert]);
    useEffect(() => {
        if (!alert) {
            return;
        }
        let current = true;
        const finish = night?.startRefresh();
        void event.refresh().then(() => {
            if (current) {
                finish?.(!!event.getState().error);
                confirm(alert);
            }
        });
        return () => {
            current = false;
        };
    }, [event, alert, retry, night]);
    const status = alert && confirmed === alert ? courtAlertStatus(alert, view, rallar.deadlineAfter(0)) : undefined;
    const failed = event.getState().error;
    const uncertain = !!alert && (!!failed || view.revision < alert.offerRevision || status === 'unknown');
    useEffect(() => {
        if (status) {
            night?.record(uncertain ? 'Offer uncertain' : status === 'expired' ? 'Offer expired' : 'Offer current');
        }
    }, [night, status, uncertain]);
    function retryRefresh() {
        confirm(undefined);
        setRetry(retry + 1);
    }
    return { alert, dismiss, confirmed, uncertain, failed, status, retryRefresh };
}

export function Seating(props: SeatingProps) {
    const { alert, dismiss, confirmed, uncertain, failed, status, retryRefresh } = useAlertVerification(props);
    if (!alert) {
        return <SeatControls {...props} />;
    }
    if (confirmed !== alert) {
        return <p role="status">Checking table alert…</p>;
    }
    if (uncertain) {
        const checkAgain = () => {
            if (status === 'unknown') {
                // A suspended server clock requires a fresh connection.
                gameNightNavigation.openAlert(alert);
                location.reload();
                return;
            }
            retryRefresh();
        };
        return (
            <div className="night-actions">
                <span role="status">
                    {status === 'unknown' ? 'Waiting for server time' : 'Could not verify this table alert.'}
                </span>
                <button onClick={checkAgain}>Retry table alert</button>
                {!failed && <button onClick={dismiss}>Dismiss</button>}
            </div>
        );
    }
    return (
        <>
            <div className="night-actions">
                <span role="status">
                    {status === 'expired' ? 'This table alert has expired.' : 'Table alert opened.'}
                </span>
                <button onClick={dismiss}>Dismiss</button>
            </div>
            <SeatControls {...props} />
        </>
    );
}

function SeatControls(props: SeatingProps) {
    const { view, disabled, act, takeSeat, playing } = props;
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
                    Waiting for a seat{isCourtGame(view.queue.activity) && ' · ' + nightGames[view.queue.activity]}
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
                    {isCourtGame(activity) ? 'Play ' + nightGames[activity] : 'Play next'}
                </button>
            ))}
        </div>
    );
}

interface SeatOfferProps extends SeatingProps {
    readonly offer: RoomEvent.Offer;
    readonly deadline: number;
}

function SeatOffer({ view, game, offer, deadline, event, takeSeat, act, disabled }: SeatOfferProps) {
    const remaining = useCountdown(deadline, () => void event.refresh());
    const { groupId, occurrence, partyId, offerRevision } = offer;
    const table = view.courts.findIndex((c) => c.groupId === groupId) + 1;
    const activity = view.courts[table - 1]?.activity;
    const computer = view.courts[table - 1]?.capacity === 1;
    return (
        <div className="night-offer">
            <span role="status">
                Your seat is ready at Table {table} · {nightGames[isCourtGame(activity) ? activity : game]}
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

interface ReleaseProps extends EventActions {
    readonly court: RoomEvent.View['courts'][number];
    readonly interrupted: boolean;
}

export function ReleaseTable({ court, interrupted, disabled, act }: ReleaseProps) {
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
