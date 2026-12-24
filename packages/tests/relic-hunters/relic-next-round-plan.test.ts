// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import {
    applyRelicCommand,
    createRelicGame,
    RELIC_LATE_PLAN_MS,
    RELIC_PROTOCOL_VERSION,
    toPublicRelicSnapshot,
    toRelicPlannedRound,
    type RelicActionInput,
    type RelicGameState
} from '@relic-hunters/mod.ts';
import { RelicRoundPlan } from '../../../apps/relic-hunters-v1/src/game/hud/relic-plan.tsx';
import type { RelicHuntersRuntime } from '../../../apps/relic-hunters-v1/src/game/relic-hunters-runtime.ts';
import type { RelicCommandDraft } from '../../../apps/relic-hunters-v1/src/game/runtime/relic-command-draft.ts';
import type { RelicCommandResult } from '../../../apps/relic-hunters-v1/src/game/to-relic-command-phase.ts';
import type { RelicPreferences } from '../../../apps/relic-hunters-v1/src/game/use-relic-preferences.ts';
import { useRelicTurn } from '../../../apps/relic-hunters-v1/src/game/use-relic-turn.ts';
import { compareTestDeadline } from '../shared-web/compare-test-deadline.ts';
import { requireRelicCommandApplied } from './require-relic-command-applied.ts';

const SEARCH = { kind: 'search' } as const;
const ROUND_CLOCK_INTERVAL_MS = 250;
const STEAL_FROM_BOB = { kind: 'steal', targetPlayerId: 'bob' } as const;
const MOVE_TO_HALLWAY = { kind: 'move', targetRoomId: 'hallway' } as const;

describe('The plan the page shows and sends', () => {
    // Alice plans last, so the round ends at once and the page never sees her plan locked.
    it.each(['accepted', 'refused', 'failed', 'interrupted'] as const)(
        'is a search after a steal that ended the round and whose answer was %s',
        async (answer) => {
            const expedition = await openExpedition();
            expedition.answerWith(answer);
            await expedition.planElsewhere('bob', SEARCH);
            await expedition.press(/^Steal/);
            await expedition.press(/^Submit Plan/);
            expect(expedition.sent).toEqual([[1, STEAL_FROM_BOB, 'taken']]);

            await expedition.continueReview();
            expect(expedition.selected()).toBe('Search');
            await expedition.endRoundTime();
            expect(expedition.sent).toEqual([[1, STEAL_FROM_BOB, 'taken'], [2, SEARCH, 'taken']]);
            expect(expedition.selected()).toBe('Search');
        }
    );

    it('is a search after a move the page sent at the end of its round', async () => {
        const expedition = await openExpedition();
        await expedition.press(/^Move/);
        await expedition.endRoundTime();
        await expedition.finishRound();

        expect(expedition.selected()).toBe('Search');
        await expedition.endRoundTime();
        expect(expedition.sent).toEqual([[1, MOVE_TO_HALLWAY, 'taken'], [2, SEARCH, 'taken']]);
    });

    it('is a search after another tab of the hunter planned the round', async () => {
        const expedition = await openExpedition();
        await expedition.press(/^Steal/);
        await expedition.planElsewhere('alice', SEARCH);
        await expedition.finishRound();

        expect(expedition.selected()).toBe('Search');
    });

    it('is a search when the hunter chose another action while the plan was locked', async () => {
        const expedition = await openExpedition();
        await expedition.press(/^Submit Plan/);
        await expedition.press(/^Steal/);
        await expedition.finishRound();

        expect(expedition.selected()).toBe('Search');
    });

    it('is the choice that was never sent, while it is possible', async () => {
        const expedition = await openExpedition();
        await expedition.press(/^Move/);
        await expedition.press(/^Storage/);
        expect(expedition.sceneObjective()).toBe('Move to Storage');
        await expedition.missRound(SEARCH);

        expect(expedition.selected()).toBe('Move to Storage');
        expect(expedition.sceneObjective()).not.toBe('Move to Storage');
        await expedition.endRoundTime();
        expect(expedition.sent).toEqual([[2, { kind: 'move', targetRoomId: 'storage' }, 'taken']]);
    });

    it('is a search when the hunter to steal from has left the room', async () => {
        const expedition = await openExpedition();
        await expedition.press(/^Steal/);
        expect(expedition.selected()).toBe('Steal from Bob');
        await expedition.missRound(MOVE_TO_HALLWAY);

        expect(expedition.selected()).toBe('Search');
        await expedition.endRoundTime();
        expect(expedition.sent).toEqual([[2, SEARCH, 'taken']]);
    });

    it('is a search after a plan that came too late for its round', async () => {
        const expedition = await openExpedition();
        await expedition.press(/^Move/);
        await expedition.pressAfterTheRoundEnded(/^Submit Plan/);

        expect(expedition.sent).toEqual([[1, MOVE_TO_HALLWAY, 'refused']]);
        expect(expedition.selected()).toBe('Search');
    });

    it('is still the same choice in the round whose plan did not arrive, and goes out again', async () => {
        const expedition = await openExpedition();
        expedition.loseSends();
        await expedition.press(/^Move/);
        await expedition.press(/^Submit Plan/);
        expect(expedition.selected()).toBe('Move to Hallway');

        await expedition.endRoundTime();
        expect(expedition.sent).toEqual([[1, MOVE_TO_HALLWAY, 'lost'], [1, MOVE_TO_HALLWAY, 'lost']]);
    });

    it('is a search in a new expedition, whatever was chosen in the last one', async () => {
        const expedition = await openExpedition();
        await expedition.press(/^Move/);
        await expedition.restart();

        expect(expedition.selected()).toBe('Search');
    });

    it('is the choice made after a plan that did not arrive, and sent no more', async () => {
        const expedition = await openExpedition();
        expedition.loseSends();
        await expedition.press(/^Submit Plan/);
        await expedition.press(/^Move/);
        await expedition.missRound(SEARCH);

        expect(expedition.sent).toEqual([[1, SEARCH, 'lost']]);
        expect(expedition.selected()).toBe('Move to Hallway');
    });

    it('is the new choice, although the answer to the last plan is still to come', async () => {
        const expedition = await openExpedition();
        const answer = Promise.withResolvers<RelicCommandResult>();
        expedition.answerWith(answer.promise);
        await expedition.press(/^Submit Plan/);
        await expedition.finishRound();
        await expedition.press(/^Move/);
        await act(async () => answer.resolve('accepted'));

        expect(expedition.selected()).toBe('Move to Hallway');
    });

    it.each([
        ['its button', async (expedition: Expedition) => await expedition.press(/^Escape/)],
        ['its key', async (expedition: Expedition) => await expedition.pressKey('4')]
    ])('is still the earlier choice after %s asked for an action that is not possible', async (_case, askForEscape) => {
        const expedition = await openExpedition();
        await expedition.press(/^Move/);
        await expedition.press(/^Storage/);
        await askForEscape(expedition);

        expect(expedition.selected()).toBe('Move to Storage');
        await expedition.press(/^Submit Plan/);
        expect(expedition.sent).toEqual([[1, { kind: 'move', targetRoomId: 'storage' }, 'taken']]);
    });
});

