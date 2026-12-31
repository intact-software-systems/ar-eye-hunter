import type { TemporaryGame, TemporaryGameTurn } from '@shared-server/game/temporary-game.ts';
import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import { hasExactKeys, requireExactKeys, requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';
import { readActiveGroupSessionRole } from '@shared/api/group-spectating.ts';
import {
    decodeRallarParticipantPrincipalId,
    readRallarGameParticipants
} from '@shared/rallar-game/read-rallar-game-participants.ts';
import type { RallarGameParticipant } from '@shared/rallar-game/rematch.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { Either } from '@shared/resilience/Either.ts';
import { randomInt } from 'node:crypto';

import {
    canReadPrompt,
    decodeSketchRound,
    guesses,
    isDrawing,
    isGuess,
    roundLength,
    sketchScope,
    type SketchRound,
    type SketchView
} from '../sketch.ts';

const prompts = ['boat', 'star', 'tree', 'fish', 'house', 'sun', 'key', 'apple', 'heart', 'moon', 'bird', 'cup'];

interface SketchState {
    readonly groupId: string;
    readonly artist: RallarGameParticipant;
    readonly guesser: RallarGameParticipant;
    readonly prompt: string;
    readonly round: SketchRound;
}

function decodeParticipant(value: unknown): RallarGameParticipant {
    const row = requireRecord(value, 'Player');
    requireExactKeys(row, ['sessionId', 'participationKey'], 'Player');
    const { sessionId, participationKey } = row;
    requireString(sessionId, 'Session');
    requireString(participationKey, 'Membership');
    return { sessionId, participationKey };
}

type SketchSeats =
    | {
        readonly role: 'artist';
        readonly artist: RallarGameParticipant;
        readonly guesser: RallarGameParticipant | undefined;
    }
    | { readonly role: 'guesser' | 'watcher' | 'waiting'; };

function readSeats({ snapshot, now, sessionId, state }: TemporaryGameTurn<SketchState>): SketchSeats {
    const active = readRallarGameParticipants(snapshot, now);
    const owner = snapshot.group.ownerPrincipalId;
    const artist = active.find((player) =>
        snapshot.activeSessions.some((s) => s.sessionId === player.sessionId && s.principalId === owner)
    );
    const guesser = active.find((player) =>
        snapshot.activeSessions.some((s) => s.sessionId === player.sessionId && s.principalId !== owner)
    );
    if (artist?.sessionId === sessionId && (!state || jsonEquals(state.artist, artist))) {
        return { role: 'artist', artist, guesser };
    }
    if (guesser?.sessionId === sessionId && (!state || jsonEquals(state.guesser, guesser))) {
        return { role: 'guesser' };
    }
    return {
        role: readActiveGroupSessionRole(snapshot, sessionId, now) === 'spectator' ? 'watcher' : 'waiting'
    };
}

export const sketchGame: TemporaryGame<SketchState> = {
    binding: { ...sketchScope, namespace: 'rallar-party', storeName: 'sketch' },
    decode(value, room) {
        const row = requireRecord(value, 'Sketch save');
        requireExactKeys(row, ['groupId', 'artist', 'guesser', 'prompt', 'round'], 'Sketch save');
        const { groupId, prompt } = row;
        const artist = decodeParticipant(row.artist);
        const guesser = decodeParticipant(row.guesser);
        if (
            room.applicationId !== sketchScope.applicationId || room.workspaceId !== sketchScope.workspaceId ||
            groupId !== room.groupId || artist.sessionId === guesser.sessionId ||
            decodeRallarParticipantPrincipalId(artist, room) === decodeRallarParticipantPrincipalId(guesser, room) ||
            typeof prompt !== 'string' || !prompts.includes(prompt)
        ) {
            throw new TypeError('Invalid Sketch save');
        }
        return { groupId, artist, guesser, prompt, round: decodeSketchRound(row.round) };
    },
    clock: {
        deadline: ({ groupId, round }) =>
            round.outcome === 'open' ? { groupId, occurrence: groupId, due: round.closes } : null,
        close: (state) =>
            state.round.outcome !== 'open' ? null : ({ ...state, round: { ...state.round, outcome: 'timeout' } })
    },
    materialize: (action) =>
        isApiJsonObject(action) && action.kind === 'start' ? prompts[randomInt(prompts.length)]! : null,
    compute(turn, action, facts) {
        const { state, now, snapshot } = turn;
        const seat = readSeats(turn);
        if (!isApiJsonObject(action) || snapshot.group.eventRoom) {
            return Either.ofLeft('Invalid action');
        }
        if (!state) {
            if (
                seat.role !== 'artist' || !seat.guesser || action.kind !== 'start' || !hasExactKeys(action, ['kind']) ||
                typeof facts !== 'string' || !prompts.includes(facts)
            ) {
                return Either.ofLeft('The host needs a guesser to start.');
            }
            return Either.ofRight({
                groupId: snapshot.group.groupId,
                artist: seat.artist,
                guesser: seat.guesser,
                prompt: facts,
                round: { opens: now, closes: now + roundLength, pixels: null, attempts: 0, outcome: 'open' }
            });
        }
        const { round } = state;
        if (now < round.opens || now >= round.closes || round.outcome !== 'open') {
            return Either.ofLeft('The round has ended.');
        }
        if (
            seat.role === 'artist' && !round.pixels && action.kind === 'share' &&
            hasExactKeys(action, ['kind', 'pixels']) && isDrawing(action.pixels)
        ) {
            return Either.ofRight({ ...state, round: { ...round, pixels: action.pixels } });
        }
        if (
            seat.role === 'guesser' && round.pixels && action.kind === 'guess' &&
            hasExactKeys(action, ['kind', 'word']) && isGuess(action.word)
        ) {
            const attempts = round.attempts + 1;
            const outcome = action.word === state.prompt ? 'solved' : attempts === guesses ? 'missed' : 'open';
            return Either.ofRight({ ...state, round: { ...round, attempts, outcome } });
        }
        return Either.ofLeft('This action is unavailable.');
    },
    view(turn): SketchView {
        const seat = readSeats(turn);
        const { state } = turn;
        const { role } = seat;
        const ready = !state && seat.role === 'artist' && !!seat.guesser;
        if (!state || role === 'waiting') {
            return { role, ready, prompt: null, round: null };
        }
        const { round } = state;
        const reveal = canReadPrompt(role, round);
        return { role, ready, prompt: reveal ? state.prompt : null, round };
    }
};
