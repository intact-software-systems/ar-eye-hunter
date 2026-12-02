import { decodeEventPushSubscription } from '@shared/api/room-events/room-event-alerts.ts';
import { decodeBase64Url, toBase64Url } from '@shared/encoding/base64url.ts';

export interface BrowserPushManager {
    getSubscription(): Promise<Pick<PushSubscription, 'endpoint' | 'toJSON' | 'options'> | null>;
    subscribe(options: PushSubscriptionOptionsInit): Promise<Pick<PushSubscription, 'endpoint' | 'toJSON' | 'options'>>;
}

export async function requestDevicePushSubscription(manager: BrowserPushManager, applicationServerKey: string) {
    const key = decodeBase64Url(applicationServerKey).right;
    if (key?.byteLength !== 65) throw new TypeError('Invalid Web Push public key.');
    if (await Notification.requestPermission() !== 'granted') return null;
    const device = await manager.getSubscription() ?? await manager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(key) });
    const boundKey = device.options.applicationServerKey;
    if (!boundKey || toBase64Url(new Uint8Array(boundKey)) !== applicationServerKey) {
        throw new Error('This device subscription uses a different application server key. Ask the organizer to restore the key or provide a separate app registration.');
    }
    return decodeEventPushSubscription({ endpoint: device.endpoint, ...device.toJSON().keys });
}
