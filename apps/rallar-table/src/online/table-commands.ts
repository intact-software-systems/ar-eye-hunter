import type { RallarGameSendResult } from '@shared-web/game/mod.ts';

import type { TurnState } from '../table-match.ts';
import { seatOf, type TableIntent, type TableSnapshot } from './table-protocol.ts';

export type PlayerAction<A> = { readonly kind: 'resign' | 'rematch'; } | {
    readonly kind: 'turn';
    readonly action: A;
};

interface PendingIntent<A> {
    readonly intent: TableIntent<A>;
    readonly sentAt: number | undefined;
}

export namespace TableCommands {
    export interface Dependencies<A> {
        readonly principal: string;
        readonly signal: AbortSignal;
        readonly timeoutMs: number;
        newId(): string;
        now(): number;
        sendIntent(intent: TableIntent<A>): Promise<RallarGameSendResult>;
    }
}

/** Owns pending readiness and gameplay commands until domain acknowledgement. */
export class TableCommands<P extends TurnState, A> {
    private readonly dependencies: TableCommands.Dependencies<A>;
    private pending: PendingIntent<A> | undefined;
    private readiness: PendingIntent<A> | undefined;
    private failed = false;
    private message = '';

    constructor(dependencies: TableCommands.Dependencies<A>) {
        this.dependencies = dependencies;
    }

    get waiting(): boolean {
        return !!this.pending || !!this.readiness;
    }

    get status(): string {
        return this.message;
    }

    needsReconciliation(): boolean {
        const now = this.dependencies.now();
        const timeoutMs = this.dependencies.timeoutMs;
        return this.failed || (this.pending?.sentAt !== undefined && now - this.pending.sentAt >= timeoutMs) ||
            (this.readiness?.sentAt !== undefined && now - this.readiness.sentAt >= timeoutMs);
    }

    /** The page can offer an action until it shows that a player is gone. Such an action waits for that player. */
    act(snapshot: TableSnapshot<P>, action: PlayerAction<A>, connected: boolean): void {
        if (this.waiting || !isOpenTo(snapshot, this.dependencies.principal, action.kind)) {
            return;
        }
        this.message = '';
        const intent: TableIntent<A> = { ...action, ...this.identify(snapshot) };
        if (connected) {
            this.send(intent);
        }
        else {
            this.pending = { intent, sentAt: undefined };
        }
    }

    confirm(snapshot: TableSnapshot<P>, recovering: boolean): string | undefined {
        if (recovering) {
            this.failed = false;
        }
        for (const slot of ['pending', 'readiness'] as const) {
            const pending = this[slot];
            if (!pending) {
                continue;
            }
            const { intent } = pending;
            const acknowledgement = snapshot.acknowledgements.find((ack) =>
                ack.principalId === this.dependencies.principal && ack.matchId === intent.matchId &&
                ack.id === intent.id && ack.kind === intent.kind
            );
            if (!acknowledgement) {
                if (recovering) {
                    this[slot] = { intent, sentAt: undefined };
                }
                continue;
            }
            this[slot] = undefined;
            this.message = acknowledgement.accepted ? '' : acknowledgement.reason;
            if (
                intent.kind === 'ready' && !acknowledgement.accepted &&
                intent.matchId === snapshot.match.id && intent.revision === snapshot.match.revision
            ) {
                return acknowledgement.reason;
            }
        }
        return undefined;
    }

    confirmReadiness(snapshot: TableSnapshot<P>): void {
        if (!this.readiness) {
            this.message = '';
            this.send({ kind: 'ready', ...this.identify(snapshot) });
        }
        else if (this.readiness.sentAt === undefined) {
            this.send(this.readiness.intent);
        }
    }

    /** Only readiness can be confirmed while the other player is away. */
    sendWaiting(seatsReady: boolean): void {
        const pending = this.readiness ?? (seatsReady ? this.pending : undefined);
        if (pending && pending.sentAt === undefined) {
            this.send(pending.intent);
        }
    }

    stop(): void {
        this.pending = undefined;
        this.readiness = undefined;
        this.failed = false;
    }

    private identify(
        snapshot: TableSnapshot<P>
    ): Pick<TableIntent<A>, 'id' | 'matchId' | 'revision' | 'game' | 'version'> {
        return {
            id: this.dependencies.newId(),
            matchId: snapshot.match.id,
            revision: snapshot.match.revision,
            game: snapshot.game,
            version: snapshot.version
        };
    }

    private send(intent: TableIntent<A>): void {
        const sent = { intent, sentAt: this.dependencies.now() };
        if (intent.kind === 'ready') {
            this.readiness = sent;
        }
        else {
            this.pending = sent;
        }
        void this.dependencies.sendIntent(intent).then((result) => {
            if (result.status !== 'sent') {
                this.sendFailed(sent);
            }
        }).catch(() => this.sendFailed(sent));
    }

    private sendFailed(sent: PendingIntent<A>): void {
        if (!this.dependencies.signal.aborted && (this.pending === sent || this.readiness === sent)) {
            this.failed = true;
        }
    }
}

function isOpenTo(snapshot: TableSnapshot<TurnState>, principal: string, kind: PlayerAction<never>['kind']): boolean {
    const seat = seatOf(snapshot, principal);
    if (seat === undefined) {
        return false;
    }
    if (kind === 'rematch') {
        return snapshot.phase === 'finished' && !snapshot.votes.includes(principal);
    }
    return snapshot.phase === 'active' && (kind === 'resign' || snapshot.match.position.side === seat);
}
