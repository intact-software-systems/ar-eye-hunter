import { rallar } from '@shared-web/browser/rallar.ts';
import { NearbyAdvertisement } from '@shared-web/browser/rooms/nearby/nearby-advertisement.ts';
import { watchNearbyRooms } from '@shared-web/browser/rooms/nearby/watch-nearby-rooms.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { NearbyRoom } from '@shared/api/nearby/nearby-room.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { bind } from './pickup-action.ts';

export function offerNearbySearch(scope: StateScope, signal: AbortSignal): void {
    const search = document.querySelector<HTMLButtonElement>('#find-nearby')!;
    const results = document.querySelector<HTMLElement>('#results')!;
    const detail = document.querySelector<HTMLElement>('#nearby-detail')!;
    let stop: (() => void) | undefined;
    let selected: string | undefined;
    const render = (rooms: readonly NearbyRoom[], error?: Error) => {
        const chosen = rooms.find((room) => room.handle === selected);
        selected = chosen?.handle;
        results.replaceChildren();
        for (const room of rooms) {
            const button = document.createElement('button');
            button.textContent = room.available ? room.label : room.label + ' (full)';
            button.disabled = !room.available;
            button.onclick = () => {
                selected = room.handle;
                detail.textContent = 'Ask the host of ' + room.label + ' for a private link.';
            };
            results.append(button);
        }
        if (!chosen?.available) {
            detail.textContent = error
                ? 'Search unavailable. Open a private link instead.'
                : rooms.length
                ? ''
                : 'No nearby rooms found.';
        }
    };
    search.hidden = false;
    search.onclick = () => {
        if (stop) {
            stop();
            stop = undefined;
            results.replaceChildren();
            selected = undefined;
            detail.textContent = '';
            search.textContent = 'Find nearby';
        }
        else {
            search.textContent = 'Stop searching';
            stop = watchNearbyRooms({ scope, auth: rallar.auth, onChange: render });
        }
    };
    signal.addEventListener('abort', () => stop?.(), { once: true });
}

const messages = {
    active: 'Visible nearby.',
    paused: 'Sharing paused until this page is visible and online.',
    stopped: 'Nearby sharing stopped.',
    uncertain: 'Withdrawal unconfirmed. The listing may remain visible until expiry.',
    limit: 'Nearby sharing is busy. Use a private link.',
    unavailable: 'Nearby sharing unavailable. Use a private link.',
    error: 'Could not share nearby. Use a private link.'
};

export function pickupAdvertisement(roomRef: GroupRef, signal: AbortSignal) {
    const panel = document.querySelector<HTMLFieldSetElement>('#advertisement')!;
    const label = document.querySelector<HTMLInputElement>('#public-label')!;
    const toggle = document.querySelector<HTMLButtonElement>('#show-nearby')!;
    const notice = document.querySelector<HTMLElement>('#sharing-status')!;
    let stop: ReturnType<typeof NearbyAdvertisement.start> | undefined;
    const onChange = (state: NearbyAdvertisement.State) => {
        notice.textContent = messages[state.status];
        if (state.status !== 'active' && state.status !== 'paused' && !(state.status === 'uncertain' && !state.error)) {
            label.disabled = false;
            stop = undefined;
            toggle.textContent = 'Show nearby';
        }
    };
    bind(toggle, async () => {
        if (stop) {
            await stop();
            return;
        }
        const session = rallar.session();
        if (!session || !label.reportValidity()) {
            return;
        }
        stop = NearbyAdvertisement.start({ roomRef, session, auth: rallar.auth, label: label.value, onChange });
        toggle.textContent = 'Stop sharing';
        label.disabled = true;
    });
    signal.addEventListener('abort', () => {
        void stop?.();
    }, { once: true });
    return (authorized: boolean) => {
        panel.hidden = !authorized;
        if (!authorized) {
            void stop?.();
        }
    };
}
