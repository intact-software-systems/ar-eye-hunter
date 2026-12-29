import { renderSVG } from 'uqr';

import {
    readTemporaryGameLink,
    readTemporaryGameReturn,
    toTemporaryGameLink
} from '@shared-react/temporary-game/temporary-game-link.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { guestRoomProofKey } from '@shared-web/browser/rooms/entry/guest-room-requests.ts';
import { createRoomGuestSecret } from '@shared-web/browser/rooms/entry/redeem-guest-invitation.ts';
import { previewRoomGuestInvitation } from '@shared-web/browser/rooms/entry/temporary-room-creation.ts';
import { readGuestEventAccess } from '@shared-web/browser/rooms/events/guest-event-access.ts';
import { findStateGroup } from '@shared-web/browser/state-read/state-snapshot-http-api.ts';
import {
    enterTemporaryGame,
    type TemporaryGameEntry,
    type TemporaryGameSeat
} from '@shared-web/game/temporary-game-seat.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { hashRoomInvitationSecret } from '@shared/api/room-guests/invitation.ts';

import { requireDemoSeat } from './admission.ts';
import { openMarker, type Point } from './marker.ts';

const scope = { applicationId: 'rallar-controller', workspaceId: 'demo' };
const start = document.querySelector<HTMLButtonElement>('#start')!;
const notice = document.querySelector('#notice')!;
const board = document.querySelector<HTMLElement>('#board')!;
const session = document.querySelector<HTMLElement>('#session')!;
const exit = document.querySelector<HTMLButtonElement>('#exit')!;
const link = document.querySelector('input')!;
const controller = new AbortController();
const { signal } = controller;

function finish(text: string) {
    if (signal.aborted) {
        return;
    }
    controller.abort();
    session.hidden = true;
    start.hidden = true;
    link.value = '';
    document.querySelector('img')!.removeAttribute('src');
    notice.textContent = text;
    void rallar.disconnect();
}

function invite(seat: TemporaryGameSeat) {
    if (!seat.invitationSecret) {
        throw new Error('Missing display invitation');
    }
    link.value = toTemporaryGameLink(location.href, seat.roomRef, { kind: 'join', secret: seat.invitationSecret });
    document.querySelector<HTMLElement>('#invite')!.hidden = false;
    document.querySelector<HTMLButtonElement>('#copy')!.onclick = async () => {
        try {
            await navigator.clipboard.writeText(link.value);
        }
        catch {
            link.select();
        }
    };
    const image = document.querySelector('img')!;
    try {
        image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(renderSVG(link.value, { border: 4 }));
    }
    catch {
        image.hidden = true;
    }
}

let position: Point = { x: 50, y: 50 };
function render(point: Point) {
    position = point;
    const dot = document.querySelector('i')!;
    dot.style.left = point.x + '%';
    dot.style.top = point.y + '%';
    document.querySelector('output')!.textContent = point.x + ', ' + point.y;
}

function controls(move: (point: Point) => void) {
    board.setAttribute('role', 'button');
    board.setAttribute('aria-label', 'Move marker');
    board.tabIndex = 0;
    board.onkeydown = (event) => {
        const { x, y } = position;
        switch (event.key) {
            case 'ArrowRight':
                move({ x: Math.min(100, x + 5), y });
                break;
            case 'ArrowLeft':
                move({ x: Math.max(0, x - 5), y });
                break;
            case 'ArrowDown':
                move({ x, y: Math.min(100, y + 5) });
                break;
            case 'ArrowUp':
                move({ x, y: Math.max(0, y - 5) });
                break;
            default:
                return;
        }
        event.preventDefault();
    };
    board.onpointerdown = board.onpointermove = (event) => {
        if (!event.buttons) {
            return;
        }
        const rect = board.getBoundingClientRect();
        const percent = (part: number) => Math.min(100, Math.max(0, Math.round(part * 100)));
        move({
            x: percent((event.clientX - rect.left) / rect.width),
            y: percent((event.clientY - rect.top) / rect.height)
        });
    };
}

