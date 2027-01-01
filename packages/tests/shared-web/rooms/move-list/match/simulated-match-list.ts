import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';
import type { RoomMatchRules } from '@shared-web/browser/rooms/move-list/match/room-match-state.ts';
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

import { createManualTimers } from '../../../../shared/resilience/manual-timers.ts';
import { COURT_MATCH_ID, toCourtRoomSnapshot } from '../../../../shared/to-court-room-snapshot.ts';
import { createGroupSnapshotFixture } from '../../../authoritative-group-fixtures.ts';

const ROOM = { applicationId: 'games', workspaceId: 'default', groupId: 'court' };
const LEASE_MS = 120_000;
const PLAYERS = ['ada', 'ben'];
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
const COURT = toCourtRoomSnapshot(createGroupSnapshotFixture({ ...ROOM, sessionIds: PLAYERS }));

/** The seat of the first `won` move ranks first. */
export function rankWinner(moves: readonly RoomMoveList.Move[]): readonly number[] | null {
    const winner = moves.find(({ value }) => value === 'won')?.seat;
    return winner === undefined ? null : PLAYERS.map((_, index) => index + 1 === winner ? 1 : 2);
}

/** One player's open page of the match. */
class MatchPage {
    readonly match: RallarRoomMatch;
    readonly roomListeners = new Set<() => void>();
    isSocketOpen = true;
    /** Whether the server sees this page's session in the room. */
    isPresent = true;
    /** What the server does with this page's next changes. */
    connection: 'answers' | 'loses-answers' | 'unreachable' | 'exhausts-retries' = 'answers';
    /** While set, the server's answers wait for it. */
    heldAnswer: Promise<void> | null = null;
    hearsNotices = true;
    private readonly name: string;
    private readonly court: SimulatedCourt;
    private listener: ((update: RoomMoveListPlace.Update) => void) | null = null;
    private seen = 0;

    constructor(court: SimulatedCourt, name: string, computeRanks: RoomMatchRules['computeRanks']) {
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
        }, { matchId: COURT_MATCH_ID, rulesId: 'rules@1', computeRanks });
    }

    /** What this page lacks of the list, as a page reads it after a notice. */
    read(): void {
        const { record, moves } = this.court;
        if (this.isSocketOpen && this.listener) {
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

    private toList(): Pick<RallarRoomMoveList, 'open' | 'append' | 'report' | 'watch' | 'close'> {
        const change = async ({ requestId, signal: _signal, ...fields }: { readonly requestId: string; readonly signal?: AbortSignal; }) =>
            this.court.change(this, { by: this.name, requestId, change: fields as RoomMoveListChange });
        return {
            open: change as RallarRoomMoveList['open'],
            append: change as RallarRoomMoveList['append'],
            report: change as RallarRoomMoveList['report'],
            watch: (listener) => {
                this.listener = listener;
                this.court.timers.schedule(() => this.read(), 10);
                return () => this.listener = null;
            },
            close: () => {}
        };
    }
}

interface SentChange {
    readonly by: string;
    readonly requestId: string;
    readonly change: RoomMoveListChange;
}

/** An event's court room and its list on the server, which decides by the server's own rule. */
export class SimulatedCourt {
    readonly timers = createManualTimers(1_000);
    readonly sent: SentChange[] = [];
    record: RoomMoveListRecord | null = null;
    moves: RoomMoveList.Move[] = [];
    private readonly pages = new Map<string, MatchPage>();
    private readonly answers = new Map<string, RoomMoveListChange.Outcome>();
    private readonly exhaustedRequestIds = new Set<string>();

    /** The room with the sessions of the open pages, which renew their leases. */
    get snapshot(): GroupSnapshot {
        const activeSessions = COURT.activeSessions.filter(({ principalId }) => {
            const page = this.pages.get(principalId);
            return page?.isPresent && page.isSocketOpen;
        });
        return { ...COURT, activeSessions: activeSessions.map((session) => ({ ...session, expiresAtEpochMs: this.timers.nowMs() + LEASE_MS })) };
    }

    open(name: string, computeRanks: RoomMatchRules['computeRanks'] = rankWinner): MatchPage {
        const page = new MatchPage(this, name, computeRanks);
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

    async play(name: string, value: ApiJsonValue, alertSeats?: readonly number[]): Promise<void> {
        this.pages.get(name)!.match.play(value, alertSeats);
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
            { snapshot: this.snapshot, nowEpochMs: this.timers.nowMs(), list: this.record },
            { roomRef: ROOM, principalId: by, sessionId: by },
            change
        );
        if (write) {
            this.record = write.list;
            this.moves = write.move ? [...this.moves, write.move] : this.moves;
            this.timers.schedule(() => [...this.pages.values()].filter((page) => page.hearsNotices).forEach((page) => page.read()), 10);
        }
        return outcome;
    }

    private tellRoomChange(): void {
        this.pages.forEach(({ roomListeners }) => roomListeners.forEach((listener) => listener()));
    }
}
