import { useEffect, useState } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import { readALTargetGroupRef } from '@shared/al-contracts/al-contract.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import { KeyedRateLimiter } from '@shared/cache/keyed-rate-limiter.ts';

import { isReaction, reactions, type Reaction } from '../reactions.ts';
import type { NightDisplay } from '../server/night-display.ts';
import { sendToDisplay } from './request-display.ts';

export function Burst({ reaction }: { readonly reaction: Reaction | 'arrival'; }) {
    return (
        <div className="burst" role="status" aria-label={reaction}>
            {reaction === 'arrival' ? '👋 Player joined' : reactions[reaction]}
        </div>
    );
}

export function Reactions({ view }: { readonly view: RoomEvent.View; }) {
    const { lobby, isOrganizer, principalId } = view;
    const [channel] = useState(() => rallar.rooms.session(lobby).message<Reaction>('night-reaction'));
    const [burst, set] = useState<NightDisplay['burst']>();
    const [limit] = useState(() => new KeyedRateLimiter({ maxKeys: 24, burst: 3, refillWindowMs: 4500 }));
    const [lifetime] = useState(() => new AbortController());

    // Effects are fleeting. A missing screen or disconnected peer must not interrupt play.
    async function showOnTv(reaction: Reaction | 'arrival') {
        try {
            await sendToDisplay(lobby.groupId, { kind: 'react', reaction }, lifetime.signal);
        }
        catch {
            // A display is optional.
        }
    }

    useEffect(() => () => lifetime.abort(), [lifetime]);
    useEffect(() =>
        channel.onWs((reaction, message) => {
            const target = readALTargetGroupRef(message.raw);
            if (
                target && isSameGroupRef(target, lobby) && message.senderId !== principalId &&
                isReaction(reaction) && limit.allowAt(message.senderId, Date.now(), 1)
            ) {
                set({ id: crypto.randomUUID(), reaction });
            }
        }), [channel, lobby, principalId, limit]);

    useEffect(() =>
        rallar.rooms.onEvent(() => {
            set({ id: crypto.randomUUID(), reaction: 'arrival' });
            if (isOrganizer) {
                void showOnTv('arrival');
            }
        }, { roomRef: lobby, eventTypes: ['member-joined'] }), [lobby, isOrganizer]);

    function send(reaction: Reaction) {
        if (limit.allowAt(principalId, Date.now(), 1)) {
            set({ id: crypto.randomUUID(), reaction });
            void channel.sendWs(reaction, { ttlMs: 3000, ack: 'none', reliability: 'best-effort' }).catch(() => {});
            void showOnTv(reaction);
        }
    }
    return (
        <div className="reactions" role="group" aria-label="Reactions">
            {Object.entries(reactions).map(([name, symbol]) =>
                isReaction(name) &&
                <button key={name} aria-label={'Send ' + name} onClick={() => send(name)}>{symbol}</button>
            )}
            {burst && <Burst key={burst.id} reaction={burst.reaction} />}
        </div>
    );
}