type RelicPlayDraft = Exclude<RelicCommandDraft, { kind: 'reset-expedition'; }>;

/** Alice's round plan, with the game's rules as its server. Bob is Keeper and has no page here. */
class Expedition {
    public readonly sent: [round: number, action: RelicActionInput, outcome: 'taken' | 'refused' | 'lost'][] = [];
    private readonly container = document.createElement('div');
    private readonly root = createRoot(this.container);
    private nowEpochMs = 1_000;
    private state: RelicGameState = createRelicGame('room-1', 'room-1', this.nowEpochMs);
    private canCommand = true;
    private losesSends = false;
    private answer: RelicCommandResult | Promise<RelicCommandResult> = 'accepted';

    public async open(): Promise<void> {
        this.take('bob', { kind: 'join-expedition' });
        this.take('alice', { kind: 'join-expedition' });
        this.take('bob', { kind: 'start-expedition' });
        await this.show();
    }

    public async restart(): Promise<void> {
        this.nowEpochMs += 1;
        this.state = createRelicGame('room-1', 'room-1', this.nowEpochMs);
        await this.open();
    }

    public async close(): Promise<void> {
        await act(async () => this.root.unmount());
    }

    /** What the page hears about a plan the game takes. */
    public answerWith(answer: RelicCommandResult | Promise<RelicCommandResult>): void {
        this.answer = answer;
    }

    /** The page's plans no longer reach the game. */
    public loseSends(): void {
        this.losesSends = true;
    }

