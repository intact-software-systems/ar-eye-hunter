import { expect, it, vi } from 'vitest';

import { PartyOfferReader } from '@shared-server/rallar-system/parties/party-offer-reader.ts';
import { decodePartyRequest, type PartyRequest } from '@shared/api/parties/party-request.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';

import { createResourceInboxTestStorage } from '../../queuebox/resource-inbox-test-storage.ts';
import { createRuntime, ref } from './party-service-fixture.ts';

const scope = { applicationId: 'game', workspaceId: 'default' };

it('rejects aliases outside the approved selection, missing revisions and attempts to identify other players', () => {
    const intent = { action: 'set-offer-alias', expectedPartyRevision: 2, alias: 'Otter' };
    const request = { ref, expectedRosterRevision: 1, intent };
    expect(decodePartyRequest(request)).toEqual(request);
    for (const change of [{ principalId: 'other' }, { alias: 'my-private-roster' }, { expectedPartyRevision: null }]) {
        expect(() => decodePartyRequest({ ...request, intent: { ...intent, ...change } })).toThrow();
    }
    expect(() => decodePartyRequest({ ...request, expectedRosterRevision: null })).toThrow();
});

it('fences party publication and voluntary alias changes by audience, membership and leadership in AppInbox', async () => {
    const storage = await createResourceInboxTestStorage('party_offers');
    try {
        const fixture = await createRuntime(storage, 4);
        const reader = new PartyOfferReader(fixture.runtime, fixture.parties, { defaultMaxMembers: 4, maxMembersByApplication: {} });
        const settings = async (actor: string) => (await reader.readSettings(scope, actor)).settings!;
        const offers = () => reader.readOffers(scope, 'carol');
        let sequence = 0;
        const change = async (actor: string, intent: PartyRequest['intent'], expectedRosterRevision: number | null = 1) =>
            await fixture.run(fixture.command(actor, 'change-' + ++sequence, { ref, expectedRosterRevision, intent }));
        await change('alice', { action: 'create' }, null);
        await change('alice', { action: 'invite', principalId: 'bob', invitationId: 'invite-bob' }, 0);
        await change('bob', { action: 'accept', invitationId: 'invite-bob' }, null);
        expect(await offers()).toEqual({ offers: [] });
        expect(await reader.readSettings(scope, 'carol')).toEqual({ settings: null });
        const initial = await settings('alice');
        expect(initial).toMatchObject({ published: false, alias: null, rosterRevision: 1, ref });
        const publish = { action: 'publish-offer', expectedPartyRevision: initial.expectedPartyRevision } as const;
        expect((await change('carol', publish))?.code).toBe('member-required');
        expect((await change('bob', publish))?.code).toBe('leader-required');
        expect((await change('alice', publish))?.status).toBe('applied');
        const hidden = { offers: [{ label: 'Party', availability: 'open', aliases: [] }] };
        expect(await offers()).toEqual(hidden);
        const alias = { action: 'set-offer-alias', alias: 'Otter', expectedPartyRevision: (await settings('bob')).expectedPartyRevision } as const;
        expect((await change('bob', alias))?.status).toBe('applied');
        const listed = { offers: [{ label: 'Party', availability: 'open', aliases: ['Otter'] }] };
        expect(await offers()).toEqual(listed);
        expect((await settings('alice')).alias).toBeNull();
        expect((await settings('bob')).alias).toBe('Otter');
        expect(await reader.readOffers({ ...scope, workspaceId: 'other' }, 'carol')).toEqual({ offers: [] });
        expect(await reader.readOffers({ ...scope, applicationId: 'other' }, 'carol')).toEqual({ offers: [] });
        expect(await reader.readOffers(scope, 'inactive')).toEqual({ offers: [] });
        for (const [principalId, blocked] of [['carol', 'alice'], ['bob', 'carol']]) {
            const original = await fixture.profiles.readProfile(principalId);
            const entry = { namespace: 'friends:profiles', key: original.entry!.key, expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP };
            await fixture.runtime.upsert({ ...entry, value: JSON.stringify({ ...original.profile, contacts: [{ principalId: blocked, status: 'blocked' }] }) });
            expect(await offers()).toEqual({ offers: [] });
            await fixture.runtime.upsert({ ...entry, value: original.entry!.value });
            expect(await offers()).toEqual(listed);
        }
        const readPage = fixture.runtime.findEntriesByPrefixPage.bind(fixture.runtime);
        vi.spyOn(fixture.runtime, 'findEntriesByPrefixPage').mockImplementationOnce(async (...page) => {
            const candidates = await readPage(...page);
            await change('bob', { ...alias, alias: null, expectedPartyRevision: (await settings('bob')).expectedPartyRevision });
            return candidates;
        });
        expect(await offers()).toEqual(hidden);
        expect((await change('bob', alias))?.code).toBe('party-changed');
        const pending = { ...alias, expectedPartyRevision: (await settings('bob')).expectedPartyRevision };
        await change('alice', { action: 'hide-offer', expectedPartyRevision: pending.expectedPartyRevision });
        expect(await offers()).toEqual({ offers: [] });
        expect((await change('alice', publish))?.code).toBe('party-changed');
        await change('alice', { ...publish, expectedPartyRevision: (await settings('alice')).expectedPartyRevision });
        expect((await change('bob', pending))?.code).toBe('party-changed');
        await change('bob', { ...alias, expectedPartyRevision: (await settings('bob')).expectedPartyRevision });
        expect(await offers()).toEqual(listed);
        await change('alice', { action: 'transfer', principalId: 'bob' });
        expect(await offers()).toEqual({ offers: [] });
        await change('bob', { ...publish, expectedPartyRevision: (await settings('bob')).expectedPartyRevision }, 2);
        expect(await offers()).toEqual(hidden);
        await change('alice', { action: 'leave' }, 2);
        expect(await offers()).toEqual({ offers: [] });
        expect((await settings('bob')).published).toBe(false);
        const rows = await storage.sql<readonly { ri_resource: string; }[]>`select ri_resource from resource_inbox where ri_topic_id='view.invalidated'`;
        const notices = rows.map((row) => JSON.parse(row.ri_resource)).filter((message) => message.targets.scope === 'world');
        expect(notices.length).toBeGreaterThan(0);
        for (const notice of notices) {
            expect(JSON.parse(notice.payload.resource)).toEqual({
                version: 1,
                resource: 'party-offers',
                scope,
                principalId: null,
                changeId: expect.any(String)
            });
            expect(JSON.stringify(notice)).not.toMatch(/Otter|party-one|alice|bob|carol/);
        }
    }
    finally {
        await storage.close();
    }
}, 30000);
