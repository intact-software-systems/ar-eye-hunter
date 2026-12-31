import { ApiHttpError, readRateLimitedMessage } from '@shared-web/browser/api/http-error.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { BoardPage } from '../board/board-page.ts';
import type { DropworksBoard } from '../board/dropworks-board.ts';

export interface InitWorkshopEntryInput {
    readonly board: DropworksBoard;
    /** Ends every listener the room panel registers, and the workshop the player enters. */
    readonly signal: AbortSignal;
}

interface EnterSharedWorkshopInput extends InitWorkshopEntryInput {
    readonly localOnly: boolean;
}

const LOOPBACK_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '[::1]'];
/** The API answers these for an invitation that has no seat left or has ended. */
const SEAT_UNAVAILABLE_STATUSES: readonly number[] = [403, 409];

/** The room panel: it starts or joins a shared workshop, which loads only once the player asks for it. */
export function initWorkshopEntry(input: InitWorkshopEntryInput): void {
    const { board: { page }, signal } = input;
    // Pasting an invitation into an open game changes only the fragment. Start the new room's page lifetime.
    window.addEventListener('hashchange', () => {
        if (new URLSearchParams(location.hash.slice(1)).has('room')) {
            location.reload();
        }
    }, { signal });
    const invitation = new URLSearchParams(location.hash.slice(1));
    const invited = invitation.has('room');
    const localOnly = LOOPBACK_HOSTS.includes(location.hostname);
    if (invited) {
        const key = invitation.get('board');
        if (key) {
            input.board.selectChallenge(key);
        }
        page.entryHeading.textContent = key && input.board.boardKey === key
            ? 'Join ' + page.title.textContent
            : 'Join a shared workshop';
        page.entryNote.textContent = 'Draw together on the host’s board. The round starts when everyone is ready.';
        page.multiplayer.textContent = 'Join game';
        page.cancelEntry.textContent = 'Play solo';
        page.workshopEntry.showModal();
    }
    if (localOnly) {
        offerWifiWorkshop(page, invited);
    }
    page.openWorkshop.addEventListener('click', () => {
        if (!invited) {
            page.entryHeading.textContent = 'Play ' + page.title.textContent + ' with friends';
        }
        page.workshopEntry.showModal();
    }, { signal });
    const cancel = (): void => {
        if (invited || page.multiplayer.disabled || location.hash !== '') {
            location.assign(location.pathname);
        }
        else {
            page.workshopEntry.close();
        }
    };
    page.cancelEntry.addEventListener('click', cancel, { signal });
    page.workshopEntry.addEventListener('cancel', (event) => {
        event.preventDefault();
        cancel();
    }, { signal });
    page.multiplayer.addEventListener('click', () => void enterSharedWorkshop({ ...input, localOnly }), { signal });
    page.leaveRoom.addEventListener('click', () => location.assign(location.pathname), { signal });
    page.copyInvite.addEventListener('click', () => void copyInvitation(page), { signal });
}

/** On a loopback address other devices cannot reach the room; a configured Wi-Fi origin can host it instead. */
function offerWifiWorkshop(page: BoardPage, invited: boolean): void {
    const origin = import.meta.env.VITE_DROPWORKS_WIFI_ORIGIN;
    if (invited) {
        return;
    }
    page.entryNote.textContent =
        'This address works on this computer only. For phones, create the room from a shared HTTPS address.';
    if (origin === undefined || origin === '') {
        return;
    }
    page.wifiWorkshop.href = origin;
    page.wifiWorkshop.hidden = false;
    page.entryNote.textContent = 'To invite phones, open the Wi-Fi workshop before creating your room.';
}

async function enterSharedWorkshop(input: EnterSharedWorkshopInput): Promise<void> {
    const page = input.board.page;
    page.multiplayer.disabled = true;
    page.entryNote.textContent = 'Connecting to the workshop…';
    try {
        if (!isSecureContext) {
            throw new Error('Open the workshop over HTTPS to play from another device.');
        }
        const [{ openWorkshop }, { WORKSHOP_ADMISSION_MESSAGES }, { workshopPageReload }] = await Promise.all([
            import('./open-workshop.ts'),
            import('./enter-workshop.ts'),
            import('./workshop-page-reload.ts')
        ]);
        const opened = await openWorkshop({ ...input, pageReload: workshopPageReload });
        if (opened.left !== undefined) {
            showEntryFailure(page, WORKSHOP_ADMISSION_MESSAGES[opened.left]);
        }
    }
    catch (error) {
        showEntryFailure(page, toEntryFailureMessage(toError(error)));
    }
}

function toEntryFailureMessage(error: Error): string {
    if (location.hash !== '' && error instanceof ApiHttpError && SEAT_UNAVAILABLE_STATUSES.includes(error.status)) {
        return 'This workshop is full or the invitation has ended.';
    }
    const rateLimited = readRateLimitedMessage(error);
    if (rateLimited !== undefined) {
        return rateLimited;
    }
    return error.message || 'Could not join the workshop. Try again.';
}

function showEntryFailure(page: BoardPage, message: string): void {
    const invited = location.hash !== '';
    page.leaveRoom.hidden = !invited;
    page.multiplayer.textContent = invited ? 'Join game' : 'Create room';
    page.entryNote.textContent = message;
    page.multiplayer.hidden = false;
    if (!page.workshopEntry.open) {
        page.workshopEntry.showModal();
    }
    page.roomStatus.textContent = message;
    page.multiplayer.disabled = false;
}

async function copyInvitation(page: BoardPage): Promise<void> {
    try {
        await navigator.clipboard.writeText(page.invite.value);
        page.copyInvite.textContent = 'Copied';
    }
    catch {
        page.invite.select();
    }
}
