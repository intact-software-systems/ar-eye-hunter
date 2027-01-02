import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { vi } from 'vitest';

import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { RemoteClockDeadlineComparison } from '@shared/resilience/remote-clock.ts';

import { beaconScope, type BeaconCourse } from '../../../apps/rallar-party/public-description.ts';
import { BeaconRoom } from '../../../apps/rallar-party/src/beacon-race.tsx';
import { openedAtEpochMs, type RaceList } from './beacon-race-list.ts';

const roomRef = { ...beaconScope, groupId: 'harbor' };
/** The device is five seconds behind the server, so a test that passes used the server's clock. */
const deviceLagMs = 5_000;
type Listener = (value: ApiJsonValue, message: { readonly senderId: string; }) => void;

/** What the page needs of the `rallar` object: the server's clock, the room's sessions and the live messages. */
export class BeaconBrowser {
    uncertaintyMs = 0;
    isConnected = true;
    readonly sent: { readonly value: ApiJsonValue; readonly options: object; readonly atEpochMs: number; }[] = [];
    readonly listeners = new Set<Listener>();
    sessions: readonly { readonly sessionId: string; readonly principalId: string; }[] = [];

    now(): number {
        return Date.now() + deviceLagMs;
    }

    receive(sessionId: string, value: ApiJsonValue): void {
        act(() => this.listeners.forEach((listener) => listener(value, { senderId: sessionId })));
    }

    toRallar() {
        return {
            isConnected: () => this.isConnected,
            compareDeadline: (deadline: number): RemoteClockDeadlineComparison =>
                !this.isConnected
                    ? 'unavailable'
                    : this.now() < deadline
                    ? 'before'
                    : this.now() - this.uncertaintyMs >= deadline
                    ? 'at-or-after'
                    : 'overlaps',
            advanced: {
                middleware: () => ({
                    serverTime: {
                        readWindow: () => ({
                            right: { earliestEpochMs: this.now() - this.uncertaintyMs, latestEpochMs: this.now() }
                        })
                    }
                })
            },
            rooms: { session: () => ({ snapshot: () => ({ activeSessions: this.sessions }) }) },
            messages: {
                room: () => ({
                    onRtc: (listener: Listener) => {
                        this.listeners.add(listener);
                        return () => this.listeners.delete(listener);
                    },
                    send: async (value: ApiJsonValue, options: object) => {
                        this.sent.push({ value, options, atEpochMs: this.now() });
                    }
                })
            }
        };
    }
}

export interface BeaconPageOptions {
    readonly seat: number | null;
    readonly language?: 'en' | 'nb' | 'ja';
    readonly course?: BeaconCourse;
    readonly isCourt?: boolean;
    readonly isWatching?: boolean;
    /** What the page says since its seat ended, for example with the evening. */
    readonly seatEnd?: string;
}

/** One open page of a race, with the list as the test gives it. The page's moves wait for the test's answer. */
export class BeaconPage {
    readonly container = document.createElement('div');
    readonly played: { readonly value: ApiJsonValue; readonly atEpochMs: number; readonly landsAnywhere: boolean; }[] = [];
    /** What the player asked the match for. */
    readonly asked: ('start' | 'play-again')[] = [];
    private readonly root = createRoot(this.container);
    private readonly browser: BeaconBrowser;
    private readonly race: RaceList;
    private readonly options: BeaconPageOptions;
    private view: Partial<RoomMatchView> = {};
    private playerIds: readonly string[];

    constructor(browser: BeaconBrowser, race: RaceList, options: BeaconPageOptions) {
        this.browser = browser;
        this.race = race;
        this.options = options;
        this.playerIds = race.list.seats.map(({ principalId }) => principalId);
        browser.sessions = [
            ...race.list.seats.map(({ principalId }) => ({ principalId, sessionId: principalId + '-session' })),
            { principalId: 'watcher', sessionId: 'watcher-session' }
        ];
        document.body.append(this.container);
        this.show();
    }

    /** The page with the list as it is now, and with this change of what else it knows. */
    show(view: Partial<RoomMatchView> = {}): void {
        this.view = { ...this.view, ...view };
        act(() => this.render());
    }

    showPlayers(...playerIds: readonly string[]): void {
        this.playerIds = playerIds;
        this.show();
    }

    /** The list takes the page's move. */
    accept(): void {
        this.race.add(this.options.seat!, this.browser.now(), this.played.at(-1)!.value);
        this.show({ ownMove: null, refusal: null });
    }

    refuse(refusal: NonNullable<RoomMatchView['refusal']>): void {
        this.show({ ownMove: null, refusal });
    }

    type(text: string): void {
        const input = this.input!;
        act(() => {
            input.value = text;
            input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
        });
    }

    /** Types this many of the shown words. */
    typeWords(count: number): void {
        for (let word = 0; word < count; word += 1) {
            this.type(this.target!);
        }
    }

    get input(): HTMLInputElement | null {
        return this.container.querySelector('input');
    }

    get target(): string | undefined {
        return this.container.querySelector('[data-testid="beacon-target"]')?.textContent ?? undefined;
    }

    get text(): string {
        return this.container.textContent;
    }

    button(name: string): HTMLButtonElement | undefined {
        return [...this.container.querySelectorAll('button')].find(({ textContent }) => textContent === name);
    }

    canPress(name: string): boolean {
        return this.button(name)?.disabled === false;
    }

    press(name: string): void {
        act(() => this.button(name)!.click());
    }

    close(): void {
        act(() => this.root.unmount());
        this.container.remove();
    }

    private send(value: ApiJsonValue, landsAnywhere: boolean): void {
        this.played.push({ value, atEpochMs: this.browser.now(), landsAnywhere });
        this.view = { ...this.view, ownMove: 'sending', refusal: null };
        this.render();
    }

    private render(): void {
        const { seat, language = 'en', course = 'en', isCourt = false, isWatching = false, seatEnd = null } = this.options;
        const { status = 'playing', isConnected = true, ownMove = null } = this.view;
        this.root.render(createElement(BeaconRoom, {
            roomRef,
            course,
            language,
            isCourt,
            ownId: seatEnd ? undefined : isWatching ? 'watcher' : seat === null ? 'late' : 'guest-' + seat,
            view: {
                status,
                isConnected,
                hasRead: true,
                error: null,
                isFull: false,
                presentPlayerIds: this.playerIds,
                isWatching,
                canStart: false,
                canPlay: status === 'playing' && isConnected && seat !== null && ownMove === null,
                canPlayAgain: false,
                list: this.race.list,
                seat,
                moves: [...this.race.moves],
                ownMove,
                refusal: null,
                share: null,
                ...this.view
            },
            play: (value: ApiJsonValue) => this.send(value, false),
            playAnywhere: (value: ApiJsonValue) => this.send(value, true),
            deal: () => {},
            pass: () => {},
            start: () => this.asked.push('start'),
            playAgain: () => this.asked.push('play-again'),
            reconnect: null,
            seatEnd
        }));
    }
}

/** Starts the clock at the moment the race was opened. */
export function startBeaconClock(): void {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    vi.setSystemTime(openedAtEpochMs - deviceLagMs);
    sessionStorage.clear();
}

export function wait(ms: number): Promise<void> {
    return act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
    });
}
