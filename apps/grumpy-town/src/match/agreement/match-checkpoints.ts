import { Either } from '@shared/resilience/Either.ts';

import type { TownMatchFrame } from '../match-protocol.ts';
import type { TownMatchIdentity, TownMatchState } from '../town-match.ts';
import {
    isLaterCheckpoint,
    sameCheckpoint,
    sameRoster,
    validateCheckpointProposal
} from './checkpoint-policy.ts';
import { isShownStateAhead } from './is-shown-state-ahead.ts';
import {
    canHostGoOnFrom,
    computeRetainedProposals,
    isAcknowledgedByAll,
    isFromParticipant,
    isReportedByEveryone
} from './recovery-policy.ts';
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
    /** Each player's latest acknowledgement of a proposal not seen here yet: direct links keep no order between senders. */
    private readonly earlyAcknowledgements = new Map<string, TownCheckpointIdentity>();
    private recoverySessions = new Set<string>();
    private recoveryRequired = false;
    private retainedProposals: readonly TownCheckpoint[] = [];
    private recoveryCheckpoint: TownCheckpoint | undefined;
    private recoveryCommitWitness = false;
    private resynchronizing = false;
    private wasAway = false;
    private readonly wait = new TownAgreementWait();
    private readonly waitForReports = new TownAgreementWait();
    private agreedUnderHost = false;

    constructor(authority: TownMatchAuthority, localSessionId: string) {
        this.authority = authority;
        this.localSessionId = localSessionId;
    }

    getState(): TownMatchCheckpoints.State {
        return {
            authority: this.authority,
            pending: this.pending,
            committed: this.committed,
            recoveryRequired: this.recoveryRequired,
            recoveryCheckpoint: this.recoveryCheckpoint,
            retainedProposals: this.retainedProposals,
            catchingUp: (this.resynchronizing || this.lostTouch) && !this.hosts,
            waitedInVain: this.wait.inVain,
            returning: this.lostTouch && !this.hosts,
            recovered: this.waitForReports.inVain || isReportedByEveryone({
                authority: this.authority,
                checkpoint: this.recoveryCheckpoint,
                confirmed: this.recoveryCommitWitness,
                reportedBy: this.recoverySessions
            })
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
        const acknowledgements = [...this.earlyAcknowledgements]
            .filter(([, acknowledged]) => sameCheckpoint(acknowledged, checkpoint))
            .map(([sessionId]) => sessionId);
        this.pending = { checkpoint, acknowledgements, commitReceived: false };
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
            const earlier = this.earlyAcknowledgements.get(senderId);
            if (!earlier || isLaterCheckpoint(checkpoint, earlier)) {
                this.earlyAcknowledgements.set(senderId, checkpoint);
            }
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
        this.wasAway ||= this.hosts && authority.sessionId !== this.localSessionId;
        if (authority.epoch !== this.authority.epoch) {
            this.wait.restart();
            this.agreedUnderHost = false;
        }
        this.waitForReports.restart();
        this.authority = authority;
        this.retainPendingProposal();
        this.earlyAcknowledgements.clear();
        this.recoverySessions.clear();
        this.recoveryCheckpoint = this.recoveryCheckpoint ?? this.committed;
        this.recoveryCommitWitness = false;
        this.recoveryRequired = true;
        return Either.ofRight(true);
    }

    interruptTransport(): void {
        if (!this.hosts) {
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
        if (!isFromParticipant(candidate, this.authority, senderId)) {
            return Either.ofLeft('Recovery reports must come from current sessions that held the named checkpoint.');
        }
        if (!sameCheckpoint(this.recoveryCheckpoint, checkpoint)) {
            const previous = this.recoveryCheckpoint;
            // This player already accepted the proposal, so only its place in time is left to judge.
            if (!committed || (previous && !isLaterCheckpoint(candidate, previous))) {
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

    /**
     * No single page can stop the others for good. A page without an agreement for too long follows the host. A host
     * stops waiting for reports, because a page that was loaded again has no state to report; it still confirms nothing
     * without the answer of everyone who is there.
     */
    observeWait(now: number): void {
        this.wait.observe(!this.hosts && (this.differsFromHost || this.pending !== undefined), now);
        this.waitForReports.observe(
            canHostGoOnFrom(this.recoveryCheckpoint, this.authority, this.localSessionId),
            now
        );
    }

    /** The page cannot hear the host, so this time does not count. */
    interruptWait(): void {
        this.wait.interrupt();
        this.waitForReports.interrupt();
    }

    observeHostMatch(proposal: Pick<TownMatchFrame, 'epoch' | 'matchId' | 'sequence'>): void {
        this.wait.observeHostMatch(this.committed, proposal);
    }

    /**
     * The confirmed state, while this player and the host do not agree. That the host reported the same state does not
     * matter: its page can have been loaded again since.
     */
    readStateToShowHost(confirmationStalled: boolean): TownCheckpoint | undefined {
        if (this.hosts || !(this.differsFromHost || confirmationStalled)) {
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
        const { authority } = this;
        if (
            !this.hosts || this.agreedUnderHost || !isShownStateAhead({ checkpoint, senderId, authority, known })
        ) {
            return false;
        }
        this.settleOn(checkpoint);
        return true;
    }

    private get hosts(): boolean {
        return this.localSessionId === this.authority.sessionId;
    }

    private get differsFromHost(): boolean {
        return this.recoveryRequired || this.wait.hostInOtherMatch;
    }

    private get lostTouch(): boolean {
        return this.wasAway || this.wait.inVain;
    }

    private retainPendingProposal(): void {
        this.retainedProposals = computeRetainedProposals(this.retainedProposals, this.pending?.checkpoint);
        this.pending = undefined;
    }

    get acknowledgedByAll(): boolean {
        return isAcknowledgedByAll(this.authority, this.pending);
    }

    private commitAcknowledged(): boolean {
        const pending = this.pending;
        // A host confirms only what everyone acknowledged. A page that waited in vain takes its word for that: the next
        // proposal can arrive before the others' acknowledgements, time and again.
        if (!pending?.commitReceived || !(this.wait.inVain || this.acknowledgedByAll)) {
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
        this.wait.restart();
        this.waitForReports.restart();
    }
}
