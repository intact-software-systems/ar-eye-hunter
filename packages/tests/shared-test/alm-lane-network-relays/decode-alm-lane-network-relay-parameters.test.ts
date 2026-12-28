import { describe, expect, it } from 'vitest';

import {
    decodeAlmLaneNetworkRelayParameters,
    decodeAlmLaneRelayedApiPort,
    type AlmLaneNetworkRelayParameters,
    type AlmLaneNetworkRelayValues
} from '@shared-test/rallar-bb-test/conformance/alm/lane-network-relays/decode-alm-lane-network-relay-parameters.ts';
import { decodeAlmLaneParameters } from '@shared-test/rallar-bb-test/conformance/alm/lane/decode-alm-lane-parameters.ts';

const UNSET: AlmLaneNetworkRelayValues = {
    relayedApiPort: undefined,
    networkImpairment: undefined,
    apiBaseUrl: 'http://localhost:18080'
};
const UNIMPAIRED = {
    latencyMs: 0,
    jitterMs: 0,
    lossRatio: 0,
    bytesPerSecond: 'uncapped',
    queueLimitMs: 'unbounded',
    seed: 0
};
const DELAYED_STREAM = { ...UNIMPAIRED, latencyMs: 40, jitterMs: 10, bytesPerSecond: 250_000, seed: 7 };
const LOSSY_DATAGRAM = { ...UNIMPAIRED, latencyMs: 40, jitterMs: 10, lossRatio: 0.01, queueLimitMs: 200, seed: 7 };
const NO_LANE_VALUES = {
    scope: undefined,
    carriers: undefined,
    families: undefined,
    order: undefined,
    seed: undefined,
    rooms: undefined,
    only: undefined,
    skip: undefined
};

function toDecoded(
    values: Partial<AlmLaneNetworkRelayValues>
): AlmLaneNetworkRelayParameters | 'unrelayed' | undefined {
    return decodeAlmLaneNetworkRelayParameters({ ...UNSET, ...values }).fold(() => undefined, (decoded) => decoded);
}

function toIssues(values: Partial<AlmLaneNetworkRelayValues>): readonly string[] {
    return decodeAlmLaneNetworkRelayParameters({ ...UNSET, ...values }).fold((issues) => issues, () => []);
}

