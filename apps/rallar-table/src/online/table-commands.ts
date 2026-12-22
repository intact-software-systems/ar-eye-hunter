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

    submit(snapshot: TableSnapshot<P>, action: TableAction<A>): void {
        this.message = '';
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

    confirm(snapshot: TableSnapshot<P>, recovering: boolean): void {
        this.pending = this.confirmPending(this.pending, snapshot, recovering);
        this.readiness = this.confirmPending(this.readiness, snapshot, recovering);
        if (recovering) {
            this.failed = false;
        }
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

    private confirmPending(
        pending: PendingIntent<A> | undefined,
        snapshot: TableSnapshot<P>,
        recovering: boolean
    ): PendingIntent<A> | undefined {
        if (!pending) {
            return undefined;
        }
        const acknowledgement = snapshot.acknowledgements.find((ack) =>
            ack.principalId === this.dependencies.principal && ack.matchId === pending.intent.matchId &&
            ack.id === pending.intent.id && ack.kind === pending.intent.kind
        );
        if (acknowledgement) {
            this.message = acknowledgement.accepted ? '' : acknowledgement.reason;
            return undefined;
        }
        return recovering ? { ...pending, sentAt: undefined } : pending;
    }
}
