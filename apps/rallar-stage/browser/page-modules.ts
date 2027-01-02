import type { Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const SHARED_WEB = '/@fs' + fileURLToPath(new URL('../../../packages/shared-web/browser', import.meta.url));
/** The first lines of a script in the page: the page's own running modules, as the local page server names them. */
const PAGE_MODULES = `
    const { rallar } = await import('${SHARED_WEB}/rallar.ts');
    const { createRoomGuestSecret, redeemRoomGuestInvitation } =
        await import('${SHARED_WEB}/rooms/entry/redeem-guest-invitation.ts');
    const { SHOW_TOPIC_ID, STAGE_SCOPE, toShowChannel } = await import('/src/show/show-topic.ts');
    const { toGuestMessageChannel } = await import('/src/audience/guest-message.ts');
    const fields = new URLSearchParams(location.hash.slice(1));
`;

interface SendOutcome {
    readonly state: string;
    readonly reason: string | undefined;
}

/** What a guest could do from the browser's console: send a show state of its own. */
export function sendForgedShow(guest: Page, line: string): Promise<SendOutcome> {
    return runInPage(
        guest,
        `
        const channel = rallar.messages.room(toShowChannel({ ...STAGE_SCOPE, groupId: fields.get('room') }));
        const show = { revision: 999, phase: 'live', showName: 'Forged', scene: { kind: 'line', line: values.line },
            invitationSecret: createRoomGuestSecret() };
        const sent = await channel.send(show, { strategy: 'rtc-with-ws-fallback' });
        const { lifecycle } = await sent.wait({ timeoutMs: 5000 });
        return { state: lifecycle.state, reason: lifecycle.evidence.failure?.reason };`,
        { line }
    );
}

interface SentGuestLine {
    readonly turnId: number;
    readonly text: string;
    /** The one route that it takes. */
    readonly carrier: 'ws' | 'rtc';
}

/**
 * A line for a turn on stage, past all rules of the page that sends it. Just after somebody joined, the devices can
 * be without a route between them for a moment; the line waits for one, because it may take no other carrier.
 */
export function sendGuestLine(guest: Page, { turnId, text, carrier }: SentGuestLine): Promise<SendOutcome> {
    return runInPage(
        guest,
        `
        const channel = rallar.messages.room(toShowChannel({ ...STAGE_SCOPE, groupId: fields.get('room') }));
        const message = { turnId: values.turnId, line: { order: Date.now(), text: values.text } };
        const giveUpAt = Date.now() + 10000;
        while (true) {
            const sent = await channel.send(message, { strategy: values.carrier });
            const { lifecycle } = await sent.wait({ timeoutMs: 10000 });
            const reason = lifecycle.evidence.failure?.reason;
            if (reason !== 'no-route' || Date.now() > giveUpAt) {
                return { state: lifecycle.state, reason };
            }
            await new Promise((resolve) => setTimeout(resolve, 200));
        }`,
        { turnId, text, carrier }
    );
}

/** What the page knows of its own rights on the show. */
export function readRole(guest: Page): Promise<string> {
    return runInPage(
        guest,
        `
        const room = rallar.rooms.session({ ...STAGE_SCOPE, groupId: fields.get('room') });
        return room.topicRole(SHOW_TOPIC_ID);`,
        {}
    );
}

/** A host's page that gave a guest the right to send by mistake. */
export function letSend(host: Page, roomId: string, guestName: string): Promise<void> {
    return runInPage(
        host,
        `
        const room = { ...STAGE_SCOPE, groupId: values.roomId };
        const { members } = rallar.rooms.session(room).snapshot();
        const { principalId } = members.find(({ guestLease }) => guestLease?.displayName === values.guestName);
        await rallar.rooms.grantTopic({ room, principalId }, SHOW_TOPIC_ID, { publish: true, subscribe: false });`,
        { roomId, guestName }
    );
}

/** The guest's last vote to the host for a second time, as a new message of the platform. */
export function repeatToHost(guest: Page): Promise<void> {
    return runInPage(
        guest,
        `
        const roomRef = { ...STAGE_SCOPE, groupId: fields.get('room') };
        const { group, activeSessions } = rallar.rooms.session(roomRef).snapshot();
        const hosts = activeSessions.filter(({ principalId }) => principalId === group.ownerPrincipalId);
        const message = JSON.parse(sessionStorage.getItem('rallar-stage.to-host.' + roomRef.groupId))
            .messages.findLast(({ kind }) => kind === 'vote');
        const sent = await rallar.messages.room(toGuestMessageChannel(roomRef))
            .sendWs(message, { recipientPeerIds: hosts.map(({ sessionId }) => sessionId) });
        const { lifecycle } = await sent.wait({ timeoutMs: 5000 });
        if (lifecycle.state !== 'acknowledged') throw new Error('The repeat ended ' + lifecycle.state);`,
        {}
    );
}

/** Takes seats with the invitation of the page's address, as that many phones would. */
export function takeSeats(page: Page, seatCount: number): Promise<void> {
    return runInPage(
        page,
        `
        for (let seat = 1; seat <= values.seatCount; seat += 1) {
            await redeemRoomGuestInvitation({ ...STAGE_SCOPE, groupId: fields.get('room') }, {
                invitationSecret: fields.get('invite'),
                guestSecret: createRoomGuestSecret(),
                displayName: 'Guest ' + seat
            }, { requestId: crypto.randomUUID(), signal: AbortSignal.timeout(20000) });
        }`,
        { seatCount }
    );
}

/** As the host's other device would: the room holds one invitation, so the page's own one ends. */
export function replaceInvitationElsewhere(host: Page, roomId: string): Promise<void> {
    return runInPage(
        host,
        `
        const roomRef = { ...STAGE_SCOPE, groupId: values.roomId };
        await rallar.rooms.update({ roomRef, guestInvitationVerifier: createRoomGuestSecret() });`,
        { roomId }
    );
}

type PageValues = Readonly<Record<string, string | number>>;

/** The `values` travel beside the script and never become part of the code. */
async function runInPage<T>(page: Page, script: string, values: PageValues): Promise<T> {
    const run = await page.evaluateHandle<(values: PageValues) => Promise<T>>(
        `async (values) => {${PAGE_MODULES}${script}}`
    );
    return await run.evaluate((run, values) => run(values), values);
}
