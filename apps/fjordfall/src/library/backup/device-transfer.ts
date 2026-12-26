import { IncomingBackup, lifetime, packetBytes, pairingCode, readPairing, type Pairing } from './pairing.ts';

export interface TransferView {
    readonly notice: string;
    readonly code?: string;
    readonly sending?: boolean;
    readonly ended?: boolean;
}
const interrupted = 'Transfer interrupted. Pair again to retry or use a backup file.';
const expired = 'Pairing expired. Make a new code to try again.';

// A private, one-shot transfer between two local browsers. No room, account or signalling service.
export class DeviceTransfer {
    private readonly peer = new RTCPeerConnection({ iceServers: [] });
    private readonly channel = this.peer.createDataChannel('fjordfall-backup-1', {
        negotiated: true,
        id: 0,
        ordered: true
    });
    private readonly publish: (view: TransferView) => void;
    private readonly receive: (file: File) => void;
    private readonly incoming = new IncomingBackup();
    private closed = false;
    private invitation?: Pairing;
    private outgoing?: Uint8Array<ArrayBuffer>;
    private offset = 0;
    private timer?: number;
    private connectionTimer?: number;
    private delivered = false;

    constructor(publish: (view: TransferView) => void, receive: (file: File) => void) {
        this.publish = publish;
        this.receive = receive;
        this.channel.binaryType = 'arraybuffer';
        this.channel.bufferedAmountLowThreshold = 65536;
        this.channel.onbufferedamountlow = () => this.pump();
        this.channel.onopen = () => {
            window.clearTimeout(this.connectionTimer);
            this.pump();
        };
        this.channel.onmessage = (event) => this.packet(event.data);
        this.channel.onclose = () => this.finish(interrupted);
        this.channel.onerror = () => this.finish(interrupted);
        this.peer.onconnectionstatechange = () => {
            if (this.peer.connectionState === 'failed') {
                this.finish(interrupted);
            }
        };
        this.peer.onicegatheringstatechange = () => this.showCode();
    }
    async start(input: { backup: string; } | { code: string; }) {
        try {
            if (this.closed || this.invitation) {
                return;
            }
            const now = Date.now();
            if ('backup' in input) {
                this.outgoing = new TextEncoder().encode(input.backup);
                this.invitation = { id: crypto.randomUUID(), expires: now + lifetime, type: 'offer', sdp: '' };
            }
            else {
                this.invitation = readPairing(input.code, now);
                if (!this.invitation) {
                    return this.finish('Check the pairing code or ask for a new one.');
                }
            }
            this.timer = window.setTimeout(() => this.finish(expired), this.invitation.expires - now);
            if (!this.outgoing) {
                await this.peer.setRemoteDescription({ type: 'offer', sdp: this.invitation.sdp });
            }
            if (this.closed) {
                return;
            }
            await this.peer.setLocalDescription();
            this.showCode();
        }
        catch {
            this.finish(interrupted);
        }
    }
    private showCode() {
        const local = this.peer.localDescription;
        if (!this.active() || !local || !this.invitation || this.peer.iceGatheringState !== 'complete') {
            return;
        }
        const sending = !!this.outgoing;
        const code = pairingCode({ ...this.invitation, type: sending ? 'offer' : 'answer', sdp: local.sdp });
        if (code.length > 24000) {
            return this.finish(interrupted);
        }
        this.publish({
            code,
            sending,
            notice: sending
                ? 'Share this code privately. Paste the reply below.'
                : 'Give this reply to the sender and keep this panel open.'
        });
    }
    async send(code: string) {
        if (!this.active() || !this.outgoing || !this.invitation) {
            return;
        }
        const reply = readPairing(code, Date.now(), this.invitation);
        if (!reply) {
            return this.finish('Reply did not match. Make a new pairing code.');
        }
        this.publish({ notice: 'Connecting to the other device…' });
        this.connectionTimer = window.setTimeout(() => this.finish(interrupted), 15000);
        try {
            await this.peer.setRemoteDescription({ type: 'answer', sdp: reply.sdp });
        }
        catch {
            this.finish(interrupted);
        }
    }
    private active() {
        if (!this.closed && this.invitation && Date.now() >= this.invitation.expires) {
            this.finish(expired);
        }
        return !this.closed;
    }
    private pump() {
        const data = this.outgoing;
        if (!data || !this.active() || this.channel.readyState !== 'open' || this.offset === data.length) {
            return;
        }
        try {
            if (!this.offset) {
                this.publish({ notice: 'Sending for review…' });
                this.channel.send('size:' + data.length);
            }
            while (this.offset < data.length && this.channel.bufferedAmount < 262144) {
                const chunk = data.subarray(this.offset, this.offset + packetBytes);
                this.channel.send(chunk);
                this.offset += chunk.length;
            }
            if (this.offset === data.length) {
                this.channel.send('done');
            }
        }
        catch {
            this.finish(interrupted);
        }
    }
    private packet(data: string | ArrayBuffer | Blob) {
        if (!this.active()) {
            return;
        }
        try {
            if (this.outgoing) {
                if (data !== 'received' || this.offset !== this.outgoing.length) {
                    return this.finish(interrupted);
                }
                return this.finish('Delivered for review. The other player chooses what to save.');
            }
            const file = this.incoming.accept(data);
            if (file) {
                this.channel.send('received');
                this.delivered = true;
                this.receive(file);
            }
        }
        catch {
            this.finish(interrupted);
        }
    }
    private finish(notice: string) {
        if (this.closed) {
            return;
        }
        this.close();
        if (!this.delivered) {
            this.publish({ notice, ended: true });
        }
    }
    close() {
        this.closed = true;
        window.clearTimeout(this.timer);
        window.clearTimeout(this.connectionTimer);
        this.channel.close();
        this.peer.close();
    }
}
