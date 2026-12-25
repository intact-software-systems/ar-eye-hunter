import { afterEach, describe } from 'vitest';

import { describeALWorkClaimLapseReleaseContract } from '../../../shared/alm/work/al-work-claim-lapse-release-contract.ts';
import { describeQueueReservationRenewalContract, type RenewalQueue } from '../../../shared/queuebox/queue-reservation-renewal-contract.ts';
import { createPSqlRenewalQueue } from '../../queuebox/p-sql-renewal-queue.ts';
import { createResourceInboxTestStorage, type ResourceInboxTestStorage } from '../../queuebox/resource-inbox-test-storage.ts';

const openStorages: ResourceInboxTestStorage[] = [];

afterEach(async () => {
    await Promise.all(openStorages.splice(0).map(async (storage) => await storage.close()));
});

async function createPostgresRenewalQueue(): Promise<RenewalQueue> {
    const storage = await createResourceInboxTestStorage('queuebox_renewal', 1, 'postgres');
    openStorages.push(storage);
    return createPSqlRenewalQueue(storage.sql);
}

describe.skipIf(process.env.RALLAR_POSTGRES_INTEGRATION !== '1')('Postgres QueueBox reservation renewal', () => {
    describeQueueReservationRenewalContract('PostgreSQL', createPostgresRenewalQueue);

    describeALWorkClaimLapseReleaseContract('PostgreSQL', createPostgresRenewalQueue);
});
