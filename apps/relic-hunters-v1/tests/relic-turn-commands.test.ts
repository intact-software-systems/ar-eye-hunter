// @vitest-environment happy-dom
import { act, createElement, useSyncExternalStore } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    applyRelicCommand,
    createRelicGame,
    RELIC_PROTOCOL_VERSION,
    toPublicRelicSnapshot,
    toRelicPlannedRound,
    type RelicCommand,
    type RelicPublicSnapshot
} from '@relic-hunters/mod.ts';

import { requireRelicCommandApplied } from '../../../packages/tests/relic-hunters/require-relic-command-applied.ts';
import { RelicCommandRefusedError } from '../src/game/api.ts';
import type { RelicHuntersRuntime } from '../src/game/relic-hunters-runtime.ts';
import type { RelicWsCommandDelivery } from '../src/game/send-relic-ws-command.ts';
import type { RelicPreferences } from '../src/game/use-relic-preferences.ts';
import { useRelicTurn, type RelicTurn } from '../src/game/use-relic-turn.ts';
import { createRuntime, RelicRuntimeBackend } from './relic-runtime-backend.ts';

const START = 1_800_000_000_000;
const PLAYER = 'alice-session';
const ROUND_ENDED_MS = 400_000;
const COMMANDS_BEFORE = { lobby: 0, joined: 1, planning: 2, review: 3 } as const;
const COMMAND_ECHO_MS = 5_000;
const ROUND_REFUSAL = 'That plan was for round 1. The expedition is in round 2 now.';
const PAGE_HIDDEN = 'server-clock-ended: The page was hidden.';
const preferences: RelicPreferences = {
    lang: 'en',
    ambientEnabled: false,
    helpVisible: false,
    toggleLanguage: () => undefined,
    toggleAmbient: () => undefined,
    enableAmbient: () => undefined,
    setHelpVisible: () => undefined
};

