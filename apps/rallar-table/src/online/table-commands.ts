import type { RallarGameSendResult } from '@shared-web/game/mod.ts';

import type { TurnState } from '../table-match.ts';
import type { TableIntent, TableSnapshot } from './table-protocol.ts';

export type TableAction<A> = { readonly kind: 'ready' | 'resign' | 'rematch'; } | {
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
    private missedTurn: Pick<TableIntent<A>, 'matchId' | 'revision'> | undefined;

    constructor(dependencies: TableCommands.Dependencies<A>) {
        this.dependencies = dependencies;
    }

    get waiting(): boolean {
        return !!this.pending || !!this.readiness;
    }

    get status(): string {
        return this.message;
    }

    get moveError(): string | undefined {
        return this.missedTurn ? 'Move not sent. Try again when both players are connected.' : undefined;
    }

    reportMissedTurn(snapshot: TableSnapshot<P> | undefined): void {
        if (snapshot?.phase === 'active' && !this.waiting && !this.dependencies.signal.aborted) {
            this.missedTurn = { matchId: snapshot.match.id, revision: snapshot.match.revision };
        }
    }

    needsReconciliation(): boolean {
        const now = this.dependencies.now();
        const timeoutMs = this.dependencies.timeoutMs;
        return this.failed || (this.pending?.sentAt !== undefined && now - this.pending.sentAt >= timeoutMs) ||
            (this.readiness?.sentAt !== undefined && now - this.readiness.sentAt >= timeoutMs);
    }

    submit(snapshot: TableSnapshot<P>, action: TableAction<A>): void {
        this.message = '';
        if (action.kind === 'turn') {
            this.missedTurn = undefined;
        }
        const intent: TableIntent<A> = {
            ...action,
            id: this.dependencies.newId(),
            matchId: snapshot.match.id,
            revision: snapshot.match.revision,
            game: snapshot.game,
            version: snapshot.version
        };
        this.send(intent);
    }

    confirm(snapshot: TableSnapshot<P>, recovering: boolean): string | undefined {
        if (
            this.missedTurn &&
            (this.missedTurn.matchId !== snapshot.match.id || this.missedTurn.revision !== snapshot.match.revision)
        ) {
            this.missedTurn = undefined;
        }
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
            this.submit(snapshot, { kind: 'ready' });
        }
        else if (this.readiness.sentAt === undefined) {
            this.send(this.readiness.intent);
        }
    }

    retryAfterSync(): void {
        const pending = this.readiness ?? this.pending;
        if (pending && pending.sentAt === undefined) {
            this.send(pending.intent);
        }
    }

    stop(): void {
        this.pending = undefined;
        this.readiness = undefined;
        this.failed = false;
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
