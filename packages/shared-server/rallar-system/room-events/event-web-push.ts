import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import type { SeatAlertMessage } from '@shared/api/group-sessions/seat-alert-message.ts';
import type { RoomTurnAlertMessage } from '@shared/api/room-move-lists/turn-alerts/room-turn-alert-message.ts';
import type { CourtAlertMessage } from '@shared/api/room-events/court-alert-message.ts';
import { createECDH, ECDH } from 'node:crypto';
import { generateRequestDetails } from 'web-push';
import { requireExactKeys, requireRecord } from '@shared/api/exact-object-decoding.ts';
import { toAppInboxErrorCode } from '../app-inbox/app-inbox-error-classification.ts';
import { isBase64UrlOfByteLength } from '@shared/encoding/base64url.ts';
import { decodePushEndpoint, type EventPushSubscription } from '@shared/api/room-events/room-event-alerts.ts';
import { roomEventCourtAlertRoute, type RoomEventCourtAlert } from './room-event-court-alert.ts';

export namespace EventWebPush {
    export interface Credentials {
        readonly subject: string;
        readonly publicKey: string;
        readonly privateKey: string;
    }

    /** `gone` ends the device; `refused` is this alert alone, which the provider would refuse again. */
    export type Delivery = 'accepted' | 'gone' | 'refused';
}

export function decodeWebPushCredentials(text: string): EventWebPush.Credentials {
    const row = requireRecord(JSON.parse(text), 'VAPID credentials');
    requireExactKeys(row, ['subject','publicKey','privateKey'], 'VAPID credentials');
    if (typeof row.subject !== 'string' || !/^(mailto:|https:\/\/)/.test(row.subject) ||
        typeof row.publicKey !== 'string' || !isBase64UrlOfByteLength(row.publicKey, 65) ||
        typeof row.privateKey !== 'string' || !isBase64UrlOfByteLength(row.privateKey, 32)) throw new TypeError('Invalid VAPID configuration.');
    const pair = createECDH('prime256v1');
    pair.setPrivateKey(Buffer.from(row.privateKey, 'base64url'));
    if (pair.getPublicKey().toString('base64url') !== row.publicKey) throw new TypeError('Invalid VAPID key pair.');
    return { subject: row.subject, publicKey: row.publicKey, privateKey: row.privateKey };
}

export function validateEventAlertConsent(command: RoomEvent.Command, provider: EventWebPush | undefined): void {
    if (command.action !== 'enable-court-alerts') return;
    if (!provider) throw new TypeError('Court alerts are unavailable on this server.');
    assertSupportedPushDevice(command.subscription);
}

/** Browser-provided endpoints are untrusted. Never forward signed requests through redirects. */
export function assertSupportedPushDevice(subscription: EventPushSubscription): void {
    const { hostname } = new URL(decodePushEndpoint(subscription.endpoint));
    if (!hostname.endsWith('.push.apple.com') && hostname !== 'fcm.googleapis.com' && hostname !== 'updates.push.services.mozilla.com') {
        throw new TypeError('Unsupported Web Push provider.');
    }
    try { ECDH.convertKey(Buffer.from(subscription.p256dh, 'base64url'), 'prime256v1'); }
    catch { throw new TypeError('Invalid device public key.'); }
}

export class EventWebPush {
    readonly publicKey: string;
    private readonly credentials: EventWebPush.Credentials;
    private readonly request: (url: string, request: RequestInit) => Promise<Response>;
    private readonly nowEpochMs: () => number;

    constructor(credentials: EventWebPush.Credentials, request: (url: string, request: RequestInit) => Promise<Response>, nowEpochMs: () => number) {
        this.credentials = credentials;
        this.request = request;
        this.nowEpochMs = nowEpochMs;
        this.publicKey = credentials.publicKey;
    }

    async send(device: EventPushSubscription, alert: RoomEventCourtAlert, deadline: number): Promise<EventWebPush.Delivery> {
        const topic = roomEventCourtAlertRoute(alert).resourceId.slice(0, 32);
        const payload = JSON.stringify({ type: 'rallar-court-ready', lobby: alert.lobby, offerRevision: alert.offerRevision, tag: topic } satisfies CourtAlertMessage);
        return this.sendPayload(device, payload, topic, deadline);
    }

    sendScheduledSeat(device: EventPushSubscription, alert: SeatAlertMessage, deadline: number): Promise<EventWebPush.Delivery> {
        return this.sendPayload(device, JSON.stringify(alert), alert.tag, deadline);
    }

    sendTurn(device: EventPushSubscription, alert: RoomTurnAlertMessage, deadline: number): Promise<EventWebPush.Delivery> {
        return this.sendPayload(device, JSON.stringify(alert), alert.tag, deadline);
    }

    private async sendPayload(device: EventPushSubscription, payload: string, topic: string, deadline: number): Promise<EventWebPush.Delivery> {
        assertSupportedPushDevice(device);
        const details = generateRequestDetails({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } }, payload, {
            vapidDetails: this.credentials, contentEncoding: 'aes128gcm', topic, urgency: 'high',
            TTL: Math.max(0, Math.ceil((deadline - this.nowEpochMs()) / 1000))
        });
        const response = await this.requestProvider(details.endpoint, { method: 'POST', headers: Object.fromEntries(
            Object.entries(details.headers).map(([key,value]) => [key,String(value)])), redirect: 'error',
            body: details.body ? new Uint8Array(details.body) : null, signal: AbortSignal.timeout(10_000) });
        await response.body?.cancel();
        if (response.status === 404 || response.status === 410) return 'gone';
        if (isPermanentRefusal(response.status)) {
            console.warn('Web Push provider refused an alert with HTTP ' + response.status);
            return 'refused';
        }
        if (!response.ok) throw new Error('Web Push provider returned HTTP ' + response.status);
        return 'accepted';
    }

    /** A failed request names the device's endpoint, which is personal data, in its message or path; only its code is kept. */
    private async requestProvider(endpoint: string, request: RequestInit): Promise<Response> {
        try {
            return await this.request(endpoint, request);
        }
        catch (error) {
            throw new Error('Web Push provider could not be reached: ' + toAppInboxErrorCode(error));
        }
    }
}

/** Another client error than a timeout or too many requests stays the same however often the alert is sent. */
function isPermanentRefusal(status: number): boolean {
    return status >= 400 && status < 500 && status !== 408 && status !== 429;
}
