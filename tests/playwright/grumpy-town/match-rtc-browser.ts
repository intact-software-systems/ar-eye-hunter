import type { BrowserContext, Page } from '@playwright/test';

export interface GrumpyTownRtcTrial {
    received: number;
    /** Proposals and commits that reach this page over RTC arrive this much later; never with `Infinity`. */
    checkpointDelayMs: number;
    setBlocked(blocked: boolean): void;
}

declare global {
    interface Window {
        __grumpyTownRtcTrial: GrumpyTownRtcTrial;
    }
}

/** Native channel observation and failure injection; installed before the application. */
export function installGrumpyTownRtcTrial(): void {
    const channels = new Set<RTCDataChannel>();
    let blocked = false;
    const trial: GrumpyTownRtcTrial = {
        received: 0,
        checkpointDelayMs: 0,
        setBlocked(value) {
            blocked = value;
            if (blocked) {
                channels.forEach((channel) => channel.close());
            }
        }
    };
    const track = (channel: RTCDataChannel): void => {
        if (channel.label !== 'rtc-realtime') {
            return;
        }
        channels.add(channel);
        const delayed = new WeakSet<Event>();
        // Registered before the application's own, so a message it stops reaches the application only when sent again.
        channel.addEventListener('message', (event) => {
            if (delayed.has(event)) {
                return;
            }
            trial.received += 1;
            if (trial.checkpointDelayMs > 0 && /\\"kind\\":\\"(proposal|commit)\\"/.test(String(event.data))) {
                event.stopImmediatePropagation();
                if (trial.checkpointDelayMs !== Infinity) {
                    const later = new MessageEvent('message', { data: event.data });
                    delayed.add(later);
                    setTimeout(() => channel.dispatchEvent(later), trial.checkpointDelayMs);
                }
            }
        });
        channel.addEventListener('close', () => channels.delete(channel), { once: true });
        if (blocked) {
            channel.close();
        }
    };
    const NativePeerConnection = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends NativePeerConnection {
        constructor(configuration?: RTCConfiguration) {
            super(configuration);
            this.addEventListener('datachannel', (event) => track(event.channel));
        }
        override createDataChannel(label: string, options?: RTCDataChannelInit): RTCDataChannel {
            const channel = super.createDataChannel(label, options);
            track(channel);
            return channel;
        }
    };
    window.__grumpyTownRtcTrial = trial;
}

/** These pages get no direct link, so all their match traffic passes the WebSocket that a test watches or changes. */
export async function keepMatchOnWebSocket(pages: BrowserContext | Page): Promise<void> {
    await pages.addInitScript(installGrumpyTownRtcTrial);
    await pages.addInitScript(() => window.__grumpyTownRtcTrial.setBlocked(true));
}
