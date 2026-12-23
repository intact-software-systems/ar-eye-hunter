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
    type ActionDraft,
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

export interface RelicTurnSelection {
    readonly draft: ActionDraft;
    readonly primedAction: RelicActionInput | undefined;
    readonly roomId: string | undefined;
    setRoomId(roomId: string | undefined): void;
    prime(action: RelicActionInput): void;
}

export interface RelicTurnActions {
    readonly lockedAction: RelicActionInput | undefined;
    submit(): Promise<RelicCommandResult>;
    /** Sends the plan unless the server already accepted or refused it: again after a failure, a moment later. */
    submitAtRoundEnd(): Promise<void>;
    selectKind(kind: RelicActionKind): void;
    selectMove(roomId: string): void;
    selectSteal(playerId: string): void;
    cycleTarget(direction: -1 | 1): void;
    continueReview(): Promise<void>;
}

export interface RelicTurn {
    readonly selection: RelicTurnSelection;
    readonly viewModel: RelicGameViewModel;
    readonly sceneObjective: SceneObjective;
    readonly actions: RelicTurnActions;
    readonly timeRemainingMs: number | null;
    /** The round's time is certainly over on the server. */
    readonly isRoundOver: boolean;
    readonly planning: boolean;
    readonly reviewing: boolean;
}

export function useRelicTurn(
    game: RelicHuntersRuntime.Connection,
    preferences: RelicPreferences,
    revealedEvents: readonly RelicEvent[]
): RelicTurn {
    const selection = useRelicTurnSelection(game);
    const viewModel = computeRelicGameViewModel({
        snapshot: game.snapshot,
        localPlayerId: game.participation === 'player' ? game.playerId : undefined,
        canCommand: game.canCommand,
        draft: selection.draft,
        lang: preferences.lang,
        revealedEvents
    });
    const actions = useRelicTurnActions({ game, selection, viewModel, enableAmbient: preferences.enableAmbient });
    const roundClock = useRelicRoundClock(game, viewModel.turnStatus.canSubmit, actions.submitAtRoundEnd);
    useRelicTurnKeyboard({
        phase: game.snapshot?.phase,
        actions,
        canSubmit: viewModel.turnStatus.canSubmit,
        preferences
    });
    const player = viewModel.currentPlayer;
    return {
        selection,
        viewModel,
        actions,
        timeRemainingMs: roundClock.remainingMs,
        isRoundOver: roundClock.isOver,
        sceneObjective: deriveSceneObjective({
            snapshot: game.snapshot,
            localPlayerId: game.participation === 'player' ? game.playerId : undefined,
            primedAction: selection.primedAction
        }),
        planning: game.snapshot?.tournament?.status !== 'cancelled' && game.snapshot?.phase === 'planning' &&
            !!player && !player.escaped && !player.defeated,
        reviewing: game.snapshot?.tournament?.status !== 'cancelled' && game.snapshot?.phase === 'review'
    };
}

function useRelicTurnSelection(game: RelicHuntersRuntime.Connection): RelicTurnSelection {
    const [draft, setDraft] = useState<ActionDraft>({ kind: 'search' });
    const [primedAction, setPrimedAction] = useState<RelicActionInput | undefined>();
    const [roomId, setRoomId] = useState<string | undefined>();
    const currentRoomId = game.snapshot?.players.find((player) => player.playerId === game.playerId)?.roomId;
    useEffect(() => {
        setPrimedAction(undefined);
    }, [currentRoomId, game.snapshot?.phase, game.snapshot?.round]);
    const identityKey = JSON.stringify([
        game.roomId,
        game.playerId,
        game.participation,
        game.snapshot?.createdAtEpochMs
    ]);
    const [previousIdentityKey, setPreviousIdentityKey] = useState(identityKey);
    if (identityKey !== previousIdentityKey) {
        // Re-render before effects: an already-expired new round must not submit the old draft.
        setPreviousIdentityKey(identityKey);
        setDraft({ kind: 'search' });
        setRoomId(undefined);
        setPrimedAction(undefined);
    }
    const prime = (action: RelicActionInput) => {
        playUiSound('select');
        setDraft(action);
        setPrimedAction(action);
        if (action.kind === 'move' && action.targetRoomId) {
            setRoomId(action.targetRoomId);
        }
    };
    return { draft, primedAction, roomId, setRoomId, prime };
}

