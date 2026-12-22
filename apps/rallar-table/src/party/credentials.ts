import { newApiRequestHeaders } from '@shared-web/browser/api/send-api-http-request.ts';
import { rallar } from '@shared-web/browser/rallar.ts';

import type { TableRoom } from '../table-room.ts';

export function credentials(table?: TableRoom) {
    const session = rallar.session();
    if (!session) {
        return;
    }
    const headers = newApiRequestHeaders({ authSession: session });
    return {
        groupId: table?.room.roomRef.groupId,
        sessionId: session.sessionId,
        principalId: session.clientId,
        authorization: headers.get('authorization')
    };
}
