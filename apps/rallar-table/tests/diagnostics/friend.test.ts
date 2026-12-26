import { expect, it } from 'vitest';

import type { RallarAuthChangeListener } from '@shared-web/browser/session/rallar-auth-facade.ts';
import type { RallarGameSendResult } from '@shared-web/game/mod.ts';

import { createMessageDelivery } from '../../../../packages/tests/shared-web/messages/test-message-delivery.ts';
import { FriendDiagnostics, friendReport } from '../../src/diagnostics/friend.ts';

it('reports only successful network sends and keeps the last observation age after a failure', async () => {
    let now = 1000;
    const friend = new FriendDiagnostics(false, true, () => now);
    friend.observeSend(Promise.resolve({ status: 'sent', transport: 'rtc' }));
    await Promise.resolve();
    now += 33000;
    friend.observeSend(Promise.resolve({ status: 'failed', transport: 'ws', reason: 'private endpoint' }));
    friend.observeSend(Promise.resolve({ status: 'sent', transport: 'local' }));
    const queued = createMessageDelivery('ws', { kind: 'admitted', durable: false, queuedAttempts: 1 });
    friend.observeSend(Promise.resolve({
        status: 'sent',
        transport: 'director-relay',
        relay: { status: 'sent', ws: queued.handle }
    }));
    await Promise.resolve();
    const report = friend.report(now);
    expect(report).toContain('Director send · WebRTC · stale · 33s ago');
    expect(report.join('\n')).not.toContain('private endpoint');
});

it('ending the login clears the preview even if an earlier send later succeeds', async () => {
    const listeners = new Set<RallarAuthChangeListener>();
    const friend = new FriendDiagnostics(true, true, () => 100);
    const stop = friend.attach({
        onChange(listener) {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        }
    });
    try {
        const pending = Promise.withResolvers<RallarGameSendResult>();
        friend.observeSend(pending.promise);
        friend.accepted(12);
        expect(friendReport(100).join('\n')).toContain('Revision 12');
        for (const listener of listeners) {
            await listener({ authenticated: false, reason: 'logout' });
        }
        pending.resolve({ status: 'sent', transport: 'ws' });
        await pending.promise;
        expect(friendReport(200)).toEqual(['Friend · not applicable']);
    }
    finally {
        stop();
    }
});
