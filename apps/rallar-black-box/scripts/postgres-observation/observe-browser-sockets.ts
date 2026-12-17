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
            const index = snapshots.push({
                createdAtEpochMs: Date.now(),
                openedAtEpochMs: null,
                closeRequestedAtEpochMs: null,
                closedAtEpochMs: null,
                code: null,
                wasClean: null
            }) - 1;
            socket.addEventListener('open', () => {
                snapshots[index] = { ...snapshots[index], openedAtEpochMs: Date.now() };
            });
            socket.addEventListener('close', (event) => {
                snapshots[index] = {
                    ...snapshots[index],
                    closedAtEpochMs: Date.now(),
                    code: event.code,
                    wasClean: event.wasClean
                };
            });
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
