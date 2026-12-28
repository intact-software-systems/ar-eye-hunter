import { vi } from 'vitest';

import type { PartyServiceFixture } from '../../parties/party-service-fixture.ts';

export function beforeNextCommit(fixture: Pick<PartyServiceFixture, 'queue'>, intervene: () => Promise<void> | void) {
    const { inbox } = fixture.queue;
    const commit = inbox.commit.bind(inbox);
    vi.spyOn(inbox, 'commit').mockImplementationOnce(async (context, result, write) => {
        await intervene();
        return commit(context, result, write);
    });
}
