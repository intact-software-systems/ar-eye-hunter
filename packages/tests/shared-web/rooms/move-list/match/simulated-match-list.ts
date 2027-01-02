import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';
import type { RoomMatchRules, StartedRoomMatch } from '@shared-web/browser/rooms/move-list/match/room-match-state.ts';
import { RallarRoomMatch } from '@shared-web/browser/rooms/move-list/rallar-room-match.ts';
import type { RallarRoomMoveList } from '@shared-web/browser/rooms/move-list/rallar-room-move-list.ts';
import type { RoomMoveListPlace } from '@shared-web/browser/rooms/move-list/room-move-list-place.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { computeRoomMoveListChange } from '@shared/api/room-move-lists/compute-room-move-list-change.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import { toRoomMoveList, type RoomMoveListRecord } from '@shared/api/room-move-lists/room-move-list-record.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import { computeRolledValues } from '@shared/api/room-move-lists/room-roll.ts';
import { toRoomShare, type RoomShare, type RoomSharesRecord } from '@shared/api/room-move-lists/room-shares.ts';
import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

import { createManualTimers } from '../../../../shared/resilience/manual-timers.ts';
import { COURT_MATCH_ID, toCourtRoomSnapshot } from '../../../../shared/to-court-room-snapshot.ts';
import { createGroupSnapshotFixture } from '../../../authoritative-group-fixtures.ts';

const ROOM = { applicationId: 'games', workspaceId: 'default', groupId: 'court' };
const LEASE_MS = 120_000;
/** The stored end of a change whose attempts the server used up; its request id gets it for ever. */
const EXHAUSTED = {
    type: 'api-mutation-failure',
    version: 'canonical.v2',
    code: 'app-inbox-retry-exhausted',
    status: 503,
    message: 'AppInbox processing exhausted its retry budget',
    issues: null,
    denial: null,
    retry: { kind: 'exhausted', retryAfterMs: null, attempts: 20, lane: null, queueAgeMs: null, dueAgeMs: null }
};
const COURT = toCourtRoomSnapshot(createGroupSnapshotFixture({ ...ROOM, sessionIds: ['ada', 'ben'] }));

/** A court with six places that starts with two players or more. */
export const PARTY_COURT = toPartySize(toCourtRoomSnapshot(createGroupSnapshotFixture({ ...ROOM, sessionIds: ['ada', 'ben', 'cleo'] }), 2), 6);

/** A room of no event with these players, and with eve, who watches. */
export function createWatchedRoom(players: readonly string[], maxMembers: number): GroupSnapshot {
    const room = createGroupSnapshotFixture({ ...ROOM, sessionIds: [...players, 'eve'] });
    const members = room.members.map((member) => member.principalId === 'eve' ? { ...member, role: 'spectator' as const } : member);
    return toPartySize({ ...room, members }, maxMembers);
}

function toPartySize(snapshot: GroupSnapshot, maxMembers: number): GroupSnapshot {
    return { ...snapshot, group: { ...snapshot.group, maxMembers } };
}

/** The seat of the first `won` move ranks first. */
export function rankWinner(moves: readonly RoomMoveList.Move[], { seats }: StartedRoomMatch): readonly number[] | null {
    const winner = moves.find(({ value }) => value === 'won')?.seat;
    return winner === undefined ? null : seats.map(({ seat }) => seat === winner ? 1 : 2);
}

/** One player's open page of the match. */
class MatchPage {
    readonly match: RallarRoomMatch;
    readonly roomListeners = new Set<() => void>();
    isSocketOpen = true;
    /** Whether the room that every page sees has this page's session. */
    isInRoom = true;
    /** Whether the server sees this page's session in the room. */
    isPresent = true;
    /** What the server does with this page's next changes. */
    connection: 'answers' | 'loses-answers' | 'unreachable' | 'exhausts-retries' = 'answers';
    /** While set, the server's answers wait for it. */
    heldAnswer: Promise<void> | null = null;
    /** How often this page asked for its share. */
    shareReads = 0;
    hearsNotices = true;
    private readonly name: string;
    private readonly court: SimulatedCourt;
    private listener: ((update: RoomMoveListPlace.Update) => void) | null = null;
    private seen = 0;
    private seenOpenedAtEpochMs = 0;

