import { createRallarDataFacade } from '@shared-web/browser/rallar-data.ts';
import { RepositoryManager } from '@shared/cache/RepositoryManager.ts';

import { scope } from '../table-participants.ts';

/** What this browser keeps for the tables, whoever plays. */
export const tableData = createRallarDataFacade({
    manager: new RepositoryManager(),
    resolveScopeKey: () => JSON.stringify([scope.applicationId, scope.workspaceId])
});

if (import.meta.hot) {
    import.meta.hot.dispose(() => tableData.closeScope('app'));
}
