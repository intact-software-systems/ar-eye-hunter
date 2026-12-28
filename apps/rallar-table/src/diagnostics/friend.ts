import type { RallarAuthFacade } from '@shared-web/browser/session/rallar-auth-facade.ts';
import type { RallarGameSendResult } from '@shared-web/game/mod.ts';
import type { ALDeliveryLifecycle } from '@shared/alm/delivery/al-delivery-lifecycle.ts';

import { age, count } from './measurements.ts';

let active: FriendDiagnostics | undefined;

export function friendReport(now: number): readonly string[] {
    return active?.report(now) ?? ['Friend · not applicable'];
}

// One observer per mounted Friend series. Late receipts update only their original observer.
export class FriendDiagnostics {
    private readonly host: boolean;
    private readonly classic: boolean;
    private readonly now: () => number;
    private socket = 'connecting';
    private director = 'unknown';
    private retries = 0;
    private disconnectedAt: number | undefined;
    private reconnectedAt: number | undefined;
    private syncedAt: number | undefined;
    private revision: number | undefined;
    private transport = 'unknown';
    private sentAt: number | undefined;
    private roundTrip: number | undefined;
    private acknowledgedAt: number | undefined;

    constructor(host: boolean, classic: boolean, now: () => number) {
        this.host = host;
        this.classic = classic;
        this.now = now;
    }

    attach(auth: Pick<RallarAuthFacade, 'onChange'>) {
        active = this;
        const detach = () => {
            if (active === this) {
                active = undefined;
            }
        };
        const unsubscribe = auth.onChange(detach, { emitCurrent: false });
        return () => {
            unsubscribe();
            detach();
        };
    }

    observeSocket(offline: boolean, retries: number, connected: boolean) {
        const status = offline ? 'disconnected' : connected ? 'online' : 'connecting';
        if (this.socket !== status && status === 'disconnected') {
            this.disconnectedAt = this.now();
        }
        if (this.socket === 'disconnected' && status === 'online') {
            this.reconnectedAt = this.now();
        }
        this.socket = status;
        this.retries = retries;
    }

    observeDirector(available: boolean) {
        this.director = available ? (this.host ? 'local' : 'remote') : 'unavailable';
    }

    accepted(revision: number | undefined) {
        this.syncedAt = this.now();
        this.revision = revision;
    }

    observeSend(send: Promise<RallarGameSendResult>, command = false) {
        const start = this.now();
        void send.then((result) => {
            if (result.status !== 'sent' || result.transport === 'local') {
                return;
            }
            const carrier = toCarrier(result);
            if (!carrier) {
                return;
            }
            this.transport = carrier;
            this.sentAt = this.now();
            if (command && result.relay?.receipt?.lifecycle().state === 'acknowledged') {
                this.roundTrip = Math.round(this.sentAt - start);
                this.acknowledgedAt = this.sentAt;
            }
        }).catch(() => {
            // A failed send or unavailable receipt gives no fresh observation.
        });
    }

    report(now: number): readonly string[] {
        const referee = this.classic ? 'Rallar director · ' + this.director : 'server referee';
        const sample = this.roundTrip === undefined
            ? 'unknown'
            : count(this.roundTrip) + ' ms · ' + age(now, this.acknowledgedAt);
        return [
            'Friend · ' + (this.host ? 'host' : 'player') + ' · ' + referee,
            'Table WebSocket · ' + this.socket + ' · retries ' + count(this.retries) + ' · RTT unknown',
            'Disconnect · ' + age(now, this.disconnectedAt) + ' · reconnect · ' + age(now, this.reconnectedAt),
            'Revision ' + count(this.revision) + ' · last sync · ' + age(now, this.syncedAt),
            ...(this.classic ? ['Director send · ' + this.transport + ' · ' + age(now, this.sentAt)] : []),
            'Command round trip · ' + sample
        ];
    }
}

function toCarrier(result: RallarGameSendResult) {
    const { receipt, ws, rtc } = result.relay ?? {};
    const attempt = receipt?.lifecycle().evidence.attempts.findLast((item) => item.outcome === 'sent');
    if (result.transport === 'ws' || attempt?.carrier === 'ws' || (ws && hasSent(ws.lifecycle()))) {
        return 'WebSocket';
    }
    if (
        result.transport === 'rtc' || result.transport === 'realtime' || attempt?.carrier === 'rtc' ||
        (rtc && hasSent(rtc.lifecycle()))
    ) {
        return 'WebRTC';
    }
}

function hasSent(delivery: ALDeliveryLifecycle) {
    return delivery.state === 'transport-accepted' || delivery.state === 'acknowledged' ||
        delivery.evidence.attempts.some((attempt) => attempt.outcome === 'sent');
}
