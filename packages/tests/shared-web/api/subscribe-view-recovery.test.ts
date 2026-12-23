import { expect, it } from 'vitest';

import { subscribeViewRecovery } from '@shared-web/browser/api/subscribe-view-recovery.ts';
import type { RallarRoomPresenceRestoreEvent } from '@shared-web/browser/rooms/rallar-room-contracts.ts';

const roomRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };

it('reads the view again once the page is back in its room, where it missed what the room was sent meanwhile', () => {
    let restores: ((event: RallarRoomPresenceRestoreEvent) => void) | undefined;
    let reads = 0;
    const stop = subscribeViewRecovery({
        browser: {
            session: () => undefined,
            messages: { ws: { onMessage: () => () => {} } }
        },
        rooms: {
            onPresenceRestore: (listener) => {
                restores = listener;
                return () => {
                    restores = undefined;
                };
            }
        },
        changed: () => {
            reads += 1;
        }
    });

    restores?.({ roomRef, status: 'retrying', error: new Error('unavailable') });
    expect(reads).toBe(0);
    restores?.({ roomRef, status: 'restored', error: undefined });
    expect(reads).toBe(1);

    stop();
    expect(restores).toBeUndefined();
});
