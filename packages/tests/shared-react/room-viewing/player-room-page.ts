import { act, createElement, StrictMode, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { vi } from 'vitest';

import { RoomViewingPanel } from '@shared-react/room-viewing/room-viewing-panel.tsx';
import { useRoomViewing } from '@shared-react/room-viewing/use-room-viewing.ts';
import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupMember, GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import type { RoomGuestLease } from '@shared/api/room-guests/invitation.ts';

import { ViewPushBrowser } from '../../shared-web/api/view-push-browser.ts';
import { createGroupSnapshotFixture } from '../../shared-web/authoritative-group-fixtures.ts';

const FAR_EPOCH_MS = 9_999_999_999_999;
const ada: AuthSession = { clientId: 'ada', username: 'ada', sessionId: 'ada', accessToken: 'token', expiresAtEpochMs: FAR_EPOCH_MS };

export const ROOM_ONE = { applicationId: 'club', workspaceId: 'hall', groupId: 'one' };
export const WHAT_VIEWERS_SEE = 'Viewers see the score and no hands.';

interface Match {
    readonly score: string;
    readonly hand: string;
}

interface ShownMatch extends Match {
    readonly room: GroupRef;
    readonly subjectId: string;
}

/** The page of the player Ada, who entered first, and the server's side of her rooms. Ben is the other player. */
export class PlayerRoomPage {
    readonly container = document.createElement('div');
    /** The public views that left the page, as `room subject score`. */
    readonly sent: string[] = [];
    readonly changes: { readonly room: string; readonly action: string; readonly subjectId?: string; }[] = [];
    readCount = 0;
    subjectId: string | null = null;
    agreed: string[] = [];
    withdrawalCount = 0;
    /** What the next change waits for, before the server answers it. */
    beforeAnswer: () => Promise<void> = async () => undefined;
    beforeRead: () => Promise<void> = async () => undefined;
    refusal: string | null = null;
    /** Undefined while the page does not know the server's time. */
    serverEpochMs: number | undefined = 2;
    guestLease: RoomGuestLease | undefined;
    private role: GroupMember['role'] = 'owner';
    private readonly root = createRoot(this.container);
    private readonly push = new ViewPushBrowser(() => ada);
    readonly browser = {
        session: () => ada,
        deadlineAfter: () => this.serverEpochMs,
        auth: { onChange: () => () => undefined },
        ws: this.push.ws,
        messages: { ...this.push.messages, room: (input: { roomRef?: GroupRef; }) => this.toChannel(input.roomRef!) as never },
        rooms: { ...this.push.rooms, session: (room: GroupRef) => ({ snapshot: () => this.toSnapshot(room) }) }
    };
    private room: GroupRef = ROOM_ONE;

    constructor() {
        vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
        document.body.append(this.container);
        configureApiClient({ apiBaseUrl: '' });
        vi.stubGlobal('fetch', this.fetch);
    }

    async show({ room = ROOM_ONE, subjectId = 'match-1', score = '0-0', hand = 'secret' }: Partial<ShownMatch> = {}): Promise<void> {
        this.room = room;
        await this.render(createElement(Page, { browser: this.browser, room, subjectId, match: { score, hand } }));
    }

    async render(page: ReactElement): Promise<void> {
        await act(async () => this.root.render(createElement(StrictMode, null, page)));
    }

    /** Another player decides, comes or goes: the server changes and the room's page hears of it. */
    async change(change: Partial<Pick<PlayerRoomPage, 'subjectId' | 'agreed' | 'withdrawalCount'>>): Promise<void> {
        Object.assign(this, change);
        await act(async () => this.push.returnTo(this.room));
    }

    async becomeSpectator(): Promise<void> {
        this.role = 'spectator';
        await act(async () => this.push.showRoom(this.toSnapshot(this.room)));
    }

    async press(name: string): Promise<void> {
        await act(async () => this.button(name)!.click());
    }

    async close(): Promise<void> {
        await act(async () => this.root.unmount());
        this.container.remove();
        configureApiClient({});
    }

    button(name: string): HTMLButtonElement | undefined {
        return [...this.container.querySelectorAll('button')].find(({ textContent }) => textContent === name);
    }

    buttons(): readonly string[] {
        return [...this.container.querySelectorAll('button')].map(({ textContent }) => textContent ?? '');
    }

    text(role: 'status' | 'alert'): string | undefined {
        return this.container.querySelector(`[role=${role}]`)?.textContent ?? undefined;
    }

    link(): string | undefined {
        return this.container.querySelector('input')?.value;
    }

    /** What a closed panel shows. */
    line(): string | null {
        return this.container.querySelector('summary')!.textContent;
    }

    private readonly fetch = async (path: string, init: RequestInit = {}): Promise<Response> => {
        const room = /groups\/([^/]+)\//u.exec(path)![1]!;
        if (init.method !== 'POST') {
            this.readCount++;
            await this.beforeRead();
            return Response.json(this.toView());
        }
        const { action, subjectId } = JSON.parse(String(init.body));
        this.changes.push({ room, action, ...(subjectId ? { subjectId } : {}) });
        await Promise.race([this.beforeAnswer(), rejectOnAbort(init.signal!)]);
        if (this.refusal) {
            return Response.json({ status: 'refused', code: this.refusal });
        }
        if (action === 'agree') {
            this.agreed = [...this.subjectId === subjectId ? this.agreed : [], 'ada'];
            this.subjectId = subjectId;
            return Response.json({ status: 'agreed' });
        }
        this.withdrawalCount++;
        this.agreed = this.agreed.filter((player) => player !== 'ada');
        return Response.json({ status: 'withdrawn' });
    };

    private toView() {
        const isSpectator = this.role === 'spectator';
        const playerCount = isSpectator ? 1 : 2;
        const open = this.agreed.length === playerCount;
        return {
            subjectId: this.subjectId,
            agreed: this.agreed.includes('ada'),
            agreedCount: this.agreed.length,
            playerCount,
            open,
            viewingId: open && !isSpectator ? 'viewing-1' : null,
            choiceToken: `${this.role}-${this.withdrawalCount}`
        };
    }

    private toSnapshot(room: GroupRef): GroupSnapshot {
        const snapshot = createGroupSnapshotFixture({ ...room, workspaceId: room.workspaceId!, sessionIds: ['ada', 'ben'] });
        return {
            ...snapshot,
            members: snapshot.members.map((member) =>
                member.principalId === 'ada' ? { ...member, role: this.role, guestLease: this.guestLease } as GroupMember : member
            ),
            activeSessions: snapshot.activeSessions.map((session) => ({ ...session, expiresAtEpochMs: FAR_EPOCH_MS }))
        };
    }

    private toChannel(room: GroupRef) {
        return {
            onWs: () => () => undefined,
            send: async ({ subjectId, view }: { subjectId: string; view: object; }) => {
                this.sent.push(`${room.groupId} ${subjectId} ${JSON.stringify(view)}`);
                return { cancel: () => undefined };
            }
        };
    }
}

/** As the browser does with a request that its page gives up. */
function rejectOnAbort(signal: AbortSignal): Promise<never> {
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
}

interface PageProps {
    readonly browser: Parameters<typeof useRoomViewing>[0]['browser'];
    readonly room: GroupRef;
    readonly subjectId: string;
    readonly match: Match;
}

function Page({ browser, room, subjectId, match }: PageProps) {
    const viewing = useRoomViewing({ browser, room: { ...room }, toView: ({ score }: Match) => ({ score }), subjectId, state: match });
    return createElement(RoomViewingPanel, { viewing, whatViewersSee: WHAT_VIEWERS_SEE, viewerPage: '/watch' });
}
