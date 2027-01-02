// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';

import { StageTurn } from '../../../apps/rallar-stage/src/follow/stage-turn.ts';
import type { GuestScene, Scene } from '../../../apps/rallar-stage/src/show/scene.ts';

const turn: GuestScene = { kind: 'guest', turnId: 2, principalId: 'maja', name: 'Maja', line: null };
const nextTurn: Scene = { ...turn, turnId: 7 };
const jonasOnStage: Scene = { ...turn, principalId: 'jonas', name: 'Jonas' };

beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] }));
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    sessionStorage.clear();
});

function openPhone() {
    const sent: object[] = [];
    const phone = new StageTurn({
        channel: { send: async (message: object) => void sent.push(message) } as object as StageTurn.Input['channel'],
        roomId: 'show-room',
        principalId: 'maja',
        changed: () => {}
    });
    onTestFinished(() => phone.stop());
    return { phone, sent };
}

it('is ready once the page has the right, and stays so while the page is away for a moment', () => {
    const { phone } = openPhone();
    phone.follow({ scene: turn, canSend: false });
    expect(phone.getState()).toMatchObject({ isReady: false });
    phone.follow({ scene: turn, canSend: true });
    phone.follow({ scene: turn, canSend: false });
    expect(phone.getState()).toMatchObject({ isReady: true });
    phone.follow({ scene: nextTurn, canSend: false });
    expect(phone.getState()).toMatchObject({ isReady: false });
});

it('sends a line again every five seconds until the show from the host has it', async () => {
    const { phone, sent } = openPhone();
    phone.follow({ scene: turn, canSend: true });
    phone.write('Hello!');
    phone.say('Hello!');
    const { line } = phone.getState()!;
    expect(phone.getState()).toMatchObject({ draft: '', line: { text: 'Hello!' }, isLineShown: false });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent).toEqual([1, 2, 3].map(() => ({ turnId: 2, line })));

    phone.follow({ scene: { ...turn, line }, canSend: true });
    expect(phone.getState()).toMatchObject({ isLineShown: true });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toHaveLength(3);
});

it('sends a line at once when the page is back', async () => {
    const { phone, sent } = openPhone();
    phone.follow({ scene: turn, canSend: true });
    phone.follow({ scene: turn, canSend: false });
    phone.say('Hello!');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toEqual([]);
    phone.follow({ scene: turn, canSend: true });
    expect(sent).toHaveLength(1);
});

it('sends nothing of a turn that has ended', async () => {
    const { phone, sent } = openPhone();
    phone.follow({ scene: turn, canSend: true });
    phone.say('Hello!');
    phone.follow({ scene: { kind: 'line', line: '' }, canSend: true });
    expect(phone.getState()).toBeUndefined();
    phone.follow({ scene: nextTurn, canSend: true });
    expect(phone.getState()).toMatchObject({ draft: '', line: null });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toHaveLength(1);
});

it('is not the turn of another guest', () => {
    const { phone } = openPhone();
    phone.follow({ scene: jonasOnStage, canSend: false });
    expect(phone.getState()).toBeUndefined();
});

it('goes on after a reload with the line and what was half written', () => {
    const before = openPhone();
    before.phone.follow({ scene: turn, canSend: true });
    before.phone.say('Hello!');
    before.phone.write('And now');
    before.phone.stop();
    const after = openPhone();
    after.phone.follow({ scene: undefined, canSend: true });
    after.phone.follow({ scene: turn, canSend: true });
    expect(after.phone.getState()).toEqual(before.phone.getState());
    expect(after.sent).toEqual(before.sent);
});

it('numbers a line above the one in the show, also when the clock of the phone was set back', () => {
    const { phone } = openPhone();
    const order = Date.now() + 3_600_000;
    phone.follow({ scene: { ...turn, line: { order, text: 'From another tab' } }, canSend: true });
    phone.say('Hello!');
    phone.say('Again!');
    expect(phone.getState()).toMatchObject({ line: { order: order + 2, text: 'Again!' }, isLineShown: false });
});
