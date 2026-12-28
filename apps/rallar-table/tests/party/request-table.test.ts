import {
    expect,
    it,
    vi
} from 'vitest';

import { requestTable } from '../../src/party/request-table.ts';

vi.mock('../../src/party/credentials.ts', () => ({ credentials: () => undefined }));

it('rejects a table request through its promise when the guest session is gone', async () => {
    const scores = requestTable('/table-round', { kind: 'standings', lobbyId: 'evening' });
    await expect(scores).rejects.toThrow('Reconnect to your table.');
});