describe('a hunter turn while an earlier command is pending', () => {
    let root: Root;
    let backend: RelicRuntimeBackend;
    let turn: RelicTurn | undefined;
    beforeEach(() => {
        vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
        vi.useFakeTimers({ now: START, toFake: ['Date', 'performance', 'setInterval', 'clearInterval'] });
        root = createRoot(document.createElement('div'));
        backend = new RelicRuntimeBackend();
        backend.nowEpochMs = () => Date.now();
    });
    afterEach(async () => {
        await act(async () => root.unmount());
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    async function play(snapshot: RelicPublicSnapshot): Promise<RelicHuntersRuntime> {
        backend.deliverSnapshot(snapshot);
        const runtime = createRuntime(backend);
        await runtime.start();
        const Turn = () => {
            turn = useRelicTurn(useSyncExternalStore(runtime.subscribe, runtime.getState), preferences, []);
            return null;
        };
        await act(async () => root.render(createElement(Turn)));
        expect(runtime.getState()).toMatchObject({ connectionState: 'ready', canCommand: true });
        return runtime;
    }

    /** The server's answer to the next command waits for the returned release. */
    function holdNextAnswer(snapshot: RelicPublicSnapshot): () => Promise<void> {
        const answer = Promise.withResolvers<RelicPublicSnapshot>();
        const send = backend.sendRestCommand.bind(backend);
        backend.sendRestCommand = async (request) => {
            backend.sendRestCommand = send;
            return await answer.promise;
        };
        return async () => {
            await act(async () => {
                answer.resolve(snapshot);
                await new Promise((resolve) => setTimeout(resolve, 0));
            });
        };
    }

    function failNextRequest(): void {
        const send = backend.sendRestCommand.bind(backend);
        backend.sendRestCommand = async () => {
            backend.sendRestCommand = send;
            throw new Error('network');
        };
    }

    /** Lets the page's own work that waits for no clock finish. */
    async function settle(): Promise<void> {
        await act(async () => await new Promise((resolve) => setTimeout(resolve, 50)));
    }

    async function pass(milliseconds: number): Promise<void> {
        await act(async () => await vi.advanceTimersByTimeAsync(milliseconds));
    }

    function sentRounds(): readonly (number | undefined)[] {
        return backend.commands.map(({ command }) => command.kind === 'submit-action' ? command.round : undefined);
    }

    /** No answer comes over WebSocket until the returned release lets commands take their usual way. */
    function holdWsAnswers(): () => void {
        const send = backend.sendWsCommand.bind(backend);
        backend.sendWsCommand = async (roomId, command) => {
            backend.commands.push({ transport: 'ws', roomId, command });
            return await new Promise(() => undefined);
        };
        return () => {
            backend.sendWsCommand = send;
        };
    }

    function sentKinds(): readonly RelicCommand['kind'][] {
        return backend.commands.map(({ command }) => command.kind);
    }

    it('offers no submission, by button or by key, until the command has ended', async () => {
        const planning = expedition('planning');
        const runtime = await play(planning);
        const release = holdNextAnswer(planning);
        await act(async () => void runtime.getState().takeKeeper());
        expect(turn?.viewModel.turnStatus.canSubmit).toBe(false);
        await act(async () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
        expect(turn?.actions.lockedAction).toBeUndefined();
        await release();
        expect(turn?.viewModel.turnStatus.canSubmit).toBe(true);
        expect(sentKinds()).toEqual([]);
    });

    it('submits the plan of a round that ran out meanwhile once the command has ended', async () => {
        const planning = expedition('planning');
        const runtime = await play(planning);
        const release = holdNextAnswer(planning);
        await act(async () => void runtime.getState().takeKeeper());
        await pass(ROUND_ENDED_MS);
        expect(turn?.timeRemainingMs).toBeLessThanOrEqual(0);
        expect(sentKinds()).toEqual([]);
        expect(turn?.actions.lockedAction).toBeUndefined();
        await release();
        await pass(1_000);
        expect(sentKinds()).toEqual(['submit-action']);
    });

    it('submits the plan of a round that ran out while the page was disconnected once it is back', async () => {
        await play(expedition('planning'));
        const start = backend.start.bind(backend);
        const connected = Promise.withResolvers<void>();
        backend.start = async () => {
            await connected.promise;
            return await start();
        };
        await act(async () => backend.disconnect(PAGE_HIDDEN));
        await pass(ROUND_ENDED_MS);
        expect(turn?.actions.lockedAction).toBeUndefined();
        await act(async () => {
            connected.resolve();
            await new Promise((resolve) => setTimeout(resolve, 50));
        });
        await pass(1_000);
        expect(sentKinds()).toEqual(['submit-action']);
    });

    it('resends a plan cut off by a disconnect for the round it was made in, and not again once refused', async () => {
        const planning = expedition('planning');
        const runtime = await play(planning);
        const releaseWs = holdWsAnswers();
        await act(async () => void turn?.actions.submit());
        await act(async () => backend.disconnect(PAGE_HIDDEN));
        await settle();
        releaseWs();
        // The server is in round 2 by now, but the page has read round 1 only.
        backend.sendRestCommand = async ({ gameId, command }) => {
            backend.commands.push({ transport: 'rest', roomId: gameId, command });
            throw new RelicCommandRefusedError('rule-refused', ROUND_REFUSAL);
        };
        await pass(ROUND_ENDED_MS);
        await settle();
        await pass(10 * COMMAND_ECHO_MS);

        const planned = toRelicPlannedRound(planning);
        expect(backend.commands.map(({ command }) => command)).toMatchObject([planned, planned]);
        expect(runtime.getState()).toMatchObject({ connectionState: 'ready', error: ROUND_REFUSAL });
        await act(async () => backend.deliverSnapshot(roundTwo(planning)));
        await pass(COMMAND_ECHO_MS);
        expect(sentRounds()).toEqual([1, 1]);
    });

    it('sends the plan of a round that ran out again when the server could not take it for a moment', async () => {
        await play(expedition('planning'));
        const send = backend.sendRestCommand.bind(backend);
        backend.sendRestCommand = async () => {
            backend.sendRestCommand = send;
            throw new RelicCommandRefusedError('active-membership-required', 'An active room membership is required.');
        };
        await pass(ROUND_ENDED_MS);
        expect(sentRounds()).toEqual([1]);
    });

    it('sends nothing of a plan cut off in round 1 when the return shows round 2', async () => {
        const planning = expedition('planning');
        await play(planning);
        const releaseWs = holdWsAnswers();
        await act(async () => void turn?.actions.submit());
        backend.fetchSnapshot = async () => roundTwo(planning);
        await act(async () => backend.disconnect(PAGE_HIDDEN));
        await pass(ROUND_ENDED_MS);
        await settle();
        releaseWs();
        await pass(2 * COMMAND_ECHO_MS);

        expect(turn?.viewModel.turnStatus.canSubmit).toBe(true);
        expect(sentRounds()).toEqual([1]);
    });

    it('does not repeat a failed submission of round 1 into round 2, whose own end submits for round 2', async () => {
        const planning = expedition('planning');
        await play(planning);
        backend.sendRestCommand = async ({ gameId, command }) => {
            backend.commands.push({ transport: 'rest', roomId: gameId, command });
            throw new Error('network');
        };
        await pass(ROUND_ENDED_MS);
        expect(sentRounds().length).toBeGreaterThan(0);
        expect(new Set(sentRounds())).toEqual(new Set([1]));
        const sentInRoundOne = sentRounds().length;
        await act(async () => backend.deliverSnapshot(roundTwo(planning)));
        await pass(2 * COMMAND_ECHO_MS);
        expect(sentRounds()).toHaveLength(sentInRoundOne);

        await pass(planning.roundTimeLimitMs);
        expect(new Set(sentRounds().slice(sentInRoundOne))).toEqual(new Set([2]));
    });

    it('sends the plan once, for its own round, when a hidden page gets connection and server time back together', async () => {
        await play(expedition('planning'));
        const start = backend.start.bind(backend);
        const connected = Promise.withResolvers<void>();
        backend.start = async () => {
            await connected.promise;
            backend.holdsServerTime = true;
            return await start();
        };
        backend.holdsServerTime = false;
        await act(async () => backend.disconnect(PAGE_HIDDEN));
        await pass(ROUND_ENDED_MS);
        expect(turn?.isRoundClosed).toBe(false);
        expect(sentRounds()).toEqual([]);

        connected.resolve();
        await settle();
        await pass(2 * COMMAND_ECHO_MS);
        expect(sentRounds()).toEqual([1]);
    });

    it('continues a review whose playback ended meanwhile once the command has ended', async () => {
        const review = expedition('review');
        const runtime = await play(review);
        const release = holdNextAnswer(review);
        await act(async () => void runtime.getState().setRoundLimit(60_000));
        await act(async () => await turn?.actions.continueReview());
        expect(sentKinds()).toEqual([]);
        await release();
        await pass(1_000);
        expect(sentKinds()).toEqual(['continue-review']);
        await act(async () => await turn?.actions.continueReview());
        expect(sentKinds()).toEqual(['continue-review']);
    });

    it('continues a review again 5 s after an accepted request, on a device clock set back one hour meanwhile', async () => {
        await play(expedition('review'));
        await act(async () => await turn?.actions.continueReview());
        vi.setSystemTime(Date.now() - 3_600_000);
        await pass(COMMAND_ECHO_MS - 1);
        await act(async () => await turn?.actions.continueReview());
        expect(sentKinds()).toEqual(['continue-review']);
        await pass(1);
        await act(async () => await turn?.actions.continueReview());
        expect(sentKinds()).toEqual(['continue-review', 'continue-review']);
    });

    it('submits a plan once when the round runs out before a snapshot shows the submission', async () => {
        await play(expedition('planning'));
        const acknowledged = Promise.withResolvers<RelicWsCommandDelivery>();
        backend.sendWsCommand = async (roomId, command) => {
            backend.commands.push({ transport: 'ws', roomId, command });
            return await acknowledged.promise;
        };
        await act(async () => void turn?.actions.submit());
        await pass(ROUND_ENDED_MS);
        await act(async () => acknowledged.resolve({ state: 'acknowledged', reason: undefined, unanswered: false }));
        await pass(1_000);
        expect(sentKinds()).toEqual(['submit-action']);
    });

    it('submits again after a disconnect cut off the submission of a round that ran out', async () => {
        await play(expedition('planning'));
        holdNextAnswer(expedition('planning'));
        await pass(ROUND_ENDED_MS);
        expect(turn?.viewModel.turnStatus.canSubmit).toBe(false);
        await act(async () => backend.disconnect(PAGE_HIDDEN));
        await settle();
        await pass(1_000);
        expect(sentKinds()).toEqual(['submit-action']);
    });

    it('sends no plan of an earlier round before the page has read where the game is', async () => {
        await play(expedition('planning'));
        const read = Promise.withResolvers<RelicPublicSnapshot>();
        backend.fetchSnapshot = async () => await read.promise;
        await act(async () => backend.disconnect(PAGE_HIDDEN));
        await pass(ROUND_ENDED_MS);
        await settle();
        await pass(1_000);
        expect(sentKinds()).toEqual([]);
        expect(turn?.viewModel.turnStatus.canSubmit).toBe(false);
    });

    it('lets the hunter continue a review again after the request failed', async () => {
        const runtime = await play(expedition('review'));
        failNextRequest();
        await act(async () => await turn?.actions.continueReview());
        expect(runtime.getState()).toMatchObject({ canCommand: true, error: 'network' });
        await act(async () => await turn?.actions.continueReview());
        expect(sentKinds()).toEqual(['continue-review']);
    });

    it('offers commands again once a snapshot shows the hunter whose Join answer was lost', async () => {
        const runtime = await play(expedition('lobby'));
        failNextRequest();
        await act(async () => void await runtime.getState().joinExpedition());
        expect(runtime.getState().canCommand).toBe(false);
        await act(async () => backend.deliverSnapshot(expedition('joined')));
        await settle();
        expect(runtime.getState().canCommand).toBe(true);
    });

    it('offers commands when another read overtakes the first one after a return', async () => {
        const runtime = await play(expedition('planning'));
        const fetch = backend.fetchSnapshot;
        const read = Promise.withResolvers<void>();
        backend.fetchSnapshot = async (roomId) => {
            backend.fetchSnapshot = fetch;
            await read.promise;
            return await fetch(roomId);
        };
        await act(async () => backend.disconnect(PAGE_HIDDEN));
        await settle();
        expect(runtime.getState()).toMatchObject({ connectionState: 'connected', canCommand: false });
        await act(async () => backend.recovery.publishLatest(undefined));
        await act(async () => void await backend.timers.advance(1));
        await settle();
        await act(async () => read.resolve());
        await settle();
        expect(runtime.getState()).toMatchObject({ connectionState: 'ready', canCommand: true });
    });

    it('reads again when the read that overtook the first one after a return fails', async () => {
        const runtime = await play(expedition('planning'));
        const fetch = backend.fetchSnapshot;
        const read = Promise.withResolvers<RelicPublicSnapshot>();
        const reads = [() => read.promise, () => Promise.reject(new Error('read failed'))];
        backend.fetchSnapshot = async (roomId) => await (reads.shift() ?? (() => fetch(roomId)))();
        await act(async () => backend.disconnect(PAGE_HIDDEN));
        await settle();
        await act(async () => backend.recovery.publishLatest(undefined));
        await act(async () => void await backend.timers.advance(1));
        await settle();
        await act(async () => read.resolve(expedition('planning')));
        await settle();
        expect(runtime.getState()).toMatchObject({ canCommand: false, error: 'read failed' });
        await act(async () => void await backend.timers.advance(10_000));
        await settle();
        expect(runtime.getState()).toMatchObject({ connectionState: 'ready', canCommand: true, error: undefined });
    });

    it('sends no plan while the read after a return fails, and one once a later read succeeds', async () => {
        await play(expedition('planning'));
        const fetch = backend.fetchSnapshot;
        backend.fetchSnapshot = async () => {
            throw new Error('read failed');
        };
        await act(async () => backend.disconnect(PAGE_HIDDEN));
        await pass(ROUND_ENDED_MS);
        await settle();
        await pass(1_000);
        expect(sentKinds()).toEqual([]);
        backend.fetchSnapshot = fetch;
        await act(async () => void await backend.timers.advance(10_000));
        await settle();
        await pass(1_000);
        expect(sentKinds()).toEqual(['submit-action']);
    });

    it('submits after a return when the lost connection first failed the submission', async () => {
        await play(expedition('planning'));
        failNextRequest();
        await pass(ROUND_ENDED_MS);
        await act(async () => backend.disconnect(PAGE_HIDDEN));
        await settle();
        await pass(COMMAND_ECHO_MS + 250);
        expect(sentKinds()).toEqual(['submit-action']);
    });

    it('sends the plan of a round that ran out once when the server received it and changed nothing', async () => {
        await play(expedition('planning'));
        backend.wsDelivery = { state: 'acknowledged', reason: undefined, unanswered: false };
        await pass(ROUND_ENDED_MS);
        expect(sentKinds()).toEqual(['submit-action']);
    });

    it('lets the hunter continue a review after a disconnect cut off the first request', async () => {
        await play(expedition('review'));
        holdNextAnswer(expedition('review'));
        await act(async () => void turn?.actions.continueReview());
        await act(async () => backend.disconnect(PAGE_HIDDEN));
        await settle();
        await act(async () => await turn?.actions.continueReview());
        expect(sentKinds()).toEqual(['continue-review']);
    });

    it('continues a review once when its playback ends while Skip review is pending', async () => {
        await play(expedition('review'));
        const answer = Promise.withResolvers<RelicWsCommandDelivery>();
        backend.sendWsCommand = async (roomId, command) => {
            backend.commands.push({ transport: 'ws', roomId, command });
            return await answer.promise;
        };
        // act() would run the answer's effects later than a page does.
        vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false);
        const rendered = () => new Promise((resolve) => setTimeout(resolve, 50));
        void turn?.actions.continueReview();
        await rendered();
        void turn?.actions.continueReview();
        await rendered();
        answer.resolve({ state: 'acknowledged', reason: undefined, unanswered: false });
        await rendered();
        vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
        expect(sentKinds()).toEqual(['continue-review']);
    });

    it('lets the hunter repeat a review request that was received and changed nothing', async () => {
        await play(expedition('review'));
        backend.wsDelivery = { state: 'acknowledged', reason: undefined, unanswered: false };
        await act(async () => await turn?.actions.continueReview());
        await act(async () => await turn?.actions.continueReview());
        expect(sentKinds()).toEqual(['continue-review']);
        await pass(COMMAND_ECHO_MS);
        await act(async () => await turn?.actions.continueReview());
        expect(sentKinds()).toEqual(['continue-review', 'continue-review']);
    });

    it('sends a Join chosen before the page has read the game', async () => {
        const runtime = await play(expedition('lobby'));
        backend.fetchSnapshot = async () => await new Promise(() => undefined);
        await act(async () => backend.disconnect(PAGE_HIDDEN));
        await settle();
        await act(async () => void await runtime.getState().joinExpedition());
        expect(sentKinds()).toEqual(['join-expedition']);
    });
});

function expedition(phase: keyof typeof COMMANDS_BEFORE): RelicPublicSnapshot {
    const kinds = ['join-expedition', 'start-expedition', 'submit-action'] as const;
    let state = createRelicGame('room-1', 'room-1', START);
    for (const kind of kinds.slice(0, COMMANDS_BEFORE[phase])) {
        const identity = { protocolVersion: RELIC_PROTOCOL_VERSION, gameId: 'room-1', username: 'Alice' } as const;
        const command: RelicCommand = kind === 'submit-action'
            ? { ...identity, kind, ...toRelicPlannedRound(state), action: { kind: 'search' } }
            : { ...identity, kind };
        state = requireRelicCommandApplied(
            applyRelicCommand(state, command, { presentPlayerIds: [PLAYER], senderId: PLAYER, now: START })
        ).state;
    }
    return toPublicRelicSnapshot(state);
}

/** Round 2, begun where the tests' long wait ends. */
function roundTwo(planning: RelicPublicSnapshot): RelicPublicSnapshot {
    const startedAtEpochMs = START + ROUND_ENDED_MS;
    return { ...planning, round: 2, roundStartedAtEpochMs: startedAtEpochMs, updatedAtEpochMs: startedAtEpochMs };
}
