import { Either } from '@shared/resilience/Either.ts';

import type { TownMatchFrame } from '../match-protocol.ts';
import type { TownMatchIdentity, TownMatchState } from '../town-match.ts';
import {
    isLaterCheckpoint,
    sameCheckpoint,
    sameRoster,
    validateCheckpointProposal,
    validateCheckpointSuccession
} from './checkpoint-policy.ts';
import { TownAgreementWait } from './town-agreement-wait.ts';

export interface TownMatchAuthority {
    readonly epoch: number;
    readonly sessionId: string;
    readonly members: readonly TownMatchIdentity[];
}
export interface TownCheckpointIdentity {
    readonly epoch: number;
    readonly sequence: number;
    readonly digest: string;
}
export interface TownCheckpoint extends TownCheckpointIdentity {
    readonly state: TownMatchState;
}

export namespace TownMatchCheckpoints {
    export interface Pending {
        readonly checkpoint: TownCheckpoint;
        readonly acknowledgements: readonly string[];
        readonly commitReceived: boolean;
    }
    export interface RecoveryReport {
        readonly checkpoint: TownCheckpoint;
        readonly committed: boolean;
    }
    export interface State {
        readonly authority: TownMatchAuthority;
        readonly pending: Pending | undefined;
        readonly committed: TownCheckpoint | undefined;
        readonly recovered: boolean;
        readonly recoveryRequired: boolean;
        readonly recoveryCheckpoint: TownCheckpoint | undefined;
        readonly retainedProposals: readonly TownCheckpoint[];
        /** This player follows another host and its own newest state may be behind or ahead of that host's. */
        readonly catchingUp: boolean;
        /**
         * Narrower than catching up: this player's own connection was interrupted, it was replaced as host, or it
         * waited in vain for an agreement under the present host.
         */
        readonly returning: boolean;
        /** This player agreed with nobody for too long under the present host, and now goes on wherever that host is. */
        readonly waitedInVain: boolean;
    }
}

/** Receives decoded values after transport authentication and digest verification. */
export class TownMatchCheckpoints {
    private readonly localSessionId: string;
    private authority: TownMatchAuthority;
    private pending: TownMatchCheckpoints.Pending | undefined;
    private committed: TownCheckpoint | undefined;
    private recoverySessions = new Set<string>();
    private recoveryRequired = false;
    private retainedProposals: readonly TownCheckpoint[] = [];
    private recoveryCheckpoint: TownCheckpoint | undefined;
    private recoveryCommitWitness = false;
    private resynchronizing = false;
    private wasAway = false;
    private readonly wait = new TownAgreementWait();
    private hostInOtherMatch = false;
    private waitsForForgetfulHost = false;
    private agreedUnderHost = false;

    constructor(authority: TownMatchAuthority, localSessionId: string) {
        this.authority = authority;
        this.localSessionId = localSessionId;
    }

    getState(): TownMatchCheckpoints.State {
        const recoveryMembers = this.authority.members.filter((member) =>
            this.recoveryCheckpoint?.state.members.some((previous) =>
                previous.sessionId === member.sessionId && previous.id === member.id
            )
        );
        return {
            authority: this.authority,
            pending: this.pending,
            committed: this.committed,
            recoveryRequired: this.recoveryRequired,
            recoveryCheckpoint: this.recoveryCheckpoint,
            retainedProposals: this.retainedProposals,
            catchingUp: (this.resynchronizing || this.lostTouch) && this.localSessionId !== this.authority.sessionId,
            waitedInVain: this.wait.inVain && this.localSessionId !== this.authority.sessionId,
            returning: this.lostTouch && this.localSessionId !== this.authority.sessionId,
            recovered: this.recoveryCommitWitness && recoveryMembers.length >= 2 &&
                recoveryMembers.some((member) => member.sessionId === this.authority.sessionId) &&
                recoveryMembers.every((member) => this.recoverySessions.has(member.sessionId))
        };
    }

    recoveryReport(confirmationStalled: boolean): TownMatchCheckpoints.RecoveryReport | undefined {
        // Peers can observe different roster transitions while holding the same certified state.
        const checkpoint = this.recoveryRequired
            ? this.recoveryCheckpoint
            : confirmationStalled
            ? this.committed
            : undefined;
        return checkpoint ? { checkpoint, committed: checkpoint === this.committed } : undefined;
    }

