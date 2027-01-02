import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { vi } from 'vitest';

import type { RoomMatchRules } from '@shared-web/browser/rooms/move-list/match/room-match-state.ts';
import type { RallarRoomMatch } from '@shared-web/browser/rooms/move-list/rallar-room-match.ts';

import { triviaRulesId } from '../../../apps/rallar-party/public-description.ts';
import { computeTriviaRanks } from '../../../apps/rallar-party/src/replay-trivia.ts';
import { TriviaRoom } from '../../../apps/rallar-party/src/trivia-room.tsx';
import { createWatchedRoom, SimulatedCourt } from '../shared-web/rooms/move-list/match/simulated-match-list.ts';

export const privateRules: Partial<RoomMatchRules> = {
    matchId: null,
    rulesId: triviaRulesId,
    minimumPlayers: 2,
    computeRanks: computeTriviaRanks
};
export const watcher = 'eve';

interface TriviaPageOptions {
    readonly rules?: Partial<RoomMatchRules>;
    /** What the page says once its seat ended. */
    readonly seatEnd?: string;
}

/** One player's or watcher's open page of a room on the simulated server. */
export class TriviaPage {
    readonly container = document.createElement('div');
    private readonly root = createRoot(this.container);
    private readonly room: SimulatedCourt;
    private readonly name: string;
    private readonly match: RallarRoomMatch;
    private readonly isCourt: boolean;
    private readonly seatEnd: string | null;

    constructor(room: SimulatedCourt, name: string, { rules, seatEnd }: TriviaPageOptions = {}) {
        const opened = { ...privateRules, ...rules };
        this.room = room;
        this.name = name;
        this.isCourt = opened.matchId !== null;
        this.seatEnd = seatEnd ?? null;
        this.match = room.open(name, opened).match;
        document.body.append(this.container);
        this.match.onChange(() => this.show());
        this.show();
    }

    get text(): string {
        return this.container.textContent;
    }

    get playerNames(): readonly string[] {
        return [...this.container.querySelectorAll('ul li')].map(({ textContent }) => textContent);
    }

    canPress(name: string): boolean {
        return this.button(name)?.disabled === false;
    }

    has(name: string): boolean {
        return this.button(name) !== undefined;
    }

    press(name: string): void {
        act(() => this.button(name)!.click());
    }

    /** Whether the page shows choices that the player can pick. */
    get canAnswer(): boolean {
        return this.container.querySelector('fieldset:not(:disabled) input[type=radio]') !== null;
    }

    /** The choice that is ticked, whether it was sent or not. */
    get ticked(): string | undefined {
        return [...this.container.querySelectorAll('input')].find(({ checked }) => checked)?.closest('label')!.textContent.trim();
    }

    choose(choice: string): void {
        const label = [...this.container.querySelectorAll('label')].find(({ textContent }) => textContent.includes(choice))!;
        act(() => label.querySelector('input')!.click());
    }

    answer(choice: string): void {
        this.choose(choice);
        this.press('Confirm answer');
    }

    close(): void {
        act(() => this.root.unmount());
        this.container.remove();
        this.room.close(this.name);
    }

    private button(name: string): HTMLButtonElement | undefined {
        return [...this.container.querySelectorAll('button')].find(({ textContent }) => textContent === name);
    }

    private show(): void {
        const { match } = this;
        act(() =>
            this.root.render(createElement(TriviaRoom, {
                view: match.getView(),
                start: () => match.start(),
                play: (value, proof) => match.play(value, proof),
                playAnywhere: (value) => match.playAnywhere(value),
                deal: (deal) => match.deal(deal),
                pass: (deal, values) => match.pass(deal, values),
                playAgain: () => match.playAgain(),
                reconnect: null,
                seatEnd: this.seatEnd,
                isCourt: this.isCourt,
                people: {
                    playerIds: this.room.snapshot.activeSessions.map(({ principalId }) => principalId).filter((id) => id !== watcher),
                    isWatching: this.name === watcher
                }
            }))
        );
    }
}

/** A private room with six places, these players and a watcher. */
export function createTriviaRoom(...players: readonly string[]): SimulatedCourt {
    return new SimulatedCourt(createWatchedRoom(players, 6));
}

/** What the page reads of the `rallar` object: the connection and the clock of the room's server, as far as the page knows it. */
export function createServerClock(room: () => SimulatedCourt, behindMs = 0) {
    const now = () => room().timers.nowMs() - behindMs;
    return {
        isConnected: () => [...room().pages.values()].every(({ isSocketOpen }) => isSocketOpen),
        compareDeadline: (deadline: number) => now() < deadline ? 'before' : 'at-or-after',
        advanced: { middleware: () => ({ serverTime: { readWindow: () => ({ right: { latestEpochMs: now() } }) } }) }
    };
}

/** Moves the page's own timers, while the room keeps its clock. The device's date stays wrong all the time. */
export function startPageTimers(): void {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
}

export async function wait(room: SimulatedCourt, ms: number): Promise<void> {
    for (let left = ms; left > 0; left -= 100) {
        await act(async () => {
            await room.advance(Math.min(left, 100));
            await vi.advanceTimersByTimeAsync(Math.min(left, 100));
        });
    }
}
