import { Either } from '@shared/resilience/Either.ts';

import type { WorkshopDrawing } from '../workshop-drawing.ts';
import type { WorkshopCommand } from '../workshop-protocol.ts';
import type { WorkshopRole } from '../workshop-role.ts';
import type { WorkshopTransport } from '../workshop-transport.ts';

export namespace WorkshopGuestCommands {
    export interface Dependencies {
        /** The appointment whose host the commands are sent to. */
        readonly director: WorkshopDrawing.Director;
        readonly transport: Pick<WorkshopTransport, 'sendControl'>;
        readonly signal: AbortSignal;
    }
}

interface PendingCommand {
    readonly command: WorkshopCommand;
    readonly settled: (outcome: Either<WorkshopRole.CommandRejection, null>) => void;
}

/** A guest's commands: sent one at a time, in seq order, until the host's state shows each was applied. */
export class WorkshopGuestCommands {
    private readonly dependencies: WorkshopGuestCommands.Dependencies;
    private readonly commands = new Map<number, PendingCommand>();

    constructor(dependencies: WorkshopGuestCommands.Dependencies) {
        this.dependencies = dependencies;
    }

    submit(command: WorkshopCommand): Promise<Either<WorkshopRole.CommandRejection, null>> {
        const settled = Promise.withResolvers<Either<WorkshopRole.CommandRejection, null>>();
        this.commands.set(command.seq, { command, settled: settled.resolve });
        if (this.commands.size === 1) {
            this.resend();
        }
        return settled.promise;
    }

    /** Sends the oldest command the host has not applied yet. */
    resend(): void {
        const pending = this.commands.values().next().value;
        if (pending !== undefined) {
            const { director, transport, signal } = this.dependencies;
            transport.sendControl(
                {
                    type: 'action',
                    directorEpoch: director.epoch,
                    command: pending.command
                },
                [director.sessionId],
                signal
            );
        }
    }

    /** The connection dropped: every command still waiting is refused. */
    interrupt(): void {
        const commands = [...this.commands.values()];
        this.commands.clear();
        for (const pending of commands) {
            pending.settled(Either.ofLeft('drawing-interrupted'));
        }
    }

    /**
     * Resolves the commands up to the seq the host's state shows applied for this guest's join, and fails those of
     * another attempt; the next one waiting is sent.
     */
    settle(epoch: number, applied: number): void {
        const first = this.commands.keys().next().value;
        for (const [seq, pending] of this.commands) {
            if (pending.command.epoch !== epoch) {
                this.commands.delete(seq);
                pending.settled(Either.ofLeft('attempt-changed'));
            }
            else if (seq <= applied) {
                this.commands.delete(seq);
                pending.settled(Either.ofRight(null));
            }
        }
        if (first !== undefined && !this.commands.has(first)) {
            this.resend();
        }
    }
}
