import type { EventPushSubscription } from '@shared/api/room-events/room-event-alerts.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { readCourtAlertPublicKey } from '@shared-web/browser/rooms/events/court-ready-notifications.ts';
import { requestDevicePushSubscription } from '@shared-web/browser/rooms/events/request-device-push-subscription.ts';
import { useEffect, useRef, useState } from 'react';

interface ScheduledSeatAlertProps {
    readonly decide: (subscription: EventPushSubscription | null) => Promise<void>;
    readonly disabled: boolean;
}

/** Permission belongs to this device. The server separately records consent for the selected session. */
export function ScheduledSeatAlertControls({ decide, disabled }: ScheduledSeatAlertProps) {
    const [capability, setCapability] = useState<{ manager: PushManager; publicKey: string }>();
    const [message, setMessage] = useState('');
    const [busy, setBusy] = useState(false);
    const alive = useRef(false);
    useEffect(() => {
        alive.current = true;
        const controller = new AbortController();
        async function prepare() {
            if (!('serviceWorker' in navigator && 'Notification' in window && 'PushManager' in window)) return;
            const publicKey = await readCourtAlertPublicKey(controller.signal);
            if (!publicKey || controller.signal.aborted) return;
            await navigator.serviceWorker.register('./seat-alert-worker.js', { type: 'module', scope: './' });
            const registration = await navigator.serviceWorker.ready;
            if (!controller.signal.aborted) setCapability({ manager: registration.pushManager, publicKey });
        }
        void prepare().catch(reason => { if (!controller.signal.aborted) setMessage(toError(reason).message); });
        return () => { alive.current = false; controller.abort(); };
    }, []);
    async function change(enable: boolean) {
        if (!capability || busy) return;
        setBusy(true);
        try {
            const subscription = enable ? await requestDevicePushSubscription(capability.manager, capability.publicKey) : null;
            if (!alive.current) return;
            if (enable && !subscription) { setMessage('Notification permission was declined.'); return; }
            await decide(subscription);
            if (alive.current) setMessage(enable ? 'Seat alerts are on for this session.' : 'Seat alerts are off for this session.');
        } catch (reason) { if (alive.current) setMessage(toError(reason).message); }
        finally { if (alive.current) setBusy(false); }
    }
    return <>
        {capability && <><button type="button" disabled={disabled || busy} onClick={() => void change(true)}>Notify me when a seat opens</button>
            {Notification.permission === 'granted' && <button type="button" disabled={disabled || busy} onClick={() => void change(false)}>Turn off seat alerts</button>}</>}
        {message && <p>{message}</p>}
    </>;
}
