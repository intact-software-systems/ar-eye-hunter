import type { BrowserSocketSnapshot } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/compute-socket-closures.ts';

declare global {
    interface Window {
        readonly __readBrowserSockets?: () => readonly BrowserSocketSnapshot[];
    }
}

// Playwright serializes this entire function into each page before the client starts.
// Only local calls that can initiate a close count. A cleanup call on a closing socket is a no-op.
export function observeBrowserSockets(host: string): void {
    const snapshots: BrowserSocketSnapshot[] = [];
    Object.defineProperty(window, '__readBrowserSockets', {
        value() {
            return snapshots;
        }
    });
    window.WebSocket = new Proxy(window.WebSocket, {
        construct(target, args, newTarget) {
            const socket: WebSocket = Reflect.construct(target, args, newTarget);
            if (new URL(socket.url).host !== host) {
                return socket;
            }
            const sent: number[] = [], received: number[] = [];
            const index = snapshots.push({
                sent,
                received,
                lastActivityAtEpochMs: null,
                createdAtEpochMs: Date.now(),
                openedAtEpochMs: null,
                closeRequestedAtEpochMs: null,
                closedAtEpochMs: null,
                code: null,
                wasClean: null
            }) - 1;
            socket.addEventListener('open', () => {
                const now = Date.now();
                snapshots[index] = { ...snapshots[index], openedAtEpochMs: now, lastActivityAtEpochMs: now };
            });
            socket.addEventListener('close', (event) => {
                snapshots[index] = {
                    ...snapshots[index],
                    closedAtEpochMs: Date.now(),
                    code: event.code,
                    wasClean: event.wasClean
                };
            });
            // Keep this callback anonymous inside the serialized browser realm.
            const activity = {
                record(samples: number[]) {
                    const now = Date.now();
                    snapshots[index] = { ...snapshots[index], lastActivityAtEpochMs: now };
                    if (Math.floor((samples.at(-1) ?? -1) / 1000) !== Math.floor(now / 1000)) {
                        samples.push(now);
                    }
                }
            };
            socket.addEventListener('message', () => activity.record(received));
            const send = socket.send;
            socket.send = function (data) {
                const open = this === socket && socket.readyState === target.OPEN;
                send.call(this, data);
                if (open) {
                    activity.record(sent);
                }
            };
            const close = socket.close;
            socket.close = function (...params) {
                const requested = this === socket && socket.readyState < target.CLOSING ? Date.now() : null;
                close.apply(this, params);
                if (requested !== null) {
                    snapshots[index] = { ...snapshots[index], closeRequestedAtEpochMs: requested };
                }
            };
            return socket;
        }
    });
}
