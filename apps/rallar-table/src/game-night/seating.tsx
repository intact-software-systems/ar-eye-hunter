import {
    useContext,
    useEffect,
    useState
} from 'react';

import { SeatControls, type SeatingProps } from '@shared-react/room-event/seat-controls.tsx';
import { rallar } from '@shared-web/browser/rallar.ts';
import { courtAlertStatus } from '@shared-web/browser/rooms/events/court-alert-notification.ts';
import type { CourtAlertMessage } from '@shared/api/room-events/court-alert-message.ts';

import { NightDiagnostics } from '../diagnostics/night.ts';
import { useTableAlert } from './alerts/table-alerts-opened.tsx';
import { gameNightNavigation } from './game-night-navigation.ts';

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
