import { test } from 'bun:test';
import assert from 'node:assert/strict';

import {
    toWsConnectionHolderKeyPrefix,
    toWsConnectionHolderKeyPrefixEnd
} from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-record.ts';
import { CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE } from '@shared-server/rallar-system/client-state/persistence/client-state-runtime-namespaces.ts';

import { API_V1_RTC_TOPOLOGY_STREAM_RETIREMENT } from '../../src/composition/create-api-v1-ws-connection-holder-leases.ts';

test('a stream is held by exactly the key range of its holder\'s records', () => {
    const streamId = crypto.randomUUID();
    const { holdingRows } = API_V1_RTC_TOPOLOGY_STREAM_RETIREMENT;

    assert.equal(holdingRows.namespace, CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE);
    assert.equal(
        `${holdingRows.keyPrefixBeforeStreamId}${streamId}${holdingRows.keyPrefixAfterStreamId}`,
        toWsConnectionHolderKeyPrefix(streamId)
    );
    assert.equal(
        `${holdingRows.keyPrefixBeforeStreamId}${streamId}${holdingRows.keyPrefixEndAfterStreamId}`,
        toWsConnectionHolderKeyPrefixEnd(streamId)
    );
});

test('a lapsed stream waits two minutes before retirement, and a record holds it for at most a day', () => {
    assert.equal(API_V1_RTC_TOPOLOGY_STREAM_RETIREMENT.retireAfterLapseMs, 120_000);
    assert.equal(API_V1_RTC_TOPOLOGY_STREAM_RETIREMENT.holderRetentionCapMs, 86_400_000);
});
