import { expect, it } from 'vitest';

import { AL_WORK_UNDESCRIBED_COMMIT } from '@shared/alm/work/al-work-readiness-memory.ts';

import { createExpediteHarness } from './al-work-expedite-harness.ts';
import { newWorkEntry } from './al-work-test-entries.ts';

it('starts no batch and asks no engine round for one while held, and claims the row once released', async () => {
    let held = true;
    const harness = createExpediteHarness(16, { isHeld: () => held });
    await harness.port.retainIfAbsent(newWorkEntry('AL_TEST', 'due'));

    harness.workLoop.committed(AL_WORK_UNDESCRIBED_COMMIT);
    await harness.engine.runOnce();

    expect(harness.log).toEqual([]);
    expect(harness.probes).toEqual([]);

    held = false;
    harness.workLoop.committed(AL_WORK_UNDESCRIBED_COMMIT);

    await expect.poll(() => harness.log).toEqual(['run:due']);
});
