import { readCourtAlertPublicKey } from '@shared-web/browser/rooms/events/court-ready-notifications.ts';

import type { AlertSupport } from './alert-support.ts';

export interface AlertDevice {
    readonly manager: PushManager;
    readonly subscribed: boolean;
    readonly publicKey: string | undefined;
}

export async function readAlertDevice(support: AlertSupport, signal: AbortSignal): Promise<AlertDevice | undefined> {
    if (!navigator.serviceWorker || !('PushManager' in window) || !('Notification' in window)) {
        return;
    }
    const registration = await navigator.serviceWorker.ready;
    signal.throwIfAborted();
    const manager = registration.pushManager;
    const subscribed = !!await manager.getSubscription();
    const worker = registration.active;
    // Keep withdrawal available if the worker or public key is unavailable.
    const handshake = AbortSignal.any([signal, AbortSignal.timeout(2000)]);
    const publicKey = worker && await canOpenAlerts(worker, support, handshake)
        ? await readCourtAlertPublicKey(signal).catch(() => undefined)
        : undefined;
    return { manager, subscribed, publicKey: publicKey ?? undefined };
}

async function canOpenAlerts(
    worker: ServiceWorker,
    { question, answer }: AlertSupport,
    signal: AbortSignal
): Promise<boolean> {
    signal.throwIfAborted();
    const channel = new MessageChannel();
    const reply = Promise.withResolvers<boolean>();
    const cancel = () => reply.resolve(false);
    signal.addEventListener('abort', cancel, { once: true });
    channel.port1.onmessage = (event) => reply.resolve(event.data === answer);
    try {
        worker.postMessage(question, [channel.port2]);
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