    public async pressKey(key: string): Promise<void> {
        await act(async () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
        await this.show();
    }

    public async press(name: RegExp): Promise<void> {
        const button = [...this.container.querySelectorAll('button')].find(({ textContent }) => name.test(textContent));
        if (!button || button.disabled) {
            throw new Error(`Expected an enabled button ${name}`);
        }
        await act(async () => button.click());
        await this.show();
    }

    /** The action and target the page shows as selected. */
    public selected(): string {
        const [kind, target] = ['.action-picker', '.target-choice-grid'].map((panel) => this.container.querySelector(`${panel} [aria-pressed="true"]`));
        const action = kind?.firstElementChild?.firstChild?.textContent;
        const name = target?.querySelector('.target-option-title')?.textContent;
        return name === undefined ? `${action}` : `${action} ${action === 'Move' ? 'to' : 'from'} ${name}`;
    }

    public sceneObjective(): string | undefined {
        return this.container.querySelector('output')?.textContent;
    }

    public async planElsewhere(senderId: string, action: RelicActionInput): Promise<void> {
        this.take(senderId, { kind: 'submit-action', action, ...toRelicPlannedRound(this.state) });
        await this.show();
    }

    public async endRoundTime(): Promise<void> {
        await act(async () => vi.advanceTimersByTime(this.state.roundTimeLimitMs));
        this.nowEpochMs += this.state.roundTimeLimitMs;
        await act(async () => vi.advanceTimersByTime(ROUND_CLOCK_INTERVAL_MS));
        await this.show();
    }

    /** Bob plans last, and the next round begins. */
    public async finishRound(): Promise<void> {
        await this.planElsewhere('bob', SEARCH);
        await this.continueReview();
    }

    /** The round ends without Alice, whose page has no connection meanwhile. */
    public async missRound(bobsAction: RelicActionInput): Promise<void> {
        this.canCommand = false;
        await this.planElsewhere('bob', bobsAction);
        await this.endRoundTime();
        this.nowEpochMs += RELIC_LATE_PLAN_MS;
        this.take('bob', { kind: 'force-resolve-round' });
        await this.continueReview();
        this.canCommand = true;
        await this.show();
    }

    /** The server is one round further than the page when the button is pressed. */
    public async pressAfterTheRoundEnded(name: RegExp): Promise<void> {
        this.take('bob', { kind: 'submit-action', action: SEARCH, ...toRelicPlannedRound(this.state) });
        this.nowEpochMs += this.state.roundTimeLimitMs + RELIC_LATE_PLAN_MS;
        this.take('bob', { kind: 'force-resolve-round' });
        this.take('bob', { kind: 'continue-review' });
        await this.press(name);
    }

    public async continueReview(): Promise<void> {
        await this.show();
        this.take('bob', { kind: 'continue-review' });
        await this.show();
    }

    private take(senderId: string, command: RelicPlayDraft): void {
        this.state = requireRelicCommandApplied(this.apply(senderId, command)).state;
    }

    private apply(senderId: string, command: RelicPlayDraft) {
        return applyRelicCommand(
            this.state,
            { protocolVersion: RELIC_PROTOCOL_VERSION, gameId: 'room-1', username: USERNAMES[senderId]!, ...command },
            { senderId, now: this.nowEpochMs, presentPlayerIds: ['alice', 'bob'] }
        );
    }

    private async show(): Promise<void> {
        await act(async () => this.root.render(createElement(RoundPlan, { game: this.createConnection() })));
    }

    /** The part of the runtime's connection the round plan reads. */
    private createConnection(): RelicHuntersRuntime.Connection {
        const connection: Partial<RelicHuntersRuntime.Connection> = {
            snapshot: toPublicRelicSnapshot(this.state),
            session: { clientId: 'alice', sessionId: 'alice', username: 'Alice', accessToken: 'token', expiresAtEpochMs: 1 },
            playerId: 'alice',
            participation: 'player',
            roomId: 'room-1',
            canCommand: this.canCommand,
            serverClock: {
                deadlineAfter: (durationMs) => this.nowEpochMs + durationMs,
                compareDeadline: compareTestDeadline(() => this.nowEpochMs)
            },
            submitAction: async (action, planned) => {
                if (this.losesSends) {
                    this.sent.push([planned.round, action, 'lost']);
                    return 'failed';
                }
                const result = this.apply('alice', { kind: 'submit-action', action, ...planned });
                this.state = result.right?.state ?? this.state;
                this.sent.push([planned.round, action, result.right ? 'taken' : 'refused']);
                return result.right ? await this.answer : 'refused';
            }
        };
        return connection as RelicHuntersRuntime.Connection;
    }
}

const USERNAMES: Readonly<Record<string, string>> = { alice: 'Alice', bob: 'Bob' };

const PREFERENCES: RelicPreferences = {
    lang: 'en',
    ambientEnabled: false,
    helpVisible: false,
    toggleLanguage: () => undefined,
    toggleAmbient: () => undefined,
    enableAmbient: () => undefined,
    setHelpVisible: () => undefined
};

function RoundPlan({ game }: { readonly game: RelicHuntersRuntime.Connection; }) {
    const turn = useRelicTurn(game, PREFERENCES, []);
    return [
        createElement(RelicRoundPlan, { key: 'plan', game, turn, lang: 'en' }),
        createElement('output', { key: 'objective' }, turn.sceneObjective.title)
    ];
}

async function openExpedition(): Promise<Expedition> {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    const expedition = new Expedition();
    onTestFinished(async () => {
        await expedition.close();
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });
    await expedition.open();
    return expedition;
}