async function run(entry: TemporaryGameEntry) {
    const display = entry.kind === 'host';
    start.hidden = true;
    notice.textContent = 'Connecting…';
    const seat = await enterTemporaryGame(scope, entry, signal);
    signal.throwIfAborted();
    const expires = requireDemoSeat(seat, display ? 'owner' : 'member');
    const expiry = setInterval(() => {
        if (rallar.compareDeadline(expires) === 'at-or-after') {
            finish('Demo ended.');
        }
    }, 1000);
    const stop = rallar.rooms.onPresenceRestore((event) => {
        if (event.status === 'ended' && isSameGroupRef(event.roomRef, seat.roomRef)) {
            finish('Demo ended.');
        }
    });
    signal.addEventListener('abort', () => {
        stop();
        clearInterval(expiry);
    }, { once: true });
    const move = openMarker({ seat, display, render, signal, end: () => finish('Demo ended.') });
    if (!display) {
        history.replaceState('?game=' + encodeURIComponent(seat.roomRef.groupId), '', location.pathname);
        controls(move);
        notice.textContent = 'Drag or use the arrow keys.';
        exit.textContent = 'Leave';
    }
    else {
        invite(seat);
        notice.textContent = 'Share with one controller on this local preview. The room expires after five minutes.';
    }
    session.hidden = false;
    exit.onclick = () => void leave(seat, display);
}

async function leave(seat: TemporaryGameSeat, display: boolean) {
    try {
        if (display) {
            const updated = await rallar.rooms.update({
                roomRef: seat.roomRef,
                guestInvitationVerifier: await hashRoomInvitationSecret(createRoomGuestSecret())
            });
            const phone = updated.members.find((member) => member.role === 'member' && member.status === 'active');
            if (phone) {
                await rallar.rooms.removeMember(seat.roomRef, phone.principalId);
            }
        }
        else {
            await rallar.rooms.leave();
            history.replaceState(null, '', location.pathname);
        }
        finish('Demo ended.');
    }
    catch {
        notice.textContent = 'Unable to close. Try again.';
    }
}

function offer(entry: TemporaryGameEntry, label: string, message: string) {
    signal.throwIfAborted();
    start.textContent = label;
    notice.textContent = message;
    start.hidden = false;
    start.onclick = () => void run(entry).catch(() => finish('Could not open this room.'));
}

async function prepare() {
    const invitation = readTemporaryGameLink(location.href, location.href, scope);
    const navigation = performance.getEntriesByType('navigation')[0];
    const reload = navigation && 'type' in navigation && navigation.type === 'reload';
    const saved = readTemporaryGameReturn(
        {
            search: typeof history.state === 'string' ? history.state : '',
            hash: location.hash
        },
        scope,
        !reload
    );
    if (location.hash || location.search) {
        history.replaceState(null, '', location.pathname);
        if (!invitation) {
            return finish('Invitation unavailable');
        }
    }
    if (location.origin !== 'http://127.0.0.1:5385') {
        return finish('Invitation unavailable');
    }
    const roomRef = invitation?.roomRef ?? saved;
    if (!roomRef) {
        return offer({ kind: 'host', capacity: 2 }, 'Start display', 'Use your phone as a controller.');
    }

    const access = await readGuestEventAccess(guestRoomProofKey(roomRef, location.origin));
    signal.throwIfAborted();
    if (access) {
        const authSession = { ...access, guestRoom: roomRef, username: access.clientId };
        const { group, members } = await findStateGroup(roomRef.groupId, roomRef, { authSession, signal });
        const role = members.find((member) => member.principalId === access.clientId && member.status === 'active')
            ?.role;
        if (role === 'owner') {
            return finish('Open this invitation in a separate browser profile.');
        }
        if (role !== 'member' || !group.expiresAtEpochMs || group.expiresAtEpochMs <= Date.now()) {
            return finish('Invitation unavailable');
        }
        return offer({ kind: 'return', roomRef }, 'Resume controller', 'Return to your controller seat?');
    }
    if (!invitation) {
        return finish('Invitation unavailable');
    }
    const preview = await previewRoomGuestInvitation(roomRef, invitation.secret, signal);
    if (preview.capacity !== 2 || preview.availableSeats !== 1) {
        return finish('Invitation unavailable');
    }
    offer(invitation, 'Join as controller', 'One place available. Join this private room?');
}

window.addEventListener('pagehide', () => finish('Demo ended.'), { once: true });
void prepare().catch(() => finish('Invitation unavailable'));
