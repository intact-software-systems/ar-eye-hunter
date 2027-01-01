import type { Page } from '@playwright/test';

import { toALJsonText } from '../../../packages/shared-test/shared/to-al-json-text.ts';

interface TrafficWindow {
    readonly stageTraffic: {
        readonly carrier: 'server' | 'device';
        readonly way: 'in' | 'out';
        readonly text: string;
    }[];
    stageSocket: WebSocket | undefined;
}

/** Records, in the page, every message that crosses its server connection and its connections to other devices. */
export function installPageTraffic(): void {
    const page = window as Window & Partial<TrafficWindow>;
    const traffic: TrafficWindow['stageTraffic'] = [];
    Object.assign(page, { stageTraffic: traffic });

    const toText = (frame: string | BufferSource): string =>
        typeof frame === 'string' ? frame : new TextDecoder().decode(frame);
    const followDevice = (channel: RTCDataChannel) => {
        channel.addEventListener(
            'message',
            ({ data }) => traffic.push({ carrier: 'device', way: 'in', text: toText(data) })
        );
    };

    const sendOnSocket = WebSocket.prototype.send;
    WebSocket.prototype.send = function (frame) {
        if (page.stageSocket !== this) {
            page.stageSocket = this;
            this.addEventListener(
                'message',
                ({ data }) => traffic.push({ carrier: 'server', way: 'in', text: toText(data) })
            );
        }
        traffic.push({ carrier: 'server', way: 'out', text: toText(frame as string | BufferSource) });
        sendOnSocket.call(this, frame);
    };
    const createDataChannel = RTCPeerConnection.prototype.createDataChannel;
    RTCPeerConnection.prototype.createDataChannel = function (...settings) {
        const channel = createDataChannel.apply(this, settings);
        followDevice(channel);
        return channel;
    };
    const SystemPeerConnection = RTCPeerConnection;
    window.RTCPeerConnection = class extends SystemPeerConnection {
        constructor(configuration?: RTCConfiguration) {
            super(configuration);
            this.addEventListener('datachannel', ({ channel }) => followDevice(channel));
        }
    };
}

interface TrafficSelection {
    readonly carrier?: 'server' | 'device';
    readonly way: 'in' | 'out';
    /** Only messages whose JSON text contains this text. */
    readonly text: string;
}

/** The messages that crossed the page's connections, each as JSON text, whatever form it had on the wire. */
export async function readTraffic(page: Page, { carrier, way, text }: TrafficSelection): Promise<readonly string[]> {
    const traffic = await page.evaluate(() => (window as Window & Partial<TrafficWindow>).stageTraffic!);
    return traffic
        .filter((one) => one.way === way && (!carrier || one.carrier === carrier))
        .map((one) => toALJsonText(one.text))
        .filter((message) => message.includes(text));
}

/** Sends a frame past all code of the app and the platform, as a changed browser could. */
export function sendRawFrame(page: Page, frame: string): Promise<void> {
    return page.evaluate((text) => (window as Window & Partial<TrafficWindow>).stageSocket!.send(text), frame);
}
