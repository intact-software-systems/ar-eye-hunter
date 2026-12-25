import {
    useEffect,
    useEffectEvent,
    useRef,
    useState
} from 'react';

import {
    toRelicPlannedRound,
    type RelicActionInput,
    type RelicActionKind,
    type RelicEvent,
    type RelicPublicSnapshot
} from '@relic-hunters/mod.ts';

import {
    computeRelicGameViewModel,
    isPossibleRelicAction,
    RELIC_DEFAULT_ACTION,
    type RelicGameViewModel
} from './game-view-model.ts';
import { isRelicInputTarget } from './is-relic-input-target.ts';
import type { RelicHuntersRuntime } from './relic-hunters-runtime.ts';
import { readRelicRoundClock, toRelicRoundKey, type RelicRoundClock } from './runtime/read-relic-round-clock.ts';
import { deriveSceneObjective, type SceneObjective } from './scene/objectives.ts';
import { playActionSound, playUiSound } from './sound.ts';
import type { RelicCommandResult } from './to-relic-command-phase.ts';
import type { RelicPreferences } from './use-relic-preferences.ts';

/** An answered command shows in a snapshot a moment later; until then it is not sent again. */
const COMMAND_ECHO_MS = 5_000;

/** A plan whose send failed goes again this soon, while the round certainly waits for it (`RELIC_LATE_PLAN_MS`). */
const FAILED_PLAN_RETRY_MS = 1_500;

export interface RelicTurnSelection {
    readonly roomId: string | undefined;
    setRoomId(roomId: string | undefined): void;
    /** Selects an action that is possible here; any other changes nothing. */
    prime(action: RelicActionInput): void;
}

interface RelicPlanSelection extends RelicTurnSelection {
    /** As chosen; the view model's `selectedAction` is what the page shows and sends. */
    readonly draft: RelicActionInput;
    readonly primed: boolean;
    planSent(action: RelicActionInput): void;
}

interface RelicPlanChoice {
    readonly action: RelicActionInput;
    /** The round a plan with this choice went out for, or was locked in. The choice ends with that round. */
    readonly sentForRound: string | undefined;
}

const NO_CHOICE: RelicPlanChoice = { action: RELIC_DEFAULT_ACTION, sentForRound: undefined };

export interface RelicTurnActions {
    readonly lockedAction: RelicActionInput | undefined;
    submit(): Promise<RelicCommandResult>;
    /** The plan the page sends at this round's end has no answer yet, or failed and goes again. */
    readonly isSendingAtRoundEnd: boolean;
    /** Sends the plan unless the server already accepted or refused it: again after a failure, a moment later. */
    submitAtRoundEnd(isRoundClosed: boolean): Promise<void>;
    selectKind(kind: RelicActionKind): void;
    selectMove(roomId: string): void;
    selectSteal(playerId: string): void;
    cycleTarget(direction: -1 | 1): void;
    continueReview(): Promise<void>;
}

export interface RelicTurn {
    readonly selection: RelicTurnSelection;
    readonly viewModel: RelicGameViewModel;
    /** What the hunter selected in this round, once they have. */
    readonly primedAction: RelicActionInput | undefined;
    readonly sceneObjective: SceneObjective;
    readonly actions: RelicTurnActions;
    readonly timeRemainingMs: number | null;
    /** The page sends the plan the hunter did not submit, and the server has not taken or refused it yet. */
    readonly isSendingAtRoundEnd: boolean;
    /** The server certainly accepts ending the round without its missing plans. */
    readonly isRoundClosed: boolean;
    readonly planning: boolean;
    readonly reviewing: boolean;
}

