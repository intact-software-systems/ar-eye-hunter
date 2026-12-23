import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { validateWsQueueBoxServerRecipientAuthority } from '@shared/services/ws-queue-box-server/scope/requires-ws-queue-box-server-recipient-scope.ts';
import { validateScopedRecipientTarget } from '@shared/services/ws-queue-box-server/scope/validate-scoped-recipient-target.ts';

const SCOPE = { applicationId: 'app', workspaceId: 'workspace' };
const ROW_KEY = { topicId: 'app.crdt', resourceId: 'update', contextId: 'alice' };
const MESSAGE: ALMessage = {
    id: { v: 4, msgId: 'update', ts: 1, senderId: 'server', traceId: 'trace' },
    route: ROW_KEY,
    targets: { mode: 'broadcast', scope: 'principal', principalRef: { ...SCOPE, principalId: 'alice' } },
    payload: { typeId: 'rallar.crdt.update.v1', contentType: 'application/json', resource: '{}' }
};

describe('principal broadcast authority', () => {
    it.each([
        { principalTargetId: undefined, issues: [] },
        { principalTargetId: 'alice', issues: [] },
        { principalTargetId: 'bob', issues: ['Direct broadcast row principal differs from captured authority'] }
    ])('checks a captured principal target of $principalTargetId against the broadcast', ({ principalTargetId, issues }) => {
        const authority = { admittedAudience: ['alice-session'], recipientScope: SCOPE, principalTargetId };

        expect(validateWsQueueBoxServerRecipientAuthority(MESSAGE, authority, ROW_KEY)).toEqual(issues);
    });

    it('refuses a principal target on a unicast', () => {
        const unicast: ALMessage = { ...MESSAGE, targets: { mode: 'unicast', toPeerId: 'alice' } };
        const authority = { admittedAudience: ['alice'], recipientScope: SCOPE, principalTargetId: 'alice' };

        expect(validateWsQueueBoxServerRecipientAuthority(unicast, authority, ROW_KEY)).toEqual([
            'Only a direct principal broadcast or an account view names a principal target'
        ]);
    });

    it.each([
        { principalTargetId: undefined, issues: [] },
        { principalTargetId: 'alice', issues: [] },
        { principalTargetId: 'bob', issues: ['Persisted scoped recipient differs from direct broadcast target'] }
    ])('checks a stored recipient\'s principal target of $principalTargetId against the broadcast', ({ principalTargetId, issues }) => {
        const recipient = { peerId: 'alice-session', connectionId: 'alice-session', scope: SCOPE, principalTargetId };

        expect(validateScopedRecipientTarget({ message: MESSAGE, referenceKey: ROW_KEY, ...recipient })).toEqual(issues);
    });
});
