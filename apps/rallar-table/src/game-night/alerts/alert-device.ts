import { readCourtAlertPublicKey } from '@shared-web/browser/rooms/events/court-ready-notifications.ts';

import { tableRollout } from '../table-rollout.ts';

export interface AlertDevice {
    readonly manager: PushManager;
    readonly subscribed: boolean;
    readonly publicKey: string | undefined;
}

export async function readAlertDevice(signal: AbortSignal): Promise<AlertDevice | undefined> {
    if (!navigator.serviceWorker || !('PushManager' in window) || !('Notification' in window)) {
        return;
    }
    const registration = await navigator.serviceWorker.ready;
    signal.throwIfAborted();
    const manager = registration.pushManager;
    const subscribed = !!await manager.getSubscription();
    const worker = registration.active;
    // Keep withdrawal available even when enrollment was disabled after the last visit.
    const handshake = AbortSignal.any([signal, AbortSignal.timeout(2000)]);
    const publicKey = tableRollout.enrollAlerts && worker && await canOpenAlerts(worker, handshake)
        ? await readCourtAlertPublicKey(signal).catch(() => undefined)
        : undefined;
    return { manager, subscribed, publicKey: publicKey ?? undefined };
}

async function canOpenAlerts(worker: ServiceWorker, signal: AbortSignal): Promise<boolean> {
    signal.throwIfAborted();
    const channel = new MessageChannel();
    const reply = Promise.withResolvers<boolean>();
    const cancel = () => reply.resolve(false);
    signal.addEventListener('abort', cancel, { once: true });
    channel.port1.onmessage = (event) => reply.resolve(event.data === 'table:can-open-alert');
    try {
        worker.postMessage('table:check-alert-support', [channel.port2]);
        return await reply.promise;
    }
    catch {
        return false;
    }
    finally {
        signal.removeEventListener('abort', cancel);
        channel.port1.close();
    }
}
