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
    const invited = new URLSearchParams(location.hash.slice(1)).has('room');
    const localOnly = LOOPBACK_HOSTS.includes(location.hostname);
    if (invited) {
        page.multiplayer.textContent = 'Join shared workshop';
    }
    if (localOnly) {
        offerWifiWorkshop(page, invited);
    }
    page.multiplayer.addEventListener('click', () => void enterSharedWorkshop({ ...input, localOnly }), { signal });
    page.leaveRoom.addEventListener('click', () => location.assign(location.pathname), { signal });
    page.copyInvite.addEventListener('click', () => void copyInvitation(page), { signal });
}

/** On a loopback address other devices cannot reach the room; a configured Wi-Fi origin can host it instead. */
function offerWifiWorkshop(page: BoardPage, invited: boolean): void {
    const origin: unknown = import.meta.env.VITE_DROPWORKS_WIFI_ORIGIN;
    if (typeof origin !== 'string' || origin === '') {
        return;
    }
    page.wifiWorkshop.href = origin;
    page.wifiWorkshop.hidden = false;
    if (!invited) {
        page.roomStatus.textContent = 'Playing with other devices? Start the room on Wi-Fi.';
    }
}

async function enterSharedWorkshop(input: EnterSharedWorkshopInput): Promise<void> {
    const page = input.board.page;
    page.multiplayer.disabled = true;
    page.roomStatus.textContent = 'Connecting to Rallar…';
    try {
        if (!isSecureContext) {
            throw new Error('Open the workshop over HTTPS to play from another device.');
        }
        const [{ openWorkshop }, { WORKSHOP_ADMISSION_MESSAGES }] = await Promise.all([
            import('./open-workshop.ts'),
            import('./enter-workshop.ts')
        ]);
        const opened = await openWorkshop(input);
        if (opened.left !== undefined) {
            showEntryFailure(page, WORKSHOP_ADMISSION_MESSAGES[opened.left]);
        }
    }
    catch (error) {
        showEntryFailure(page, toEntryFailureMessage(error));
    }
}

function toEntryFailureMessage(error: unknown): string {
    if (location.hash !== '' && SEAT_UNAVAILABLE_STATUSES.includes(readErrorStatus(error) ?? 0)) {
        return 'This workshop is full or the invitation has ended.';
    }
    return toError(error).message || 'Could not join the workshop. Try again.';
}

function readErrorStatus(error: unknown): number | undefined {
    return error instanceof Object && 'status' in error && typeof error.status === 'number' ? error.status : undefined;
}

function showEntryFailure(page: BoardPage, message: string): void {
    const invited = location.hash !== '';
    page.leaveRoom.hidden = !invited;
    page.multiplayer.textContent = invited ? 'Join shared workshop' : 'Start shared workshop';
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
