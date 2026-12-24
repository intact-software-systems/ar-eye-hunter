import assert from 'node:assert/strict';
import { requestJson } from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';

/** Resolves only after a hint from this specific node causes a read of the committed transferred state. */
export async function watchBookingTransfer(origin: string, guestPath: string, guestSecret: string) {
    const socket = new WebSocket(origin.replace(/^http/, 'ws') + guestPath + '/watch');
    const messages = new EventTarget();
    const received = (name: string, signal: AbortSignal) =>
        new Promise<void>((resolve, reject) => {
            const fail = () => reject(new Error('Guest booking watch closed or timed out before ' + name));
            messages.addEventListener(name, () => resolve(), { once: true, signal });
            messages.addEventListener('closed', fail, { once: true, signal });
            signal.addEventListener('abort', fail, { once: true });
        });
    socket.addEventListener('open', () => socket.send(guestSecret));
    socket.addEventListener('close', () => messages.dispatchEvent(new Event('closed')));
    socket.addEventListener('message', async ({ data }) => {
        assert.ok(data === 'ready' || data === 'changed');
        if (data === 'ready') {
            return void messages.dispatchEvent(new Event('ready'));
        }
        const view = await requestJson(origin, guestPath + '/preview', { method: 'POST', body: { guestSecret } });
        if (view.participation === 'transferred') {
            messages.dispatchEvent(new Event('moved'));
        }
    });
    const timeout = AbortSignal.timeout(15_000);
    try {
        await received('ready', timeout);
    }
    catch (error) {
        socket.close();
        throw error;
    }
    const moved = received('moved', timeout);
    void moved.catch(() => {});
    return { moved, close: () => socket.close() };
}