    constructor(court: SimulatedCourt, name: string, rules: Omit<RoomMatchRules, 'rulesId'>) {
        this.court = court;
        this.name = name;
        this.match = new RallarRoomMatch({
            list: this.toList(),
            timers: court.timers,
            session: () => ({ clientId: name, sessionId: name }) as AuthSession,
            readSnapshot: () => court.snapshot,
            nowEpochMs: () => court.timers.nowMs(),
            isSocketOpen: () => this.isSocketOpen,
            onRoomChange: (listener) => {
                this.roomListeners.add(listener);
                return () => this.roomListeners.delete(listener);
            }
        }, { rulesId: 'rules@1', ...rules });
    }

    /** What this page lacks of the list, as a page reads it after a notice. */
    read(): void {
        const { record, moves } = this.court;
        if (this.isSocketOpen && this.listener) {
            if (record && record.openedAtEpochMs !== this.seenOpenedAtEpochMs) {
                this.seen = 0;
                this.seenOpenedAtEpochMs = record.openedAtEpochMs;
            }
            this.listener({
                status: 'current',
                place: 'server',
                list: record && toRoomMoveList(record),
                moves: moves.slice(this.seen)
            });
            this.seen = moves.length;
        }
    }

    /** The last read failed. */
    failRead(error: string): void {
        this.listener?.({ status: 'stale', place: 'server', error, hostReturnsByEpochMs: null });
    }

    setSocketOpen(isOpen: boolean): void {
        this.isSocketOpen = isOpen;
        this.roomListeners.forEach((listener) => listener());
        this.read();
    }

    setInRoom(isInRoom: boolean): void {
        this.isInRoom = isInRoom;
        this.court.tellRoomChange();
    }

    private toList(): RallarRoomMatch.Dependencies['list'] {
        const change = async ({ requestId, signal: _signal, ...fields }: { readonly requestId: string; readonly signal?: AbortSignal; }) =>
            this.court.change(this, { by: this.name, requestId, change: fields as RoomMoveListChange });
        return {
            open: change as RallarRoomMoveList['open'],
            append: change as RallarRoomMoveList['append'],
            deal: change as RallarRoomMoveList['deal'],
            pass: change as RallarRoomMoveList['pass'],
            report: change as RallarRoomMoveList['report'],
            readShare: (deal, { signal } = {}) => {
                this.shareReads += 1;
                return Promise.race([this.court.readShare(this, this.name, deal), rejectOnAbort(signal)]);
            },
            watch: (listener) => {
                this.listener = listener;
                this.court.timers.schedule(() => this.read(), 10);
                return () => this.listener = null;
            },
            close: () => {}
        };
    }
}

function rejectOnAbort(signal: AbortSignal | undefined): Promise<never> {
    return new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason), { once: true }));
}

interface SentChange {
    readonly by: string;
    readonly requestId: string;
    readonly change: RoomMoveListChange;
}

/** A room, an event's court unless the test gives another, and its list on the server, which decides by the server's own rule. */
export class SimulatedCourt {
    readonly timers = createManualTimers(1_000);
    readonly sent: SentChange[] = [];
    record: RoomMoveListRecord | null = null;
    moves: RoomMoveList.Move[] = [];
    /** The server's shares by the number of their deal. Dealt values go out in the order they were asked. */
    readonly shares = new Map<number, RoomSharesRecord>();
    private readonly random = createSeededRandom(1);
    private readonly room: GroupSnapshot;
    readonly pages = new Map<string, MatchPage>();
    private readonly answers = new Map<string, RoomMoveListChange.Outcome>();
    private readonly exhaustedRequestIds = new Set<string>();

    constructor(room: GroupSnapshot = COURT) {
        this.room = room;
    }

    /** The room with the sessions of the open pages, which renew their leases. */
    get snapshot(): GroupSnapshot {
        const activeSessions = this.room.activeSessions.filter(({ principalId }) => {
            const page = this.pages.get(principalId);
            return page?.isSocketOpen && page.isInRoom;
        });
        return { ...this.room, activeSessions: activeSessions.map((session) => ({ ...session, expiresAtEpochMs: this.timers.nowMs() + LEASE_MS })) };
    }

