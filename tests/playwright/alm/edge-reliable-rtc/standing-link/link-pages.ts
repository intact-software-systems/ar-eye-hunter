import type { Page } from '@playwright/test';

import type { LinkNetwork } from './link-network.ts';

/** One ordered, reliable data channel, as the product's `reliable` lane; the network is unimpaired until it is open. */
export async function connect(sender: Page, receiver: Page, network: LinkNetwork): Promise<void> {
    const offer = await sender.evaluate(openConnection, undefined);
    const answer = await receiver.evaluate(openConnection, await network.toOtherPage(0, offer));
    await sender.evaluate(async (sdp) => {
        const connection: RTCPeerConnection = Reflect.get(globalThis, 'linkConnection');
        const channel: RTCDataChannel = Reflect.get(globalThis, 'linkChannel');
        const opened = new Promise((resolve) => channel.addEventListener('open', resolve));
        await connection.setRemoteDescription({ type: 'answer', sdp });
        await opened;
    }, await network.toOtherPage(1, answer));
}

async function openConnection(offer: string | undefined): Promise<string> {
    const connection = new RTCPeerConnection();
    Reflect.set(globalThis, 'linkConnection', connection);
    // Each page has one interface, so one candidate; the end of the gathering is not always told.
    const gathered = new Promise((resolve) => connection.addEventListener('icecandidate', resolve, { once: true }));
    if (offer === undefined) {
        Reflect.set(globalThis, 'linkChannel', connection.createDataChannel('reliable'));
        await connection.setLocalDescription(await connection.createOffer());
    }
    else {
        const arrivals: { readonly number: number; readonly sentAtMs: number; readonly atMs: number; }[] = [];
        Reflect.set(globalThis, 'linkRecord', { arrivals });
        connection.addEventListener('datachannel', ({ channel }) => {
            Reflect.set(globalThis, 'linkChannel', channel);
            channel.addEventListener('message', ({ data }) => {
                const [number, sentAtMs] = String(data).split(' ').map(Number);
                arrivals.push({ number: number!, sentAtMs: sentAtMs!, atMs: Date.now() });
            });
        });
        await connection.setRemoteDescription({ type: 'offer', sdp: offer });
        await connection.setLocalDescription(await connection.createAnswer());
    }
    await gathered;
    return connection.localDescription!.sdp;
}