interface RelicTurnActionsInput {
    readonly game: RelicHuntersRuntime.Connection;
    readonly selection: RelicTurnSelection;
    readonly viewModel: RelicGameViewModel;
    readonly enableAmbient: () => void;
}

function useRelicTurnActions({ game, selection, viewModel, enableAmbient }: RelicTurnActionsInput): RelicTurnActions {
    const [lockedAction, setLockedAction] = useState<RelicActionInput | undefined>();
    const answeredAtMonotonicMs = useRef<number | undefined>(undefined);
    const endedRound = useRef<string | undefined>(undefined);
    const continueReview = useRelicReviewContinuation(game, viewModel.isAdmin);
    useEffect(() => {
        setLockedAction(undefined);
    }, [game.roomId, game.playerId, game.snapshot?.createdAtEpochMs, game.snapshot?.round]);
    const submit = async () => {
        if (!game.snapshot) {
            return 'interrupted';
        }
        const action = toSelectedRelicAction(selection.draft, selection.roomId, viewModel);
        setLockedAction(action);
        playActionSound(action.kind);
        enableAmbient();
        // A submission cut off by a disconnection has no answer, and the round clock sends it again.
        const result = await game.submitAction(action, toRelicPlannedRound(game.snapshot));
        if (result !== 'interrupted') {
            answeredAtMonotonicMs.current = performance.now();
        }
        return result;
    };
    return {
        lockedAction,
        submit,
        submitAtRoundEnd: async () => {
            const { snapshot } = game;
            const round = snapshot && toRelicRoundKey(snapshot);
            if (endedRound.current === round || isWithinCommandEcho(answeredAtMonotonicMs.current)) {
                return;
            }
            const result = await submit();
            if (result === 'accepted' || result === 'refused') {
                endedRound.current = round;
            }
        },
        continueReview,
        selectKind: (kind) => selection.prime(toSelectedRelicAction({ kind }, selection.roomId, viewModel)),
        selectMove: (targetRoomId) => selection.prime({ kind: 'move', targetRoomId }),
        selectSteal: (targetPlayerId) => selection.prime({ kind: 'steal', targetPlayerId }),
        cycleTarget: (direction) => cycleRelicTarget(selection, viewModel, direction)
    };
}

/** By elapsed time, which a change of the device's clock does not move. */
function isWithinCommandEcho(answeredAtMonotonicMs: number | undefined): boolean {
    return answeredAtMonotonicMs !== undefined && performance.now() - answeredAtMonotonicMs < COMMAND_ECHO_MS;
}

function toSelectedRelicAction(
    draft: ActionDraft,
    selectedRoomId: string | undefined,
    viewModel: RelicGameViewModel
): RelicActionInput {
    const selectedRoom = selectedRoomId && viewModel.moveTargets.includes(selectedRoomId)
        ? selectedRoomId
        : undefined;
    if (draft.kind === 'move') {
        return {
            kind: draft.kind,
            targetRoomId: draft.targetRoomId ?? selectedRoom ?? viewModel.moveTargets[0]
        };
    }
    if (draft.kind === 'steal') {
        return { kind: draft.kind, targetPlayerId: draft.targetPlayerId ?? viewModel.stealTargets[0]?.playerId };
    }
    return { kind: draft.kind };
}

function cycleRelicTarget(
    selection: RelicTurnSelection,
    viewModel: RelicGameViewModel,
    direction: -1 | 1
): void {
    const action = toSelectedRelicAction(selection.draft, selection.roomId, viewModel);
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
    submitAtRoundEnd: () => Promise<void>
): RelicRoundClock {
    const [remainingMs, setRemainingMs] = useState<number | null>(null);
    const [isOver, setIsOver] = useState(false);
    const tick = useEffectEvent(() => {
        const clock = readRelicRoundClock(snapshot, serverClock);
        setRemainingMs(clock.remainingMs);
        setIsOver(clock.isOver);
        if (clock.isOver && canSubmit) {
            void submitAtRoundEnd();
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
    return { remainingMs, isOver };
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
