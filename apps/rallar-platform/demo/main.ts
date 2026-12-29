import { readTemporaryGameLink, toTemporaryGameLink } from '@shared-react/temporary-game/temporary-game-link.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { guestRoomProofKey } from '@shared-web/browser/rooms/entry/guest-room-requests.ts';
import { createRoomGuestSecret } from '@shared-web/browser/rooms/entry/redeem-guest-invitation.ts';
import { previewRoomGuestInvitation } from '@shared-web/browser/rooms/entry/temporary-room-creation.ts';
import { readGuestEventAccess } from '@shared-web/browser/rooms/events/guest-event-access.ts';
import { enterTemporaryGame, type TemporaryGameSeat } from '@shared-web/game/temporary-game-seat.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { hashRoomInvitationSecret } from '@shared/api/room-guests/invitation.ts';
import { renderSVG } from 'uqr';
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
const invitation = readTemporaryGameLink(location.href, location.href, scope);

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
        if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
            return;
        }
        event.preventDefault();
        move({
            x: event.key === 'ArrowRight' ? Math.min(100, x + 5) : event.key === 'ArrowLeft' ? Math.max(0, x - 5) : x,
            y: event.key === 'ArrowDown' ? Math.min(100, y + 5) : event.key === 'ArrowUp' ? Math.max(0, y - 5) : y
        });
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

async function run() {
    start.hidden = true;
    notice.textContent = 'Connecting…';
    const seat = await enterTemporaryGame(scope, invitation ?? { kind: 'host', capacity: 2 }, signal);
    signal.throwIfAborted();
    const expires = requireDemoSeat(seat, invitation ? 'member' : 'owner');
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
    const move = openMarker({ seat, display: !invitation, render, signal, end: () => finish('Demo ended.') });
    if (invitation) {
        controls(move);
        notice.textContent = 'Drag or use the arrow keys.';
        exit.textContent = 'Leave';
    }
    else {
        invite(seat);
        notice.textContent = 'Share with one controller on this local preview. The room expires after five minutes.';
    }
    session.hidden = false;
    exit.onclick = async () => {
        try {
            if (invitation) {
                await rallar.rooms.leave();
            }
            else {
                const updated = await rallar.rooms.update({
                    roomRef: seat.roomRef,
                    guestInvitationVerifier: await hashRoomInvitationSecret(createRoomGuestSecret())
                });
                const phone = updated.members.find((member) => member.role === 'member' && member.status === 'active');
                if (phone) {
                    await rallar.rooms.removeMember(seat.roomRef, phone.principalId);
                }
            }
            finish('Demo ended.');
        }
        catch {
            notice.textContent = 'Unable to close. Try again.';
        }
    };
}

async function prepare() {
    if (location.origin !== 'http://127.0.0.1:5385') {
        throw new Error('Unavailable');
    }
    if (location.hash) {
        history.replaceState(null, '', location.pathname);
        if (invitation?.kind !== 'join') {
            throw new Error('Unavailable');
        }
        if (await readGuestEventAccess(guestRoomProofKey(invitation.roomRef, location.origin))) {
            notice.textContent = 'Open this invitation in a separate browser profile.';
            return;
        }
        const preview = await previewRoomGuestInvitation(invitation.roomRef, invitation.secret, signal);
        signal.throwIfAborted();
        if (preview.capacity !== 2 || preview.availableSeats !== 1) {
            throw new Error('Full');
        }
        start.textContent = 'Join as controller';
    }
    notice.textContent = invitation
        ? 'One place available. Join this private room?'
        : 'Use your phone as a controller.';
    start.hidden = false;
    start.onclick = () => void run().catch(() => finish('Could not open this room.'));
}
window.addEventListener('pagehide', () => finish('Demo ended.'), { once: true });
void prepare().catch(() => finish('Invitation unavailable'));
