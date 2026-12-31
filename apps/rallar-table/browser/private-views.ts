import type { Page } from '@playwright/test';
import type { PartyUpdate } from '../src/party/party-game.ts';
import type { TurnState } from '../src/table-match.ts';

export function observeViews<V extends TurnState<number>>() {
    const updates: PartyUpdate<V>[][] = [[], []];
    function watch(page: Page, seat: number) {
        page.on('websocket', (socket) => {
            if (new URL(socket.url()).pathname !== '/table-play') {
                return;
            }
            socket.on('framereceived', ({ payload }) => updates[seat].push(JSON.parse(payload.toString())));
        });
    }
    return { updates, watch };
}

export async function observeComputer(page: Page) {
    await page.addInitScript(() => {
        const NativeWorker = window.Worker;
        window.Worker = class extends NativeWorker {
            override postMessage(request: { position: object; }) {
                document.body.dataset.computer = JSON.stringify(request);
                document.body.dataset.firstComputer ??= document.body.dataset.computer;
                super.postMessage(request);
            }
        };
    });
}
