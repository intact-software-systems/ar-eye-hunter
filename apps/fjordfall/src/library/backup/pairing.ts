import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { decodeBase64Url, toBase64Url } from '@shared/encoding/base64url.ts';

export interface Pairing {
    readonly type: 'offer' | 'answer';
    readonly id: string;
    readonly expires: number;
    readonly sdp: string;
}
export const lifetime = 300000;
export const packetBytes = 16384;

export function pairingCode(pair: Pairing) {
    return toBase64Url(new TextEncoder().encode(JSON.stringify(pair)));
}
export function readPairing(code: string, now: number, offer?: Pairing): Pairing | undefined {
    if (!code || code.length > 24000) {
        return;
    }
    try {
        const bytes = decodeBase64Url(code).right;
        if (!bytes) {
            return;
        }
        const data: ApiJsonValue = JSON.parse(new TextDecoder().decode(bytes));
        if (!isApiJsonObject(data) || Object.keys(data).length !== 4) {
            return;
        }
        const { type, id, expires, sdp } = data;
        if (
            typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id) || typeof expires !== 'number' ||
            !Number.isSafeInteger(expires) || expires <= now || expires > now + lifetime
        ) {
            return;
        }
        if (
            typeof sdp !== 'string' || !sdp.startsWith('v=0') ||
            !/^m=application .*webrtc-datachannel\r?$/m.test(sdp) || sdp.match(/^m=/gm)?.length !== 1
        ) {
            return;
        }
        if (offer) {
            if (type !== 'answer' || offer.type !== 'offer' || offer.id !== id || offer.expires !== expires) {
                return;
            }
            return { type, id, expires, sdp };
        }
        if (type === 'offer') {
            return { type, id, expires, sdp };
        }
    }
    catch {
        return;
    }
}

// One ordered, reliable channel carries one size header, binary chunks, then a completion marker.
export class IncomingBackup {
    private expected = 0;
    private received = 0;
    private readonly parts: ArrayBuffer[] = [];
    private done = false;
    accept(packet: string | ArrayBuffer | Blob): File | undefined {
        if (this.done) {
            throw Error('Transfer ended');
        }
        if (!this.expected) {
            if (
                typeof packet !== 'string' || !/^size:[1-9]\d{0,7}$/.test(packet) ||
                Number(packet.slice(5)) > 64 * 1024 * 1024
            ) {
                throw Error('Invalid size');
            }
            this.expected = Number(packet.slice(5));
            return;
        }
        if (packet === 'done' && this.received === this.expected) {
            this.done = true;
            return new File(this.parts, 'nearby-library.json', { type: 'application/json' });
        }
        if (
            !(packet instanceof ArrayBuffer) || !packet.byteLength || packet.byteLength > packetBytes ||
            this.parts.length >= 4096 || this.received + packet.byteLength > this.expected
        ) {
            throw Error('Invalid packet');
        }
        this.parts.push(packet);
        this.received += packet.byteLength;
    }
}
