import { RELIC_PROTOCOL_VERSION, type RelicCommand } from '@relic-hunters/mod.ts';
import { startScheduledGameplay } from '@shared-web/browser/rooms/sessions/start-scheduled-gameplay.ts';
import { readGroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';

import type { RelicHuntersRuntime } from '../relic-hunters-runtime.ts';
import type { RelicCommandOutcome } from '../to-relic-command-phase.ts';
import type { RelicCommandDraft } from './relic-command-draft.ts';
import type { RelicExpeditionParticipation } from './relic-expedition-participation.ts';

interface RelicCommandDelivery {
    readonly dependencies: Pick<
        RelicHuntersRuntime.Dependencies,
        'sendWsCommand' | 'sendRestCommand' | 'resetGame' | 'createRequestId' | 'roomState'
    >;
    readonly participation: RelicExpeditionParticipation;
    readonly draft: RelicCommandDraft;
    readonly attempt: RelicHuntersRuntime.Attempt & { readonly roomId: string; };
    isCurrent(): boolean;
}

/** Owns command transport selection; a known WS outcome never starts a second REST write. */
export async function deliverRelicCommand(input: RelicCommandDelivery): Promise<RelicCommandOutcome | undefined> {
    const { attempt, draft, dependencies } = input;
    if (draft.kind === 'reset-expedition') {
        return { transport: 'rest', operation: 'reset', snapshot: await dependencies.resetGame(attempt.roomId) };
    }
    const room = draft.kind === 'start-expedition' ? dependencies.roomState().currentRoom : undefined;
    if (room && readGroupSessionSchedule(room.group.metadata)?.liveStandby) {
        const refusal = await startScheduledGameplay({
            room: room.group,
            session: attempt.session,
            isCurrent: () => input.isCurrent()
        });
        if (refusal) {
            throw new Error(refusal.message);
        }
        if (!input.isCurrent()) {
            return undefined;
        }
    }
    const command: RelicCommand = {
        protocolVersion: RELIC_PROTOCOL_VERSION,
        gameId: attempt.roomId,
        username: attempt.session.username,
        ...draft
    };
    // The server takes no game command from a guest's socket, so a guest's commands all go over REST.
    const delivery = draft.kind === 'join-expedition' || attempt.session.guestRoom
        ? undefined
        : await dependencies.sendWsCommand(attempt.roomId, command);
    if (!input.isCurrent()) {
        return undefined;
    }
    // Admission requires its durable result. An account's other commands use REST only when no WS server is known.
    if (delivery !== undefined) {
        return { transport: 'ws', delivery };
    }
    const snapshot = draft.kind === 'join-expedition'
        ? await input.participation.join(attempt.roomId, attempt.session.sessionId, command)
        : await dependencies.sendRestCommand({
            gameId: attempt.roomId,
            command,
            requestId: dependencies.createRequestId(),
            sessionId: attempt.session.sessionId
        });
    return { transport: 'rest', operation: 'command', snapshot };
}
