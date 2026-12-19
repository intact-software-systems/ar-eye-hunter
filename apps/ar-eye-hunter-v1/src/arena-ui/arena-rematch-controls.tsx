import { useState } from 'react';

import { readRallarGameParticipants } from '@shared/rallar-game/read-rallar-game-participants.ts';
import { evaluateRallarGameRematchStart, type RallarGameParticipant } from '@shared/rallar-game/rematch.ts';

import type { ArenaMatchState } from '@ar-eye-hunter/arena-contracts.ts';
import { createArenaRematch, type ArenaRematch } from '@ar-eye-hunter/arena-rematch.ts';
import type { PageReloadAtSafePoint } from '@shared-web/browser/page-reload/page-reload-at-safe-point.ts';
import type { ArenaConnection } from '../game/arena-runtime/arena-connection-contracts.ts';
import type { ArenaRematchDraft } from '../game/arena-runtime/game-actions/use-arena-world-actions.ts';
import { useArenaRematchConfirmation } from './use-arena-rematch-confirmation.ts';

interface ArenaRematchControlsProps {
    readonly match: ArenaMatchState;
    readonly arena: ArenaConnection;
    readonly pageReload: PageReloadAtSafePoint;
}

export function ArenaRematchControls({ match, arena, pageReload }: ArenaRematchControlsProps) {
    const rematch = match.rematch ?? createArenaRematch(match).right;
    const participants = readRallarGameParticipants(
        arena.rooms.find((room) => room.roomId === arena.roomId)?.snapshot,
        Date.now()
    );
    const sessionId = arena.session?.sessionId;
    const member = participants.find((participant) => participant.sessionId === sessionId);
    const { pending, error, send } = useArenaRematchConfirmation({ arena, match, rematch, member });
    const [handingOver, setHandingOver] = useState(false);
    if (!rematch || !arena.session || arena.tournament.mode !== 'casual') {
        return null;
    }
    const confirmation = rematch.preparation.players.find((player) => player.sessionId === sessionId);
    const ready = confirmation?.ready && confirmation.participationKey === member?.participationKey;
    return (
        <section aria-label="Play again together">
            <h3>Play again together</h3>
            <p>Everyone confirms. The director starts the next match in this arena.</p>
            <ArenaRematchRoster match={match} arena={arena} rematch={rematch} participants={participants} />
            {arena.spectating ? <p>Watching — join as player to opt in.</p> : (
                <>
                    <button
                        type="button"
                        disabled={pending || handingOver || !member || !arena.directorStatus.isFresh}
                        onClick={() => {
                            if (ready || !pageReload.isSignalled()) {
                                send({ kind: 'ready', ready: !ready });
                                return;
                            }
                            void playAgainAfterReload({ arena, pageReload, setHandingOver, send });
                        }}
                    >
                        {ready ? 'Cancel ready' : 'Play again'}
                    </button>
                    {arena.directorStatus.isDirector && (
                        <ArenaRematchLeader
                            arena={arena}
                            rematch={rematch}
                            participants={participants}
                            pending={pending}
                            send={send}
                        />
                    )}
                </>
            )}
            {handingOver && <p role="status">Handing the arena to another player before this page updates…</p>}
            {pending && <p role="status">Waiting for the director to confirm…</p>}
            {error && <p role="alert">{error}</p>}
        </section>
    );
}

interface ArenaPlayAgainAfterReloadInput extends Pick<ArenaRematchControlsProps, 'arena' | 'pageReload'> {
    readonly setHandingOver: (handingOver: boolean) => void;
    readonly send: (draft: ArenaRematchDraft) => void;
}

/**
 * The next match starts from this result with no break, so a signalled page reloads at its player's step into it,
 * before its confirmation (D1116 Q8). The room's director first hands the room to a player holding its state, and a
 * director that keeps the room stays on its build and confirms (D1116 Q9, Q10).
 */
async function playAgainAfterReload(input: ArenaPlayAgainAfterReloadInput): Promise<void> {
    const { arena, pageReload, setHandingOver, send } = input;
    if (arena.directorStatus.isDirector) {
        setHandingOver(true);
        const release = await arena.handOverDirector();
        setHandingOver(false);
        if (release === 'kept') {
            send({ kind: 'ready', ready: true });
            return;
        }
    }
    if (!pageReload.reloadIfSignalled()) {
        send({ kind: 'ready', ready: true });
    }
}

interface ArenaRematchRosterProps extends Omit<ArenaRematchControlsProps, 'pageReload'> {
    readonly rematch: ArenaRematch;
    readonly participants: readonly RallarGameParticipant[];
}
function ArenaRematchRoster({ match, arena, rematch, participants }: ArenaRematchRosterProps) {
    return (
        <ul aria-label="Next match players">
            {rematch.preparation.players.map((player) => {
                const participant = participants.find((entry) => entry.sessionId === player.sessionId);
                const name = arena.arenaSnapshot?.players.find((entry) =>
                    entry.sessionId === player.sessionId
                )?.username ?? match.results?.find((result) => result.sessionId === player.sessionId)?.username ??
                    match.baseline[player.sessionId]?.username ?? player.sessionId;
                return (
                    <li key={player.sessionId}>
                        {name}: {!participant
                            ? 'away'
                            : player.ready && player.participationKey === participant.participationKey
                            ? 'ready'
                            : 'waiting'}
                    </li>
                );
            })}
        </ul>
    );
}
interface ArenaRematchLeaderProps {
    readonly arena: ArenaConnection;
    readonly rematch: ArenaRematch;
    readonly participants: readonly RallarGameParticipant[];
    readonly pending: boolean;
    readonly send: (draft: ArenaRematchDraft) => void;
}
function ArenaRematchLeader({ arena, rematch, participants, pending, send }: ArenaRematchLeaderProps) {
    const start = evaluateRallarGameRematchStart(rematch.preparation, {
        ...rematch.preparation,
        participants,
        actorSessionId: arena.session!.sessionId,
        leaderSessionId: arena.directorStatus.appointment?.sessionId
    });
    return (
        <>
            <label>
                Next match duration<select
                    value={rematch.durationMs}
                    disabled={pending}
                    onChange={(event) => {
                        const duration = Number(event.target.value);
                        if (duration === 60_000 || duration === 180_000 || duration === 300_000) {
                            send({ kind: 'settings', durationMs: duration });
                        }
                    }}
                >
                    <option value={60_000}>1 minute</option>
                    <option value={180_000}>3 minutes</option>
                    <option value={300_000}>5 minutes</option>
                </select>
            </label>
            <button
                type="button"
                className="primary"
                disabled={pending || !arena.directorStatus.isFresh || start.right === undefined}
                onClick={() => send({ kind: 'start' })}
            >
                Start next match
            </button>
            {start.left && <p role="status">{start.left.message}</p>}
        </>
    );
}
