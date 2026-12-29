import { expect, it, vi } from 'vitest';

import { AuthenticatedResource } from '@shared-web/browser/api/authenticated-resource.ts';
import { readPartyOffers, readPartyOfferSettings } from '@shared-web/browser/parties/party-http-api.ts';
import type { RallarAuthState } from '@shared-web/browser/session/rallar-auth-facade.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { PartyOffers } from '@shared/api/parties/party-offer.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

const scope = { applicationId: 'game', workspaceId: 'default' };
const listed: PartyOffers = { offers: [{ label: 'Party', availability: 'open', aliases: ['Otter'] }] };

it('withdraws public aliases immediately and discards delayed reads across invalidation, offline and logout', async () => {
    let session: AuthSession | undefined = { clientId: 'alice', username: 'alice', sessionId: 'a', accessToken: 'test', expiresAtEpochMs: 9999999999999 };
    let active = true;
    const auth = new SynchronousNotifications<RallarAuthState>((error) => {
        throw error;
    });
    const activity = new SynchronousNotifications<void>((error) => {
        throw error;
    });
    const changes = new SynchronousNotifications<void>((error) => {
        throw error;
    });
    const read = vi.fn(async () => listed);
    const owner = new AuthenticatedResource<PartyOffers, never>({
        auth: { session: () => session, onChange: (listener) => auth.subscribe(listener).unsubscribe },
        activity: { isActive: () => active, onChange: (listener) => activity.subscribe(listener).unsubscribe },
        timers: createDefaultTimers(),
        createId: () => crypto.randomUUID()
    }, {
        scope,
        changeResult: 'read',
        discardOnRefresh: true,
        subscribeRefresh: (listener) => changes.subscribe(listener).unsubscribe
    }, { read });
    try {
        await owner.start();
        expect(owner.getState().view).toEqual(listed);
        const late = Promise.withResolvers<PartyOffers>();
        const started = Promise.withResolvers<void>();
        read.mockImplementationOnce(() => {
            started.resolve();
            return late.promise;
        });
        changes.publishLatest(undefined);
        expect(owner.getState().view).toBeNull();
        await started.promise;
        read.mockResolvedValueOnce({ offers: [] });
        changes.publishLatest(undefined);
        await vi.waitFor(() => expect(owner.getState().view).toEqual({ offers: [] }));
        late.resolve(listed);
        await late.promise;
        expect(owner.getState().view).toEqual({ offers: [] });
        await owner.refresh();
        expect(owner.getState().view).toEqual(listed);
        active = false;
        activity.publishLatest(undefined);
        expect(owner.getState().view).toBeNull();
        active = true;
        activity.publishLatest(undefined);
        await vi.waitFor(() => expect(owner.getState().view).toEqual(listed));
        session = undefined;
        auth.publishLatest({ authenticated: false, reason: 'logout' });
        expect(owner.getState().view).toBeNull();
    }
    finally {
        owner.stop();
    }
});

it('accepts only the bounded offer projection and rejects settings from another workspace', async () => {
    const session = { clientId: 'alice', username: 'alice', sessionId: 'a', accessToken: 'test', expiresAtEpochMs: 9999999999999 };
    const input = { scope, session, signal: new AbortController().signal };
    const settings = { ref: { ...scope, partyId: 'party' }, rosterRevision: 1, expectedPartyRevision: 4, published: true, alias: null };
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json(listed))
        .mockResolvedValueOnce(Response.json({ offers: [{ ...listed.offers[0], principalId: 'alice' }] }))
        .mockResolvedValueOnce(Response.json({ settings }))
        .mockResolvedValueOnce(Response.json({ settings: { ...settings, ref: { ...settings.ref, workspaceId: 'other' } } }));
    vi.stubGlobal('fetch', fetch);
    try {
        expect(await readPartyOffers(input)).toEqual(listed);
        await expect(readPartyOffers(input)).rejects.toThrow(TypeError);
        expect(await readPartyOfferSettings(input)).toEqual({ settings });
        await expect(readPartyOfferSettings(input)).rejects.toThrow(TypeError);
        expect(fetch).toHaveBeenCalledWith('/api/parties/apps/game/workspaces/default/offers', expect.objectContaining({ method: 'GET' }));
        expect(fetch).toHaveBeenCalledWith('/api/parties/apps/game/workspaces/default/offer-settings', expect.objectContaining({ method: 'GET' }));
    }
    finally {
        vi.unstubAllGlobals();
    }
});
