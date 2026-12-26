import { expect, it } from 'vitest';

import { readAccountParty, readFriendConsent, readFriendParty } from '@shared-server/rallar-system/room-events/invitations/account-party.ts';

import { createResourceInboxTestStorage } from '../../../queuebox/resource-inbox-test-storage.ts';
import { createRuntime, ref } from '../../parties/party-service-fixture.ts';

it('resolves leaders privately, requires mutual consent and binds changes to roster revision only', async () => {
    const storage = await createResourceInboxTestStorage('account_party_consent');
    try {
        const fixture = await createRuntime(storage, 3);
        const scope = { applicationId: ref.applicationId, workspaceId: ref.workspaceId };
        expect(await readFriendConsent(fixture, 'alice', 'carol')).toBeNull();
        expect(await readFriendConsent(fixture, 'alice', 'bob')).not.toBeNull();
        expect(await readFriendParty(fixture, scope, 'bob')).toBeNull();
        await fixture.run(fixture.command('alice', 'create', { ref, expectedRosterRevision: null, intent: { action: 'create' } }));
        expect(await readFriendParty(fixture, scope, 'alice')).toEqual(ref);
        expect(await readFriendParty(fixture, { ...scope, workspaceId: 'another' }, 'alice')).toBeNull();
        const initial = await readAccountParty(fixture, ref);
        expect(initial).toMatchObject({ leader: 'alice', members: ['alice'] });
        expect(initial?.fences).toHaveLength(1);
        await fixture.run(fixture.command('alice', 'invite', {
            ref,
            expectedRosterRevision: 0,
            intent: { action: 'invite', principalId: 'bob', invitationId: 'join' }
        }));
        const invited = await readAccountParty(fixture, ref);
        expect(invited?.revision).toBe(initial?.revision);
        expect(invited?.fences).not.toEqual(initial?.fences);
        await fixture.run(fixture.command('bob', 'accept', {
            ref,
            expectedRosterRevision: null,
            intent: { action: 'accept', invitationId: 'join' }
        }));
        expect((await readAccountParty(fixture, ref))?.revision).not.toBe(initial?.revision);
        expect(await readFriendParty(fixture, scope, 'bob')).toBeNull();
    }
    finally {
        await storage.close();
    }
});
