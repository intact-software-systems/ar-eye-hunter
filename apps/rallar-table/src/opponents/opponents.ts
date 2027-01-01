import { createRallarDataFacade } from '@shared-web/browser/rallar-data.ts';
import type { PrincipalId } from '@shared/api/group-types.ts';
import { RepositoryManager } from '@shared/cache/RepositoryManager.ts';

import { scope } from '../table-participants.ts';

// The library names friends before the page connects, so this store does not need the `rallar` object.
const data = createRallarDataFacade({ manager: new RepositoryManager(), resolveScopeKey: String });

/** The names that this account gave its opponents on this device, by the opponent's principal. */
export function opponents(owner: PrincipalId) {
    return data.open<string>(scope.applicationId + '-' + scope.workspaceId + '-opponents', {
        scope: `principal:${owner}`,
        sync: false,
        durability: 'write-through'
    });
}

export async function readOpponents(owner: PrincipalId): Promise<readonly (readonly [PrincipalId, string])[]> {
    const entries = await (await opponents(owner)).getEntries();
    return entries.filter(([id, name]) => id && typeof name === 'string' && name.trim());
}
