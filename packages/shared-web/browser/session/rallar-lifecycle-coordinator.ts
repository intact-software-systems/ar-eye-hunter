import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';

/** Starts a `disconnected` event's reason when its server clock ended: hidden, frozen, or too long without a good answer. */
export const SERVER_CLOCK_ENDED_REASON_PREFIX = 'server-clock-ended: ';

/** A `disconnected` event's reason when the page gave up reconnecting its socket. */
export const RECONNECT_EXHAUSTED_REASON = 'reconnect-exhausted';

/**
 * Why a connection ended: the session's own disconnect, its server clock's lifetime, with the reason that ended it, the
 * server giving its socket to a later connect of the same session, or its client giving up reconnecting the socket.
 */
export type RallarConnectionEnd =
    | Readonly<{ kind: 'disconnect'; }>
    | Readonly<{ kind: 'server-clock-ended'; reason: string; }>
    | Readonly<{ kind: 'connection-replaced'; }>
    | Readonly<{ kind: 'reconnect-exhausted'; }>;

/** One ordered participant in the browser session connect/disconnect lifecycle. */
export interface RallarLifecycleParticipant {
    readonly id: string;
    readonly order: number;
    attach?(ctx: ApiMiddleware): void;
    connected?(): void;
    detach?(ctx?: ApiMiddleware): void;
    disconnected?(end: RallarConnectionEnd): void;
    /** The session asked to disconnect. It is told even when its connection had already ended, which ends nothing. */
    disconnectRequested?(): void;
}

export interface RallarLifecycleCoordinator {
    register(participant: RallarLifecycleParticipant): void;
    attach(ctx: ApiMiddleware): void;
    connected(): void;
    detach(ctx?: ApiMiddleware): void;
    disconnected(end: RallarConnectionEnd): void;
    disconnectRequested(): void;
}

export function createRallarLifecycleCoordinator(): RallarLifecycleCoordinator {
    const participants = new Map<string, RallarLifecycleParticipant>();

    const ordered = (): readonly RallarLifecycleParticipant[] =>
        [...participants.values()].sort((left, right) => left.order - right.order);

    return {
        register: (participant): void => {
            if (participants.has(participant.id)) {
                throw new Error(
                    `Duplicate Rallar lifecycle participant: ${participant.id}`
                );
            }
            participants.set(participant.id, participant);
        },
        attach: (ctx): void => {
            for (const participant of ordered()) {
                participant.attach?.(ctx);
            }
        },
        connected: (): void => {
            for (const participant of ordered()) {
                participant.connected?.();
            }
        },
        detach: (ctx): void => {
            runLifecycleParticipantPhase(ordered(), (participant) => participant.detach?.(ctx));
        },
        disconnected: (end): void => {
            runLifecycleParticipantPhase(ordered(), (participant) => participant.disconnected?.(end));
        },
        disconnectRequested: (): void => {
            runLifecycleParticipantPhase(ordered(), (participant) => participant.disconnectRequested?.());
        }
    };
}

function runLifecycleParticipantPhase(
    participants: readonly RallarLifecycleParticipant[],
    phase: (participant: RallarLifecycleParticipant) => void
): void {
    let firstError: Error | undefined;
    for (const participant of participants) {
        try {
            phase(participant);
        }
        catch (error) {
            firstError ??= error instanceof Error
                ? error
                : new Error('Rallar lifecycle participant failed.');
        }
    }
    if (firstError !== undefined) {
        throw firstError;
    }
}
