import { rallar } from '@shared-web/browser/rallar.ts';
import { RoomConnection } from '@shared-web/browser/rooms/connection/room-connection.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

import { SAVE_TOWN_OFFER } from '../match/presentation/town-match-hud.ts';
import type { TownMatchResult } from '../match/town-match.ts';
import { townPageReload } from '../town-page-reload.ts';
import { TownConnectionNotice } from './connection/town-connection-notice.ts';
import { GuestConnectionDiagnostics } from './guest-connection-diagnostics.ts';
import { forgetGuestVisit, type AdmittedGuestVisit } from './guest-visit.ts';
import { OnlineMatch } from './online-match.ts';
import { TemporaryTownManagement } from './temporary-town-management.ts';
import { GRUMPY_TOWN_SCOPE, townApiBaseUrl, townGroupPresence } from './town-server.ts';
import './online.css';

interface OpenGuestMatchInput {
    readonly root: HTMLElement;
    readonly visit: AdmittedGuestVisit;
    readonly snapshot: GroupSnapshot;
    readonly pageSignal: AbortSignal;
}

/**
 * The guest's session enters the tab as the tab's own login, through the facade, which keeps it in memory beside a
 * stored account; a bare write of the stored session would read as another tab's and stop the tab (D1135).
 */
export async function openGuestMatch({ root, visit, snapshot, pageSignal }: OpenGuestMatchInput): Promise<void> {
    const roomRef = { ...GRUMPY_TOWN_SCOPE, groupId: visit.room };
    await rallar.auth.activateGuest({ room: roomRef, access: visit.access, username: visit.nickname });
    if (pageSignal.aborted) {
        return;
    }
    const lifetime = new AbortController();
    const signal = AbortSignal.any([pageSignal, lifetime.signal]);
    root.innerHTML = `<main class="online"><header><h1>Your town lobby</h1><a>Play solo</a></header>
        <p id="town-name"></p><div id="lobby-sharing"><div id="sharing"></div></div><p>You are <output aria-label="Your nickname"></output>.</p>
        <p id="guest-connection" role="status">Connecting to the match…</p><div id="match-controls"></div></main>
        <button id="manage-town" type="button" hidden>Manage town</button>
        <dialog id="town-management" aria-label="Manage town"><form method="dialog"><button>Back to match</button></form></dialog>`;
    const status = root.querySelector<HTMLElement>('#guest-connection')!;
    root.querySelector('a')!.href = import.meta.env.BASE_URL;
    root.querySelector('output')!.value = visit.nickname;
    const management = new TemporaryTownManagement({
        root: root.querySelector<HTMLElement>('#sharing')!,
        opener: root.querySelector<HTMLButtonElement>('#manage-town')!,
        dialog: root.querySelector<HTMLDialogElement>('#town-management')!,
        browser: rallar,
        visit,
        signal
    }, snapshot);
    const occupants = root.querySelector<HTMLElement>('#town-name')!;
    const renderOccupants = (room: GroupSnapshot) => {
        const count = room.members.filter((member) => member.status === 'active').length;
        occupants.textContent = `${room.group.displayName} · ${count} ${count === 1 ? 'player' : 'players'}`;
    };
    renderOccupants(snapshot);
    const leave = () => location.assign(import.meta.env.BASE_URL);
    const diagnostics = new URLSearchParams(location.search).get('diagnostics') === '1'
        ? new GuestConnectionDiagnostics(root, signal)
        : undefined;
    const match = new OnlineMatch({
        root,
        browser: rallar,
        selectedTown: () => rallar.rooms.selected(),
        pageReload: townPageReload,
        onLeave: leave,
        onSolo: leave,
        diagnostics
    });
    const unsubscribe = rallar.rooms.onChange((state) => {
        if (state.currentRoom?.group.groupId === visit.room) {
            renderOccupants(state.currentRoom);
            management.observe(state.currentRoom);
        }
        match.reconcile();
    });
    const stopSocket = rallar.ws.onLifecycle((event) => {
        if (event.kind === 'close') {
            diagnostics?.closed(event.code);
        }
    }, { emitCurrent: false });
    const connectionNotice = new TownConnectionNotice(root, () => connection.reconnect());
    const connection = new RoomConnection({
        ws: rallar.ws,
        signal,
        enterRoom: enterTown,
        changed: (state) => {
            if (state.kind !== 'steady') {
                status.textContent = '';
            }
            connectionNotice.show(state);
        }
    });
    const stopAuth = rallar.auth.onChange((state) => {
        if (!state.authenticated && (state.reason === 'expired' || state.reason === 'unauthorized')) {
            endAccess();
        }
    }, { emitCurrent: false });
    signal.addEventListener('abort', () => {
        unsubscribe();
        stopSocket();
        stopAuth();
        match.stop();
        void closeGuestSession(lifetime.signal.aborted);
    }, { once: true });
    connection.enter();

    function endAccess(): void {
        if (signal.aborted) {
            return;
        }
        const results = match.lastConfirmedResults;
        lifetime.abort();
        void forgetGuestVisit(visit.room).catch(() => {
            root.querySelector('[role=alert]')!.textContent +=
                ' Clear site data to remove the saved visit from this device.';
        });
        renderEndedAccess(root, results ?? []);
        diagnostics?.show(root.querySelector('main'));
    }

    async function enterTown(attempt: AbortSignal): Promise<void> {
        await rallar.setup({
            apiBaseUrl: townApiBaseUrl,
            ...GRUMPY_TOWN_SCOPE,
            groupPresence: townGroupPresence,
            start: { connect: true, refreshRooms: false, refreshPeople: false, signal: attempt }
        });
        await rallar.rooms.join(roomRef, { presenceOnly: true, signal: attempt });
        attempt.throwIfAborted();
        status.textContent = '';
        match.reconcile();
    }
}

function renderEndedAccess(root: HTMLElement, results: readonly TownMatchResult[]): void {
    root.innerHTML =
        `<main class="loading"><h1></h1><ul></ul><p role="alert">Guest access has ended. Ask the owner for a fresh invitation.</p><a>Play solo</a>${
            results.length > 0 ? SAVE_TOWN_OFFER : ''
        }</main>`;
    root.querySelector('h1')!.textContent = results.length > 0 ? 'Round complete' : 'Town invitation';
    root.querySelector('a')!.href = import.meta.env.BASE_URL;
    const scores = root.querySelector('ul')!;
    for (const result of results) {
        const row = document.createElement('li');
        row.textContent = `${result.displayName}: ${result.score}${result.qualified ? ' — WINNER!' : ''}`;
        scores.append(row);
    }
}

/** A leaving page keeps its guest session, whose rows a reload resumes; ended access ends the session here. */
async function closeGuestSession(accessEnded: boolean): Promise<void> {
    try {
        if (accessEnded) {
            await rallar.auth.endLocalSession();
        }
        else {
            await rallar.disconnect();
        }
    }
    catch (error) {
        console.warn('Guest session cleanup incomplete:', error instanceof Error ? error.message : 'Reload to retry.');
    }
}
