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
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';

import { NightDiagnostics } from '../diagnostics/night.ts';
import { useTableAlert } from './alerts/table-alerts-opened.tsx';
import { gameNightNavigation } from './game-night-navigation.ts';
import { nightGames, type NightGame } from './round.ts';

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
                <span role="status">Waiting for a seat</span>
                <button disabled={disabled} onClick={() => act('leaving the queue', { action: 'leave-queue' })}>
                    Leave queue
                </button>
            </div>
        );
    }
    return (
        <div className="night-actions">
            {view.lastExpiredOffer && <span role="status">Your offer expired. You can queue again.</span>}
            <button
                className="primary"
                disabled={disabled}
                onClick={() =>
                    act('joining the queue', {
                        action: 'propose',
                        partyId: crypto.randomUUID(),
                        players: [view.principalId]
                    })}
            >
                Play next
            </button>
        </div>
    );
}

interface SeatOfferProps extends SeatingProps {
    readonly offer: RoomEvent.Offer;
    readonly deadline: number;
}

function SeatOffer({ view, game, offer, deadline, event, takeSeat, act, disabled }: SeatOfferProps) {
    const [now, setNow] = useState(() => rallar.deadlineAfter(0));
    useEffect(() => {
        const stop = startRepeating({
            timers: createDefaultTimers(),
            firstRun: 'after-interval',
            intervalMs: 1000,
            run() {
                const time = rallar.deadlineAfter(0);
                setNow(time);
                if (time !== undefined && time >= deadline) {
                    stop();
                    void event.refresh();
                }
            }
        });
        return stop;
    }, [deadline, event]);
    const { groupId, occurrence, partyId, offerRevision } = offer;
    const table = view.courts.findIndex((c) => c.groupId === groupId) + 1;
    const computer = view.courts[table - 1]?.capacity === 1;
    return (
        <div className="night-offer">
            <span role="status">
                Your seat is ready at Table {table} · {nightGames[game]}
                {computer && ' · Computer'}
            </span>
            <span role="timer">
                {now === undefined
                    ? 'Waiting for server time'
                    : Math.max(0, Math.ceil((deadline - now) / 1000)) + 's remaining'}
            </span>
            <div className="night-actions">
                <button
                    className="primary"
                    disabled={disabled || now === undefined || now >= deadline}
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
            <div className="night-actions">
                <button disabled={disabled} onClick={release}>
                    {interrupted ? 'End interrupted round' : 'Confirm release'}
                </button>
                <button onClick={() => ask(false)}>Cancel</button>
            </div>
        </div>
    );
}