describe('the ALM lane network relay parameters', () => {
    it.each([undefined, '', '  '])('runs unrelayed when neither variable is set (%j)', (blank) => {
        expect(toDecoded({ relayedApiPort: blank, networkImpairment: blank })).toBe('unrelayed');
    });

    it('puts unimpaired relays in the path when only the API port is set', () => {
        expect(toDecoded({ relayedApiPort: ' 18081 ' })).toEqual({
            relayListenPort: 18_080,
            apiListenPort: 18_081,
            stream: UNIMPAIRED,
            datagram: UNIMPAIRED
        });
    });

    it.each([
        ['http://localhost', 80],
        ['https://127.0.0.1', 443],
        ['http://127.0.0.1:8080/', 8080]
    ])('listens where the pages are sent: %s is port %i', (apiBaseUrl, relayListenPort) => {
        expect(toDecoded({ relayedApiPort: '18081', apiBaseUrl })).toMatchObject({ relayListenPort });
    });

    it('applies one impairment per relay for the whole run', () => {
        const networkImpairment = JSON.stringify({ stream: DELAYED_STREAM, datagram: LOSSY_DATAGRAM });

        expect(toDecoded({ relayedApiPort: '18081', networkImpairment })).toEqual({
            relayListenPort: 18_080,
            apiListenPort: 18_081,
            stream: DELAYED_STREAM,
            datagram: LOSSY_DATAGRAM
        });
    });

    it('refuses an impairment without the port that puts the relays in the path', () => {
        const networkImpairment = JSON.stringify({ stream: UNIMPAIRED, datagram: UNIMPAIRED });

        expect(toIssues({ networkImpairment })).toEqual([
            'RALLAR_BLACK_BOX_ALM_NETWORK_IMPAIRMENT is accepted only with RALLAR_BLACK_BOX_ALM_RELAYED_API_PORT, ' +
            'which puts the relays in the path.'
        ]);
    });

    it.each(['0', '65536', '18081x', '-1', '1e3', 'on'])('refuses %s as the API port', (relayedApiPort) => {
        expect(toIssues({ relayedApiPort })).toEqual([
            `RALLAR_BLACK_BOX_ALM_RELAYED_API_PORT=${relayedApiPort} is not accepted; accepted values: a port from 1 ` +
            'to 65535.'
        ]);
    });

    it('refuses the advertised port, on which the relay itself listens', () => {
        expect(toIssues({ relayedApiPort: '18080' })).toEqual([
            'RALLAR_BLACK_BOX_ALM_RELAYED_API_PORT=18080 is the port of the API address the pages are given ' +
            '(http://localhost:18080), where the relay listens; the API needs another port.'
        ]);
    });

    it.each(['http://api.example.test:18080', 'http://[::1]:18080', 'not a url'])(
        'refuses %s as an advertised address the loopback relay cannot stand on',
        (apiBaseUrl) => {
            expect(toIssues({ relayedApiPort: '18081', apiBaseUrl })).toEqual([
                'RALLAR_BLACK_BOX_ALM_RELAYED_API_PORT needs an API address on localhost or 127.0.0.1, where the ' +
                `relay listens; the pages are given ${apiBaseUrl}.`
            ]);
        }
    );

    it.each(['{', '[]', '"latency"', '40', 'null'])('refuses %s, which is no JSON object', (networkImpairment) => {
        expect(toIssues({ relayedApiPort: '18081', networkImpairment })).toEqual([
            'RALLAR_BLACK_BOX_ALM_NETWORK_IMPAIRMENT is not accepted; accepted values: a JSON object with one ' +
            'impairment per relay, stream and datagram.'
        ]);
    });

    it('names every issue of both members at once, and what a stream cannot apply', () => {
        const networkImpairment = JSON.stringify({
            stream: { ...UNIMPAIRED, lossRatio: 0.01, queueLimitMs: 200 },
            datagram: { latencyMs: -1, jitterMs: 0, lossRatio: 1, bytesPerSecond: 0, queueLimitMs: 'unbounded', burst: 2 },
            both: UNIMPAIRED
        });

        expect(toIssues({ relayedApiPort: 'x', networkImpairment })).toEqual([
            'RALLAR_BLACK_BOX_ALM_RELAYED_API_PORT=x is not accepted; accepted values: a port from 1 to 65535.',
            'RALLAR_BLACK_BOX_ALM_NETWORK_IMPAIRMENT both is unknown; its members are stream, datagram.',
            'RALLAR_BLACK_BOX_ALM_NETWORK_IMPAIRMENT stream: lossRatio must be 0 on a stream link, which cannot lose a unit.',
            'RALLAR_BLACK_BOX_ALM_NETWORK_IMPAIRMENT stream: queueLimitMs must be \'unbounded\' on a stream link, which holds its backlog.',
            'RALLAR_BLACK_BOX_ALM_NETWORK_IMPAIRMENT datagram: latencyMs must be a number of milliseconds, 0 or more.',
            'RALLAR_BLACK_BOX_ALM_NETWORK_IMPAIRMENT datagram: lossRatio must be a number from 0 to below 1.',
            'RALLAR_BLACK_BOX_ALM_NETWORK_IMPAIRMENT datagram: bytesPerSecond must be a number above 0 or \'uncapped\'.',
            'RALLAR_BLACK_BOX_ALM_NETWORK_IMPAIRMENT datagram: seed must be an integer from 0 to 4294967295.',
            'RALLAR_BLACK_BOX_ALM_NETWORK_IMPAIRMENT datagram: burst is unknown.'
        ]);
    });

    it('refuses an object that leaves a relay without its impairment', () => {
        expect(toIssues({ relayedApiPort: '18081', networkImpairment: JSON.stringify({ datagram: UNIMPAIRED }) }))
            .toEqual(['RALLAR_BLACK_BOX_ALM_NETWORK_IMPAIRMENT stream: impairment must be an object.']);
    });
});

describe('the port the relayed API listens on', () => {
    it.each([undefined, '', ' '])('is unset for %j', (value) => {
        expect(decodeAlmLaneRelayedApiPort(value).right).toBe('unset');
    });

    it.each([['1', 1], ['18081', 18_081], ['65535', 65_535]])('reads %s', (value, port) => {
        expect(decodeAlmLaneRelayedApiPort(value).right).toBe(port);
    });
});

describe('the relay parameters among the ALM lane parameters', () => {
    it('leaves a lane that sets neither variable unrelayed, with every other default as it was', () => {
        const decoded = decodeAlmLaneParameters({ values: { ...NO_LANE_VALUES, ...UNSET }, catalog: [] });

        expect(decoded.right).toEqual({
            scope: 'smoke',
            carriers: ['ws', 'rtc', 'rtc-with-ws-fallback'],
            families: ['two-agent', 'addressed', 'three-agent', 'same-context', 'same-principal', 'four-role'],
            order: 'declared',
            seed: null,
            rooms: 'family',
            only: [],
            skip: [],
            networkRelays: 'unrelayed'
        });
    });

    it('decodes the relays beside the other parameters', () => {
        const values = { ...NO_LANE_VALUES, ...UNSET, carriers: 'rtc', relayedApiPort: '18081' };

        expect(decodeAlmLaneParameters({ values, catalog: [] }).right).toMatchObject({
            carriers: ['rtc'],
            networkRelays: { relayListenPort: 18_080, apiListenPort: 18_081, stream: UNIMPAIRED, datagram: UNIMPAIRED }
        });
    });

    it('refuses a relay value in the one refusal that names every other refused value', () => {
        const values = { ...NO_LANE_VALUES, ...UNSET, order: 'random', networkImpairment: '{}' };

        expect(decodeAlmLaneParameters({ values, catalog: [] }).left).toEqual([
            'RALLAR_BLACK_BOX_ALM_ORDER=random is not accepted; accepted values: declared, shuffled.',
            'RALLAR_BLACK_BOX_ALM_NETWORK_IMPAIRMENT is accepted only with RALLAR_BLACK_BOX_ALM_RELAYED_API_PORT, ' +
            'which puts the relays in the path.'
        ]);
    });
});
