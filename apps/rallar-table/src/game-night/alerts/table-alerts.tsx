import {
    useContext,
    useEffect,
    useState
} from 'react';

import {
    disableCourtReadyNotifications,
    enableCourtReadyNotifications
} from '@shared-web/browser/rooms/events/court-ready-notifications.ts';
import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';

import { NightDiagnostics } from '../../diagnostics/night.ts';
import { readAlertDevice, type AlertDevice } from '../../install/alert-device.ts';
import { alertSupport } from '../../install/alert-support.ts';

type ConsentAction = 'enable-court-alerts' | 'disable-court-alerts';

interface TableAlertsProps {
    readonly event: RallarRoomEvent;
    readonly disabled: boolean;
    onConsentChange(action: ConsentAction): void;
}

type Consent = 'unknown' | 'enabled' | 'disabled' | 'denied' | 'saving' | 'failed' | ConsentAction;

export function TableAlerts(props: TableAlertsProps) {
    const [device, setDevice] = useState<AlertDevice | 'checking' | 'unavailable'>('checking');
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        const lifetime = new AbortController();
        const limit = AbortSignal.timeout(5000);
        const signal = AbortSignal.any([lifetime.signal, limit]);
        setDevice('checking');
        limit.addEventListener('abort', () => setDevice('unavailable'), { signal: lifetime.signal });
        void readAlertDevice(alertSupport.court, signal).catch(() => undefined).then((result) => {
            // Enrollment can time out after the browser has confirmed a subscription.
            if (!lifetime.signal.aborted) {
                setDevice(result ?? 'unavailable');
                lifetime.abort();
            }
        });
        return () => lifetime.abort();
    }, [attempt]);

    if (device === 'checking') {
        return <p>Checking table alerts…</p>;
    }
    if (device === 'unavailable' || (!device.publicKey && !device.subscribed)) {
        return (
            <div className="night-actions">
                <span>Table alerts unavailable. You can still join the queue.</span>
                <button onClick={() => setAttempt(attempt + 1)}>Check again</button>
            </div>
        );
    }
    return <ConsentControls {...props} device={device} />;
}

interface ConsentControlsProps extends TableAlertsProps {
    readonly device: AlertDevice;
}

function ConsentControls({ event, disabled, device, onConsentChange }: ConsentControlsProps) {
    const [consent, setConsent] = useState<Consent>('unknown');
    const night = useContext(NightDiagnostics);
    useEffect(() => {
        night?.setConsent(consent === 'enabled' || consent === 'disabled' ? consent : 'unknown');
    }, [night, consent]);
    useEffect(() => {
        if (disabled || (consent !== 'enable-court-alerts' && consent !== 'disable-court-alerts')) {
            return;
        }
        const result = consent === 'enable-court-alerts' ? 'enabled' : 'disabled';
        setConsent(event.getState().error ? 'failed' : result);
    }, [event, disabled, consent]);

    async function save(action: ConsentAction) {
        setConsent('saving');
        // Another lobby action may become pending while the OS permission prompt is open.
        let submitted = false;
        const resource = {
            getState: () => event.getState(),
            act(command: RallarRoomEvent.Action) {
                submitted = true;
                onConsentChange(action);
                return event.act(command);
            }
        };
        try {
            if (action === 'disable-court-alerts') {
                await disableCourtReadyNotifications(resource, device.manager);
                setConsent('disabled');
            }
            else if (device.publicKey) {
                setConsent(await enableCourtReadyNotifications(resource, device.manager, device.publicKey));
            }
        }
        catch {
            setConsent(submitted && event.getState().retryPending ? action : 'failed');
        }
    }

    return <AlertChoices device={device} consent={consent} disabled={disabled || consent === 'saving'} save={save} />;
}

interface AlertChoicesProps {
    readonly device: AlertDevice;
    readonly consent: Consent;
    readonly disabled: boolean;
    save(action: ConsentAction): void;
}

function AlertChoices({ device, consent, disabled, save }: AlertChoicesProps) {
    const denied = consent === 'denied' || Notification.permission === 'denied';
    const withdraw = device.subscribed || consent === 'enabled' || consent === 'failed' ||
        consent === 'disable-court-alerts';
    return (
        <section aria-label="Table alerts" aria-live="polite" className="night-actions">
            {consent === 'saving' && <span>Saving alert settings…</span>}
            {consent === 'failed' && <span>Could not confirm alert settings. Try again.</span>}
            {denied && <span>Notification permission declined. You can still join the queue.</span>}
            {consent === 'enabled' && !denied && <span>Table alerts are on for this evening.</span>}
            {consent === 'disabled' && <span>Table alerts are off for this evening.</span>}
            {!device.publicKey && <span>New table alerts are unavailable.</span>}
            {device.publicKey && !denied && consent !== 'enabled' && (
                <button
                    disabled={disabled}
                    onClick={() => save('enable-court-alerts')}
                >
                    Notify me when my table is ready
                </button>
            )}
            {withdraw && consent !== 'disabled' && (
                <button
                    disabled={disabled}
                    onClick={() => save('disable-court-alerts')}
                >
                    Turn off alerts
                </button>
            )}
        </section>
    );
}
