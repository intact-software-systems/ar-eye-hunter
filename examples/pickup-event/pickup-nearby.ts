import { rallar } from '@shared-web/browser/rallar.ts';
import { NearbyAdmission } from '@shared-web/browser/rooms/nearby/nearby-admission.ts';
import { NearbyAdvertisement } from '@shared-web/browser/rooms/nearby/nearby-advertisement.ts';
import { watchNearbyRooms } from '@shared-web/browser/rooms/nearby/watch-nearby-rooms.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { NearbyRoom } from '@shared/api/nearby/nearby-room.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { bind } from './bind.ts';
import { pickupApplicants, waitForApproval } from './pickup-requests.ts';

function nearbySelection() {
    const results = document.querySelector<HTMLElement>('#results')!;
    const detail = document.querySelector<HTMLElement>('#nearby-detail')!;
    const request = document.querySelector<HTMLFieldSetElement>('#request')!;
    let selected: string | undefined;
    const render = (rooms: readonly NearbyRoom[], error?: Error) => {
        const chosen = rooms.find((room) => room.handle === selected);
        selected = chosen?.handle;
        request.hidden = !chosen?.available;
        results.replaceChildren();
        for (const room of rooms) {
            const button = document.createElement('button');
            button.textContent = room.available ? room.label : room.label + ' (full)';
            button.disabled = !room.available;
            button.onclick = () => {
                selected = room.handle;
                request.hidden = false;
                detail.textContent = 'Request entry or ask the host of ' + room.label + ' for a private link.';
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
    function clear() {
        results.replaceChildren();
        request.hidden = true;
        selected = undefined;
        detail.textContent = '';
    }
    return { render, clear, selected: () => selected };
}

export function offerNearbySearch(scope: StateScope, signal: AbortSignal): void {
    const search = document.querySelector<HTMLButtonElement>('#find-nearby')!;
    const name = document.querySelector<HTMLInputElement>('#applicant-name')!;
    const apply = document.querySelector<HTMLButtonElement>('#apply')!;
    const notice = document.querySelector<HTMLElement>('#request-status')!;
    const selection = nearbySelection();
    let stop: (() => void) | undefined;
    function stopSearch() {
        stop?.();
        stop = undefined;
        selection.clear();
        search.textContent = 'Find nearby';
    }
    bind(apply, async () => {
        const handle = selection.selected();
        if (handle && name.reportValidity()) {
            const visit = await NearbyAdmission.request({ scope, handle, displayName: name.value, signal });
            stopSearch();
            waitForApproval(visit, signal);
        }
    });
    search.onclick = () => {
        if (stop) {
            stopSearch();
        }
        else {
            notice.textContent = '';
            search.textContent = 'Stop searching';
            stop = watchNearbyRooms({ scope, auth: rallar.auth, onChange: selection.render });
        }
    };
    signal.addEventListener('abort', stopSearch, { once: true });
    void NearbyAdmission.resume(scope, signal).then((visit) => {
        if (visit && !signal.aborted) {
            waitForApproval(visit, signal);
        }
        else {
            search.hidden = false;
        }
    }).catch(() => {
        search.hidden = false;
        notice.textContent = 'Unable to resume the previous request. Reload to try again.';
    });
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
    const applicants = pickupApplicants(roomRef, signal);
    let stop: ReturnType<typeof NearbyAdvertisement.start> | undefined;
    const onChange = (state: NearbyAdvertisement.State) => {
        notice.textContent = messages[state.status];
        applicants(state.status === 'active');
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