    /** What the server knows of it, which can be more than the pages were told. */
    private get serverSnapshot(): GroupSnapshot {
        const { snapshot } = this;
        return { ...snapshot, activeSessions: snapshot.activeSessions.filter(({ principalId }) => this.pages.get(principalId)?.isPresent) };
    }

    open(name: string, rules: Partial<RoomMatchRules> = {}): MatchPage {
        const page = new MatchPage(this, name, { matchId: COURT_MATCH_ID, computeRanks: rankWinner, ...rules });
        this.pages.set(name, page);
        this.tellRoomChange();
        return page;
    }

    async openBoth(): Promise<readonly [MatchPage, MatchPage]> {
        const pages = [this.open('ada'), this.open('ben')] as const;
        await this.advance(1_000);
        return pages;
    }

    close(name: string): void {
        this.pages.get(name)!.match.close();
        this.pages.delete(name);
        this.tellRoomChange();
    }

    view(name: string): RoomMatchView {
        return this.pages.get(name)!.match.getView();
    }

    async start(name: string): Promise<void> {
        this.pages.get(name)!.match.start();
        await this.advance(100);
    }

    async play(name: string, value: ApiJsonValue): Promise<void> {
        this.pages.get(name)!.match.play(value);
        await this.advance(100);
    }

    sentBy(name: string, action: RoomMoveListChange['action']): readonly SentChange[] {
        return this.sent.filter(({ by, change }) => by === name && change.action === action);
    }

    async advance(ms: number): Promise<void> {
        for (let left = ms; left > 0; left -= 100) {
            await this.timers.advance(Math.min(left, 100));
            await new Promise<void>((resolve) => setImmediate(resolve));
        }
    }

    async readShare(page: MatchPage, name: string, deal: number): Promise<RoomShare> {
        if (page.connection !== 'answers') {
            throw new TypeError('fetch failed');
        }
        const share = toRoomShare(this.shares.get(deal)!, this.record!.seats.find(({ principalId }) => principalId === name)!.seat);
        await page.heldAnswer;
        return share;
    }

    async change(page: MatchPage, sent: SentChange): Promise<RoomMoveListChange.Outcome> {
        this.sent.push(sent);
        if (page.connection === 'unreachable') {
            throw new TypeError('fetch failed');
        }
        if (page.connection === 'exhausts-retries') {
            this.exhaustedRequestIds.add(sent.requestId);
        }
        if (this.exhaustedRequestIds.has(sent.requestId)) {
            throw new ApiHttpError('POST', '/move-list', 503, JSON.stringify(EXHAUSTED));
        }
        const outcome = this.answers.get(sent.requestId) ?? this.decide(sent);
        this.answers.set(sent.requestId, outcome);
        await page.heldAnswer;
        if (page.connection === 'loses-answers') {
            throw new TypeError('fetch failed');
        }
        return outcome;
    }

    /** Takes a change by the server's rule, and tells every open page. */
    decide({ by, change }: Pick<SentChange, 'by' | 'change'>): RoomMoveListChange.Outcome {
        const { outcome, write } = computeRoomMoveListChange(
            {
                snapshot: this.serverSnapshot,
                nowEpochMs: this.timers.nowMs(),
                list: this.record,
                hidden: {
                    shuffled: change.action === 'deal' ? change.values : null,
                    rolled: change.action === 'append' && change.roll ? computeRolledValues(change.roll, this.random) : null,
                    shares: this.shares.get(resolveNamedDeal(change)) ?? null
                }
            },
            { roomRef: ROOM, principalId: by, sessionId: by },
            change
        );
        if (write) {
            this.record = write.list;
            this.moves = write.move ? [...this.moves, write.move] : change.action === 'open' ? [] : this.moves;
            if (change.action === 'open') {
                this.shares.clear();
            }
            if (write.shares) {
                this.shares.set(write.shares.deal, write.shares);
            }
            this.timers.schedule(() => [...this.pages.values()].filter((page) => page.hearsNotices).forEach((page) => page.read()), 10);
        }
        return outcome;
    }

    tellRoomChange(): void {
        this.pages.forEach(({ roomListeners }) => roomListeners.forEach((listener) => listener()));
    }
}

function resolveNamedDeal(change: RoomMoveListChange): number {
    return change.action === 'pass' ? change.deal : change.action === 'append' ? (change.proof ?? change.take)?.deal ?? 0 : 0;
}