export function useRelicTurn(
    game: RelicHuntersRuntime.Connection,
    preferences: RelicPreferences,
    revealedEvents: readonly RelicEvent[]
): RelicTurn {
    const planSelection = useRelicTurnSelection(game);
    const viewModel = computeRelicGameViewModel({
        snapshot: game.snapshot,
        localPlayerId: game.participation === 'player' ? game.playerId : undefined,
        canCommand: game.canCommand,
        draft: planSelection.draft,
        lang: preferences.lang,
        revealedEvents
    });
    const selection: RelicPlanSelection = {
        ...planSelection,
        prime: (action) => {
            if (isPossibleRelicAction(action, viewModel)) {
                planSelection.prime(action);
            }
        }
    };
    const actions = useRelicTurnActions({ game, selection, viewModel, enableAmbient: preferences.enableAmbient });
    const roundClock = useRelicRoundClock(game, viewModel.turnStatus.canSubmit, actions.submitAtRoundEnd);
    useRelicTurnKeyboard({
        phase: game.snapshot?.phase,
        actions,
        canSubmit: viewModel.turnStatus.canSubmit,
        preferences
    });
    const player = viewModel.currentPlayer;
    const primedAction = selection.primed ? viewModel.selectedAction : undefined;
    return {
        selection,
        viewModel,
        primedAction,
        actions,
        timeRemainingMs: roundClock.remainingMs,
        isSendingAtRoundEnd: actions.isSendingAtRoundEnd && !viewModel.turnStatus.isLocked,
        isRoundClosed: roundClock.isClosed,
        sceneObjective: deriveSceneObjective({
            snapshot: game.snapshot,
            localPlayerId: game.participation === 'player' ? game.playerId : undefined,
            primedAction
        }),
        planning: game.snapshot?.tournament?.status !== 'cancelled' && game.snapshot?.phase === 'planning' &&
            !!player && !player.escaped && !player.defeated,
        reviewing: game.snapshot?.tournament?.status !== 'cancelled' && game.snapshot?.phase === 'review'
    };
}

function useRelicTurnSelection({ snapshot, playerId, ...game }: RelicHuntersRuntime.Connection): RelicPlanSelection {
    const [choice, setChoice] = useState(NO_CHOICE);
    const [primed, setPrimed] = useState(false);
    const [roomId, setRoomId] = useState<string | undefined>();
    const currentRoomId = snapshot?.players.find((player) => player.playerId === playerId)?.roomId;
    useEffect(() => {
        setPrimed(false);
    }, [currentRoomId, snapshot?.phase, snapshot?.round]);
    const identityKey = JSON.stringify([game.roomId, playerId, game.participation, snapshot?.createdAtEpochMs]);
    const [previousIdentityKey, setPreviousIdentityKey] = useState(identityKey);
    if (identityKey !== previousIdentityKey) {
        // Re-render before effects: an already-expired new round must not submit the old draft.
        setPreviousIdentityKey(identityKey);
        setChoice(NO_CHOICE);
        setRoomId(undefined);
        setPrimed(false);
    }
    const round = snapshot && toRelicRoundKey(snapshot);
    if (choice.sentForRound !== round && playerId && snapshot?.submittedPlayerIds.includes(playerId)) {
        // Whichever choice the plan carried: a tab that shares this session, or a tournament hunter's other session,
        // can have sent it, and a choice made while the plan is locked is not for the next round.
        setChoice((current) => ({ ...current, sentForRound: round }));
    }
    const prime = (action: RelicActionInput) => {
        playUiSound('select');
        setChoice({ action, sentForRound: undefined });
        setPrimed(true);
        if (action.kind === 'move' && action.targetRoomId) {
            setRoomId(action.targetRoomId);
        }
    };
    return {
        draft: choice.sentForRound === undefined || choice.sentForRound === round
            ? choice.action
            : RELIC_DEFAULT_ACTION,
        primed,
        roomId,
        setRoomId,
        prime,
        planSent: (action) => setChoice({ action, sentForRound: round })
    };
}

interface RelicTurnActionsInput {
    readonly game: RelicHuntersRuntime.Connection;
    readonly selection: RelicPlanSelection;
    readonly viewModel: RelicGameViewModel;
    readonly enableAmbient: () => void;
}

