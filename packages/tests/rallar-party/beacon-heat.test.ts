// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import {
    afterEach,
    beforeEach,
    expect,
    it,
    vi
} from 'vitest';

import { GameSession } from '@shared-react/temporary-game/temporary-game.tsx';

import {
    beaconScope,
    decodeBeaconView,
    type BeaconView
} from '../../../apps/rallar-party/beacon-protocol.ts';
import { BeaconGame } from '../../../apps/rallar-party/src/beacon-race.tsx';

const roomRef = { ...beaconScope, groupId: 'harbor' };
const seat = { roomRef, sessionId: 'racer', invitationSecret: undefined };
const guest = {
    clientId: 'guest',
    username: 'Guest',
    sessionId: seat.sessionId,
    accessToken: 'proof',
    guestRoom: roomRef,
    issuedAtEpochMs: 0,
    expiresAtEpochMs: 60000
};
const container = document.createElement('div');
const bay = { display: 'bay', reading: 'bay', target: 'bay', accepted: ['bay'], points: 3 };
let root: ReturnType<typeof createRoot>;
let confirmed: number;
let uncertainty: number;

function serverTime() {
    return Date.now() + 5000;
}

function readWindow() {
    return { right: { earliestEpochMs: serverTime() - uncertainty, latestEpochMs: serverTime() } };
}

vi.mock('@shared-web/game/temporary-game-seat.ts', () => ({ enterTemporaryGame: async () => seat }));
vi.mock('@shared-web/browser/rallar.ts', () => ({
    rallar: {
        session: () => guest,
        disconnect: async () => {},
        auth: { onChange: () => () => {} },
        isConnected: () => true,
        compareDeadline: (deadline: number) => serverTime() < deadline ? 'before' : serverTime() - uncertainty >= deadline ? 'at-or-after' : 'uncertain',
        advanced: { middleware: () => ({ serverTime: { readWindow } }) }
    }
}));

function readHeat(): BeaconView {
    const opens = 13000;
    const closes = 33000;
    return {
        course: 'en',
        court: false,
        host: true,
        roster: [],
        alias: 'Alba',
        ready: false,
        canStart: false,
        waiting: false,
        spectator: false,
        invitation: null,
        round: {
            matchId: 'dash',
            position: 1,
            opens,
            closes,
            closed: false,
            final: false,
            standings: [],
            progress: [],
            confirmed,
            words: serverTime() >= opens && serverTime() < closes ? [bay] : []
        }
    };
}

function wait(ms: number) {
    return act(() => vi.advanceTimersByTimeAsync(ms));
}

beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    vi.setSystemTime(5000);
    confirmed = 0;
    uncertainty = 0;
    vi.stubGlobal('fetch', async () => {
        return Response.json({ revision: 1, view: readHeat() });
    });
    document.body.append(container);
    root = createRoot(container);
    const game = createElement(GameSession<BeaconView>, {
        entry: { kind: 'return', roomRef },
        scope: beaconScope,
        capacity: 6,
        hostLabel: 'Host',
        decodeView: decodeBeaconView,
        children: (play) => createElement(BeaconGame, { ...play, language: 'en' })
    });
    await act(async () => root.render(game));
    await wait(0);
});

afterEach(async () => {
    await act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

it('counts down 3, 2, 1 with the calibrated clock, then shows seconds remaining', async () => {
    for (const seconds of [3, 2, 1]) {
        expect(container.textContent).toContain('Get ready · ' + seconds);
        await wait(1000);
    }
    expect(container.querySelector('header b')?.textContent).toBe('20');
    await wait(20000);
    expect(container.textContent).toContain('Time up');
});

it('lets the player summon a keyboard before the opening and keeps it focused without crediting early text', async () => {
    const input = container.querySelector('input');
    expect(input).not.toBeNull();
    expect(document.activeElement).not.toBe(input);
    input!.focus();
    expect(document.activeElement).toBe(input);
    act(() => {
        input!.value = 'bay';
        input!.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: 'bay' }));
    });
    expect(input!.value).toBe('');
    expect(container.textContent).not.toContain('bay');
    await wait(4000);
    expect(document.activeElement).toBe(input);
    expect(container.querySelector('[data-testid="beacon-target"]')?.textContent).toBe('bay');
    expect(container.textContent).toContain('Pending · 0');
});

it('reveals the target at the calibrated opening even between normal feed polls', async () => {
    await wait(3000);
    await wait(0);
    expect(container.querySelector('[data-testid="beacon-target"]')?.textContent).toBe('bay');
});

it('sends a beam when one acknowledgement passes a third window', async () => {
    confirmed = 2;
    await wait(4000);
    expect(container.querySelector('[data-beam=true]')).toBeNull();
    confirmed = 4;
    await wait(1250);
    const beam = container.querySelector('[data-beam=true]');
    expect(beam).not.toBeNull();
    confirmed = 5;
    await wait(1250);
    expect(container.querySelector('[data-beam=true]')).toBe(beam);
    confirmed = 6;
    await wait(1250);
    expect(container.querySelector('[data-beam=true]')).not.toBe(beam);
});

it('keeps focus while a server target arrives within the clock uncertainty window', async () => {
    uncertainty = 1000;
    const input = container.querySelector('input')!;
    input.focus();
    await wait(3750);
    expect(input.disabled).toBe(false);
    expect(container.textContent).not.toContain('bay');
    await wait(250);
    expect(container.textContent).toContain('bay');
    expect(document.activeElement).toBe(input);
});
