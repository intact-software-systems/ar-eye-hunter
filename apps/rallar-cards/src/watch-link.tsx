import { useEffect, useState } from 'react';

import { readTemporaryGameLink, toTemporaryGameLink } from '@shared-react/temporary-game/temporary-game-link.ts';
import { hashRoomInvitationSecret } from '@shared/api/room-guests/invitation.ts';
import { scope } from './hearts/hearts-view.ts';

export function WatchLink({ invitation }: { readonly invitation: string; }) {
    const [watch, setWatch] = useState('');
    useEffect(() => {
        const player = readTemporaryGameLink(invitation, location.href, scope);
        const controller = new AbortController();
        if (player) {
            void hashRoomInvitationSecret(player.secret).then((secret) => {
                if (!controller.signal.aborted) {
                    setWatch(toTemporaryGameLink(location.href, player.roomRef, { kind: 'join', secret }));
                }
            });
        }
        return () => controller.abort();
    }, [invitation]);
    return watch
        ? (
            <details>
                <summary>Invite one watcher</summary>
                <label>
                    Watch link<input readOnly value={watch} onFocus={(event) => event.target.select()} />
                </label>
            </details>
        )
        : null;
}