function useRelicTurnActions({ game, selection, viewModel, enableAmbient }: RelicTurnActionsInput): RelicTurnActions {
    const [lockedAction, setLockedAction] = useState<RelicActionInput | undefined>();
    const lastAnswer = useRef<{ readonly atMonotonicMs: number; readonly failed: boolean; } | undefined>(undefined);
    const endedRound = useRef<string | undefined>(undefined);
    const [sendingRound, setSendingRound] = useState<string | undefined>();
    const round = game.snapshot && toRelicRoundKey(game.snapshot);
    const continueReview = useRelicReviewContinuation(game, viewModel.isAdmin);
    useEffect(() => {
        setLockedAction(undefined);
    }, [game.roomId, game.playerId, game.snapshot?.createdAtEpochMs, game.snapshot?.round]);
    const submit = async () => {
        if (!game.snapshot) {
            return 'interrupted';
        }
        const action = viewModel.selectedAction;
        setLockedAction(action);
        selection.planSent(action);
        playActionSound(action.kind);
        enableAmbient();
        // A submission cut off by a disconnection has no answer, and the round clock sends it again.
        const result = await game.submitAction(action, toRelicPlannedRound(game.snapshot));
        if (result !== 'interrupted') {
            lastAnswer.current = { atMonotonicMs: performance.now(), failed: result === 'failed' };
        }
        return result;
    };
    return {
        lockedAction,
        submit,
        isSendingAtRoundEnd: sendingRound !== undefined && sendingRound === round,
        submitAtRoundEnd: async (isRoundClosed) => {
            const { current: answer } = lastAnswer;
            const waitMs = answer?.failed && !isRoundClosed ? FAILED_PLAN_RETRY_MS : COMMAND_ECHO_MS;
            if (endedRound.current === round || answer && performance.now() - answer.atMonotonicMs < waitMs) {
                return;
            }
            setSendingRound(round);
            const result = await submit();
            if (result === 'accepted' || result === 'refused') {
                endedRound.current = round;
            }
            if (result !== 'failed') {
                setSendingRound(undefined);
            }
        },
        continueReview,
        selectKind: (kind) => selection.prime(toRelicAction(kind, selection.roomId, viewModel)),
        selectMove: (targetRoomId) => selection.prime({ kind: 'move', targetRoomId }),
        selectSteal: (targetPlayerId) => selection.prime({ kind: 'steal', targetPlayerId }),
        cycleTarget: (direction) => cycleRelicTarget(selection, viewModel, direction)
    };
}

/** By elapsed time, which a change of the device's clock does not move. */
function isWithinCommandEcho(answeredAtMonotonicMs: number): boolean {
    return performance.now() - answeredAtMonotonicMs < COMMAND_ECHO_MS;
}

/** A move goes to the room picked on the map when that is possible; otherwise the first target is selected. */
function toRelicAction(
    kind: RelicActionKind,
    selectedRoomId: string | undefined,
    { moveTargets, stealTargets }: RelicGameViewModel
): RelicActionInput {
    switch (kind) {
        case 'move':
            return { kind, targetRoomId: moveTargets.find((roomId) => roomId === selectedRoomId) ?? moveTargets[0] };
        case 'steal':
            return { kind, targetPlayerId: stealTargets[0]?.playerId };
        case 'search':
        case 'escape':
            return { kind };
    }
}

function cycleRelicTarget(
    selection: RelicTurnSelection,
    viewModel: RelicGameViewModel,
    direction: -1 | 1
): void {
    const action = viewModel.selectedAction;
    if (action.kind === 'move' && viewModel.moveTargets.length > 1) {
        const index = Math.max(0, viewModel.moveTargets.indexOf(action.targetRoomId ?? ''));
        const targetRoomId =
            viewModel.moveTargets[(index + direction + viewModel.moveTargets.length) % viewModel.moveTargets.length];
        selection.prime({ kind: 'move', targetRoomId });
    }
    if (action.kind === 'steal' && viewModel.stealTargets.length > 1) {
        const index = Math.max(
            0,
            viewModel.stealTargets.findIndex((player) => player.playerId === action.targetPlayerId)
        );
        const target =
            viewModel.stealTargets[(index + direction + viewModel.stealTargets.length) % viewModel.stealTargets.length];
        selection.prime({ kind: 'steal', targetPlayerId: target.playerId });
    }
}

