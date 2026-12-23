import {
    useEffect,
    useEffectEvent,
    useRef,
    useState
} from 'react';

import {
    toRelicRoundTrackKey,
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
import { deriveSceneObjective, type SceneObjective } from './scene/objectives.ts';
import { playActionSound, playUiSound } from './sound.ts';
import type { RelicCommandResult } from './to-relic-command-phase.ts';
import type { RelicPreferences } from './use-relic-preferences.ts';

export interface RelicTurnSelection {
    readonly draft: ActionDraft;
    readonly primedAction: RelicActionInput | undefined;
    readonly roomId: string | undefined;
    setRoomId(roomId: string | undefined): void;
    prime(action: RelicActionInput): void;
}

export interface RelicTurnActions {
    readonly lockedAction: RelicActionInput | undefined;
    readonly submittedAtEpochMs: number;
    submit(): Promise<RelicCommandResult>;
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
    const timeRemainingMs = useRelicRoundClock(game.snapshot, viewModel.turnStatus.canSubmit, actions);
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
        timeRemainingMs,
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
    const [submittedAtEpochMs, setSubmittedAtEpochMs] = useState(0);
    const continueReview = useRelicReviewContinuation(game, viewModel.isAdmin);
    useEffect(() => {
        setLockedAction(undefined);
    }, [game.roomId, game.playerId, game.snapshot?.createdAtEpochMs, game.snapshot?.round]);
    const submit = async () => {
        const action = toSelectedRelicAction(selection.draft, selection.roomId, viewModel);
        setLockedAction(action);
        playActionSound(action.kind);
        enableAmbient();
        const result = await game.submitAction(action);
        if (result === 'accepted') {
            setSubmittedAtEpochMs(Date.now());
        }
        return result;
    };
    return {
        lockedAction,
        submittedAtEpochMs,
        submit,
        continueReview,
        selectKind: (kind) => selection.prime(toSelectedRelicAction({ kind }, selection.roomId, viewModel)),
        selectMove: (targetRoomId) => selection.prime({ kind: 'move', targetRoomId }),
        selectSteal: (targetPlayerId) => selection.prime({ kind: 'steal', targetPlayerId }),
        cycleTarget: (direction) => cycleRelicTarget(selection, viewModel, direction)
    };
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

/** The playback asks once, so a request that cannot be sent now, or is interrupted, waits. A failed one can be repeated. */
function useRelicReviewContinuation(game: RelicHuntersRuntime.Connection, isAdmin: boolean): () => Promise<void> {
    const inFlight = useRef<string | undefined>(undefined);
    const sent = useRef<string | undefined>(undefined);
    const [waiting, setWaiting] = useState<string | undefined>();
    const snapshot = game.snapshot;
    const revision = snapshot?.updatedAtEpochMs;
    const key = snapshot?.phase === 'review' && isAdmin
        ? `${snapshot.gameId}:${snapshot.createdAtEpochMs}:${snapshot.round}`
        : undefined;
    const continueReview = async () => {
        if (key === undefined || inFlight.current === key || sent.current === `${key}:${revision}`) {
            return;
        }
        if (!game.canCommand) {
            setWaiting(key);
            return;
        }
        inFlight.current = key;
        playUiSound('start');
        try {
            const result = await game.continueReview();
            if (result === 'accepted') {
                sent.current = `${key}:${revision}`;
            }
            else if (result === 'interrupted') {
                setWaiting(key);
            }
        }
        finally {
            if (inFlight.current === key) {
                inFlight.current = undefined;
            }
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

/** An accepted plan shows in a snapshot a moment later; until then the round clock does not submit it again. */
const SUBMISSION_ECHO_MS = 5_000;

function useRelicRoundClock(
    snapshot: RelicPublicSnapshot | undefined,
    canSubmit: boolean,
    { submittedAtEpochMs, submit }: Pick<RelicTurnActions, 'submittedAtEpochMs' | 'submit'>
): number | null {
    const [remaining, setRemaining] = useState<number | null>(null);
    const submitted = useRef<string | undefined>(undefined);
    const tick = useEffectEvent(() => {
        if (!snapshot || snapshot.phase !== 'planning' || !snapshot.roundStartedAtEpochMs) {
            setRemaining(null);
            return;
        }
        const next = snapshot.roundStartedAtEpochMs + snapshot.roundTimeLimitMs - Date.now();
        setRemaining(next);
        const key = `${toRelicRoundTrackKey(snapshot)}:${snapshot.round}`;
        const echoed = Date.now() - submittedAtEpochMs >= SUBMISSION_ECHO_MS;
        if (next <= 0 && submitted.current !== key && canSubmit && echoed) {
            // Marked with its result only: a submission cut off by a disconnection is sent again.
            void submit().then((result) => {
                if (result !== 'interrupted') {
                    submitted.current = key;
                }
            });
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
    return remaining;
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