    propose(checkpoint: TownCheckpoint, senderId: string): Either<string, boolean> {
        const decision = validateCheckpointProposal({ checkpoint, senderId, state: this.getState() });
        if (!decision.right) {
            return decision;
        }
        this.retainPendingProposal();
        this.pending = { checkpoint, acknowledgements: [], commitReceived: false };
        return Either.ofRight(true);
    }

    acknowledge(checkpoint: TownCheckpointIdentity, senderId: string): Either<string, boolean> {
        if (!this.authority.members.some((member) => member.sessionId === senderId)) {
            return Either.ofLeft('Only a current player session may acknowledge the checkpoint.');
        }
        if (sameCheckpoint(this.committed, checkpoint)) {
            return Either.ofRight(false);
        }
        if (!this.pending || !sameCheckpoint(this.pending.checkpoint, checkpoint)) {
            return Either.ofLeft('The acknowledgement does not name the outstanding checkpoint.');
        }
        this.pending = {
            ...this.pending,
            acknowledgements: [...new Set([...this.pending.acknowledgements, senderId])]
        };
        return Either.ofRight(this.commitAcknowledged());
    }

    commit(checkpoint: TownCheckpointIdentity, senderId: string): Either<string, boolean> {
        if (senderId !== this.authority.sessionId || checkpoint.epoch !== this.authority.epoch) {
            return Either.ofLeft('Only the current appointed director may commit a checkpoint.');
        }
        if (sameCheckpoint(this.committed, checkpoint)) {
            return Either.ofRight(false);
        }
        if (!this.pending || !sameCheckpoint(this.pending.checkpoint, checkpoint)) {
            return Either.ofLeft('The commit does not name the outstanding checkpoint.');
        }
        this.pending = { ...this.pending, commitReceived: true };
        return Either.ofRight(this.commitAcknowledged());
    }

    changeAuthority(authority: TownMatchAuthority): Either<string, boolean> {
        if (
            authority.epoch < this.authority.epoch ||
            (authority.epoch === this.authority.epoch && authority.sessionId !== this.authority.sessionId)
        ) {
            return Either.ofLeft('An older or conflicting appointment cannot replace current authority.');
        }
        if (authority.epoch === this.authority.epoch && sameRoster(authority.members, this.authority.members)) {
            return Either.ofRight(false);
        }
        // Only a host the others could not reach is replaced, whatever it still confirmed to itself meanwhile.
        this.wasAway ||= this.authority.sessionId === this.localSessionId &&
            authority.sessionId !== this.localSessionId;
        if (authority.epoch !== this.authority.epoch) {
            this.wait.restart();
            this.waitsForForgetfulHost = false;
            this.agreedUnderHost = false;
        }
        this.authority = authority;
        this.retainPendingProposal();
        this.recoverySessions.clear();
        this.recoveryCheckpoint = this.recoveryCheckpoint ?? this.committed;
        this.recoveryCommitWitness = false;
        this.recoveryRequired = true;
        return Either.ofRight(true);
    }

    interruptTransport(): void {
        if (this.localSessionId !== this.authority.sessionId) {
            this.retainPendingProposal();
        }
        this.wasAway = true;
    }

    recover(senderId: string, checkpoint: TownCheckpointIdentity, committed: boolean): Either<string, boolean> {
        if (
            !this.recoveryRequired && this.pending && !this.pending.commitReceived && committed &&
            senderId === this.authority.sessionId && senderId !== this.localSessionId &&
            sameCheckpoint(this.committed, checkpoint)
        ) {
            // The director returned to our committed point after a roster change only it observed.
            // Keep the old proposal until a newer one arrives; its replacement needs a fresh quorum.
            this.resynchronizing = true;
            return Either.ofRight(false);
        }
        const candidate = [this.recoveryCheckpoint, ...this.retainedProposals].find((retained) =>
            sameCheckpoint(retained, checkpoint)
        );
        if (
            this.authority.members.length < 2 ||
            !this.authority.members.some((member) => member.sessionId === senderId) ||
            !candidate?.state.members.some((member) => member.sessionId === senderId)
        ) {
            return Either.ofLeft('Recovery reports must come from current sessions that held the named checkpoint.');
        }
        if (!sameCheckpoint(this.recoveryCheckpoint, checkpoint)) {
            const previous = this.recoveryCheckpoint;
            if (
                !committed ||
                (previous && !isLaterCheckpoint(candidate, previous)) ||
                validateCheckpointSuccession({ previous, next: candidate, wasAway: this.lostTouch }).length > 0
            ) {
                return Either.ofLeft(
                    'Recovery must name committed state or a locally verified proposal with a commit witness.'
                );
            }
            this.recoveryCheckpoint = candidate;
            this.pending = undefined;
            this.recoverySessions.clear();
            this.recoveryCommitWitness = false;
        }
        this.recoverySessions.add(senderId);
        this.recoveryCommitWitness ||= committed;
        return Either.ofRight(this.getState().recovered);
    }