/** The playback asks once, so a request that cannot be sent now, or is interrupted, waits. */
function useRelicReviewContinuation(game: RelicHuntersRuntime.Connection, isAdmin: boolean): () => Promise<void> {
    const accepted = useRef<{ readonly key: string; readonly atMonotonicMs: number; } | undefined>(undefined);
    const unanswered = useRef<string | undefined>(undefined);
    const [waiting, setWaiting] = useState<string | undefined>();
    const snapshot = game.snapshot;
    const key = snapshot?.phase === 'review' && isAdmin
        ? `${snapshot.gameId}:${snapshot.createdAtEpochMs}:${snapshot.round}`
        : undefined;
    const continueReview = async () => {
        const { current } = accepted;
        if (key === undefined || current?.key === key && isWithinCommandEcho(current.atMonotonicMs)) {
            return;
        }
        if (!game.canCommand) {
            if (unanswered.current !== key) {
                setWaiting(key);
            }
            return;
        }
        playUiSound('start');
        unanswered.current = key;
        const result = await game.continueReview();
        unanswered.current = undefined;
        if (result === 'accepted') {
            accepted.current = { key, atMonotonicMs: performance.now() };
        }
        else if (result === 'interrupted') {
            setWaiting(key);
        }
    };
    const continueWaiting = useEffectEvent(() => {
        if (waiting !== undefined && game.canCommand) {
            setWaiting(undefined);
            if (waiting === key) {
                void continueReview();
            }
        }
    });
    useEffect(continueWaiting, [waiting, game.canCommand]);
    return continueReview;
}

function useRelicRoundClock(
    { snapshot, serverClock }: Pick<RelicHuntersRuntime.Connection, 'snapshot' | 'serverClock'>,
    canSubmit: boolean,
    submitAtRoundEnd: RelicTurnActions['submitAtRoundEnd']
): Pick<RelicRoundClock, 'remainingMs' | 'isClosed'> {
    const [remainingMs, setRemainingMs] = useState<number | null>(null);
    const [isClosed, setIsClosed] = useState(false);
    const tick = useEffectEvent(() => {
        const clock = readRelicRoundClock(snapshot, serverClock);
        setRemainingMs(clock.remainingMs);
        setIsClosed(clock.isClosed);
        if (clock.isOver && canSubmit) {
            void submitAtRoundEnd(clock.isClosed);
        }
    });
    useEffect(() => {
        tick();
        const interval = window.setInterval(tick, 250);
        return () => clearInterval(interval);
    }, [
        snapshot?.gameId,
        snapshot?.createdAtEpochMs,
        snapshot?.phase,
        snapshot?.roundStartedAtEpochMs,
        snapshot?.roundTimeLimitMs,
        snapshot?.round
    ]);
    return { remainingMs, isClosed };
}

interface RelicTurnKeyboardInput {
    readonly phase: RelicPublicSnapshot['phase'] | undefined;
    readonly actions: RelicTurnActions;
    readonly canSubmit: boolean;
    readonly preferences: RelicPreferences;
}

function useRelicTurnKeyboard({ phase, actions, canSubmit, preferences }: RelicTurnKeyboardInput): void {
    const onKey = useEffectEvent((event: KeyboardEvent) => {
        if (isRelicInputTarget(event.target) || phase !== 'planning') {
            return;
        }
        const kind = toRelicActionKind(event.key);
        if (kind) {
            event.preventDefault();
            actions.selectKind(kind);
        }
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            actions.cycleTarget(event.key === 'ArrowRight' ? 1 : -1);
        }
        else if (event.key === 'Enter' && canSubmit) {
            if (event.target !== document.body && !(event.target instanceof HTMLCanvasElement)) {
                return;
            }
            event.preventDefault();
            void actions.submit();
        }
        else if (event.key === '?' || event.key === 'F1') {
            event.preventDefault();
            preferences.setHelpVisible(!preferences.helpVisible);
        }
        else if (event.key === 'Escape') {
            preferences.setHelpVisible(false);
        }
    });
    useEffect(() => {
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);
}

function toRelicActionKind(key: string): RelicActionKind | undefined {
    switch (key) {
        case '1':
            return 'move';
        case '2':
            return 'search';
        case '3':
            return 'steal';
        case '4':
            return 'escape';
        default:
            return undefined;
    }
}
