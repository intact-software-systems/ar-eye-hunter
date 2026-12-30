import { rallar } from '@shared-web/browser/rallar.ts';
import { scope } from '../table-participants.ts';

export function opponents() {
    return rallar.data.open<string>(scope.applicationId + '-' + scope.workspaceId + '-opponents', {
        scope: 'principal',
        sync: false,
        durability: 'write-through'
    });
}
