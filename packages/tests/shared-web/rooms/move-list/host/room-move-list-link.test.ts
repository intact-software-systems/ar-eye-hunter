import { RoomMoveListLink, toRoomMoveListRoute } from '@shared-web/browser/rooms/move-list/host/room-move-list-link.ts';
import { describe, expect, it, vi } from 'vitest';

const ROOM = { applicationId: 'club', workspaceId: 'hall', groupId: 'table' };
const FRAME = { kind: 'have', epoch: 1, have: null, asks: false } as const;

function createLink(stateOverRtc: 'transport-accepted' | 'failed' | 'queued', hasDirectWay = true) {
    const sends: string[] = [];
    let arriveOverWs: (message: object) => void = () => {};
    const channel = {
        onRtc: () => () => {},
        onWs: (listener: (payload: object, message: object) => void) => {
            arriveOverWs = (message) => listener(FRAME, message);
            return () => {};
        },
        send: vi.fn(async (_frame: object, { strategy, reliability }: { strategy: string; reliability: string; }) => {
            sends.push(`${strategy} ${reliability}`);
            return { cancel: () => {}, wait: async () => ({ lifecycle: { state: strategy === 'rtc' ? stateOverRtc : 'transport-accepted' } }) };
        })
    };
    const messages = { room: () => channel as never };
    return { link: new RoomMoveListLink(messages, ROOM, () => hasDirectWay), sends, arrive };

    function arrive(reliability: 'fast' | 'best-effort'): void {
        arriveOverWs({
            senderId: 'ben',
            payload: FRAME,
            raw: { targets: { mode: 'unicast', groupRef: ROOM }, delivery: { reliability } }
        });
    }
}

describe('the way of a hosted list’s frame', () => {
    it('is the direct one alone while it is open', async () => {
        const { link, sends } = createLink('transport-accepted');
        link.send(FRAME, { sessionId: 'ben', route: 'direct' });
        await vi.waitFor(() => expect(sends).toEqual(['rtc best-effort']));
    });

    it('is a message the server does not store, at once, when this browser has no direct connection', async () => {
        const { link, sends } = createLink('queued', false);
        link.send(FRAME, { sessionId: 'ben', route: 'direct' });
        await vi.waitFor(() => expect(sends).toEqual(['ws fast']));
    });

    it.each(['failed', 'queued'] as const)('is that one too when the direct way ends the frame as %s', async (state) => {
        const { link, sends } = createLink(state);
        link.send(FRAME, { sessionId: 'ben', route: 'direct' });
        await vi.waitFor(() => expect(sends).toEqual(['rtc best-effort', 'ws fast']));
    });

    it.each(
        [
            { arrived: 'best-effort', hasDirectWay: true, rtc: 'transport-accepted', sent: ['rtc best-effort'] },
            { arrived: 'best-effort', hasDirectWay: true, rtc: 'failed', sent: ['rtc best-effort', 'ws best-effort'] },
            { arrived: 'best-effort', hasDirectWay: false, rtc: 'failed', sent: ['ws best-effort'] },
            { arrived: 'fast', hasDirectWay: true, rtc: 'transport-accepted', sent: ['ws fast'] }
        ] as const
    )('of an answer to a $arrived message is $sent', async ({ arrived, hasDirectWay, rtc, sent }) => {
        const { link, sends, arrive } = createLink(rtc, hasDirectWay);
        link.listen((_frame, from) => link.send(FRAME, from));
        arrive(arrived);
        await vi.waitFor(() => expect(sends).toEqual(sent));
    });

    it('is the stored one only from the third attempt on', () => {
        expect([1, 2, 3, 4].map(toRoomMoveListRoute)).toEqual(['direct', 'server', 'stored', 'stored']);
    });
});
