import { useEffect, useState } from 'react';

import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { EventGuestGrants } from '@shared-web/browser/rooms/events/event-guest-grants.ts';
import { findStateGroup } from '@shared-web/browser/state-read/state-snapshot-http-api.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';

export function CafeHeader({ showTv = false }: { readonly showTv?: boolean; }) {
    return (
        <div className="brand">
            <strong>Rallar</strong>
            {showTv
                ? <a href="/tv">Show on TV</a>
                : <span>Invite only</span>}
        </div>
    );
}

function usePlayers(lobby: GroupRef, revision: number) {
    const [room] = useState(() => rallar.rooms.session(lobby));
    const [grants] = useState(() => new EventGuestGrants(lobby, browserCredentialStore));
    const [snapshot, set] = useState(() => room.snapshot());
    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        let generation = 0;
        async function refresh() {
            const read = ++generation;
            try {
                // Claiming a seat changes the active room. Keep the portraits scoped to the evening.
                const authSession = await grants.lobbySession(rallar.session(), signal);
                const next = await findStateGroup(room.roomRef.groupId, room.roomRef, { authSession, signal });
                if (!signal.aborted && read === generation) {
                    set(next);
                }
            }
            catch {
                if (!signal.aborted && read === generation) {
                    set(undefined);
                }
            }
        }
        void refresh();
        const unsubscribe = rallar.rooms.onEvent(refresh, {
            roomRef: room.roomRef,
            eventTypes: ['member-joined', 'member-left', 'member-banned', 'member-removed']
        });
        return () => {
            controller.abort();
            unsubscribe();
        };
    }, [room, grants, revision]);
    return snapshot?.members.filter((member) => member.status === 'active').sort((a, b) =>
        (a.joined?.atEpochMs ?? 0) - (b.joined?.atEpochMs ?? 0)
    ) ?? [];
}

export function Players({ view, name }: { readonly view: RoomEvent.View; readonly name: string; }) {
    const members = usePlayers(view.lobby, view.revision);
    return (
        <div className="players" aria-live="polite">
            {members.map(({ principalId, guestLease }, index) => {
                const self = principalId === view.principalId;
                return (
                    <div key={principalId} className="player">
                        <span className="portrait" data-face={index} aria-hidden="true" />
                        <bdi>{self ? name : guestLease?.displayName ?? 'Guest'}</bdi>
                        {self && view.isOrganizer && <span className="crown" aria-label="Host">♛</span>}
                    </div>
                );
            })}
        </div>
    );
}