    /** A page without an agreement for too long follows the host, so no single page can stop the others for good. */
    observeWait(now: number): void {
        const waiting = this.differsFromHost || this.pending !== undefined;
        this.wait.observe(waiting && this.localSessionId !== this.authority.sessionId, now);
    }

    /** The page cannot hear the host, so this time does not count. */
    interruptWait(): void {
        this.wait.restart();
    }

    /**
     * Under one appointment, only a host whose page was loaded again leaves a match that has not ended, or numbers the
     * next one below it: its device's clock was set back.
     */
    observeHostMatch({ epoch, matchId, sequence }: Pick<TownMatchFrame, 'epoch' | 'matchId' | 'sequence'>): void {
        const known = this.committed;
        const forgotten = known !== undefined && known.epoch === epoch && known.state.matchId !== matchId &&
            (sequence < known.sequence || (known.state.phase !== 'finished' && known.state.phase !== 'interrupted'));
        if (forgotten && !this.waitsForForgetfulHost) {
            this.waitsForForgetfulHost = true;
            // The host gets the whole wait to see this page's state, whatever the page waited for before.
            this.wait.restart();
        }
        this.hostInOtherMatch = forgotten;
    }

    /**
     * The confirmed state, while this player and the host do not agree. That the host reported the same state does not
     * matter: its page can have been loaded again since.
     */
    readStateToShowHost(confirmationStalled: boolean): TownCheckpoint | undefined {
        if (this.authority.sessionId === this.localSessionId || !(this.differsFromHost || confirmationStalled)) {
            return undefined;
        }
        return this.recoveryCommitWitness ? this.recoveryCheckpoint : this.committed;
    }

    /**
     * As host, goes on from a later state that a player shows; without it the others would refuse this host's. Once
     * others have agreed under this host, it is not behind and takes nothing.
     */
    adoptShownState(checkpoint: TownCheckpoint, senderId: string): boolean {
        const known = this.recoveryCheckpoint ?? this.committed;
        const { members, epoch, sessionId } = this.authority;
        if (
            sessionId !== this.localSessionId || this.agreedUnderHost || checkpoint.epoch > epoch ||
            !members.some((member) => member.sessionId === senderId) ||
            !checkpoint.state.members.some((member) => member.sessionId === senderId) ||
            (known && !isLaterCheckpoint(checkpoint, known))
        ) {
            return false;
        }
        this.settleOn(checkpoint);
        return true;
    }

    private get differsFromHost(): boolean {
        return this.recoveryRequired || this.hostInOtherMatch;
    }

    private get lostTouch(): boolean {
        return this.wasAway || this.wait.inVain;
    }

    private retainPendingProposal(): void {
        const pending = this.pending?.checkpoint;
        const latest = this.retainedProposals[0];
        if (
            pending &&
            (!latest || isLaterCheckpoint(pending, latest)) &&
            validateCheckpointSuccession({ previous: latest, next: pending, wasAway: this.lostTouch }).length === 0
        ) {
            this.retainedProposals = [pending, ...this.retainedProposals].slice(0, 2);
        }
        this.pending = undefined;
    }

    get acknowledgedByAll(): boolean {
        const pending = this.pending;
        return !!pending &&
            this.authority.members.every((member) => pending.acknowledgements.includes(member.sessionId));
    }

    private commitAcknowledged(): boolean {
        const pending = this.pending;
        if (!pending?.commitReceived || !this.acknowledgedByAll) {
            return false;
        }
        this.settleOn(pending.checkpoint);
        this.agreedUnderHost ||= pending.checkpoint.state.members.length > 1;
        return true;
    }

    private settleOn(checkpoint: TownCheckpoint): void {
        this.committed = checkpoint;
        this.pending = undefined;
        this.retainedProposals = [];
        this.recoverySessions.clear();
        this.recoveryCheckpoint = undefined;
        this.recoveryCommitWitness = false;
        this.recoveryRequired = false;
        this.resynchronizing = false;
        this.wasAway = false;
        this.hostInOtherMatch = false;
        this.waitsForForgetfulHost = false;
        this.wait.restart();
    }
}
