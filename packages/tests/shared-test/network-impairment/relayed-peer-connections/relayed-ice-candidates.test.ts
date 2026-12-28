import { describe, expect, it } from 'vitest';

import {
    resolveRelayableIceEndpoint,
    resolveSdpRelayableIceEndpoints,
    toStandInIceCandidate,
    toStandInSdp
} from '@shared-test/network-impairment/relayed-peer-connections/relayed-ice-candidates.ts';

/** As Chromium writes them: a host address hidden behind an mDNS name, and one shown. */
const MDNS_UDP_HOST = 'candidate:661274252 1 udp 2113937151 0c725b09-158b-4ba3-b793-94b0edd50303.local 58490 typ host generation 0 ufrag ZcAI network-cost 999';
const IPV4_UDP_HOST = 'candidate:187364571 1 udp 2122260223 192.0.2.2 39102 typ host generation 0 ufrag 4HCd network-id 1';
const TCP_HOST = 'candidate:3320401402 1 tcp 1518280447 192.0.2.2 9 typ host tcptype active generation 0 ufrag 4HCd network-id 1';
const SERVER_REFLEXIVE = 'candidate:842163049 1 udp 1677729535 203.0.113.7 46154 typ srflx raddr 192.0.2.2 rport 39102 generation 0';
const RELAYED = 'candidate:3063157045 1 udp 33562367 198.51.100.9 51234 typ relay raddr 203.0.113.7 rport 46154 generation 0';
const IPV6_UDP_HOST = 'candidate:2880323124 1 udp 2122197247 2001:db8::1 51472 typ host generation 0 ufrag 4HCd network-id 2';

describe('relayed ICE candidates', () => {
    it('reaches a UDP host candidate at its IPv4 address, and one behind an mDNS name at the loopback address', () => {
        expect(resolveRelayableIceEndpoint(IPV4_UDP_HOST)).toEqual({ realHost: '192.0.2.2', realPort: 39102 });
        expect(resolveRelayableIceEndpoint(MDNS_UDP_HOST)).toEqual({ realHost: '127.0.0.1', realPort: 58490 });
        expect(resolveRelayableIceEndpoint(`a=${IPV4_UDP_HOST}`)).toEqual({ realHost: '192.0.2.2', realPort: 39102 });
        expect(resolveRelayableIceEndpoint(IPV4_UDP_HOST.replace(' udp ', ' UDP '))).toEqual({
            realHost: '192.0.2.2',
            realPort: 39102
        });
    });

    it.each([
        ['a TCP candidate', TCP_HOST],
        ['a server reflexive candidate', SERVER_REFLEXIVE],
        ['a relayed candidate', RELAYED],
        ['an IPv6 candidate', IPV6_UDP_HOST],
        ['a host name that is not an mDNS name', IPV4_UDP_HOST.replace('192.0.2.2', 'peer.example.com')],
        ['a port that is no port', IPV4_UDP_HOST.replace(' 39102 ', ' 0 ')],
        ['a port above the last port', IPV4_UDP_HOST.replace(' 39102 ', ' 65536 ')],
        ['text that is not a candidate', 'a=ice-options:trickle'],
        ['the empty end of candidates', '']
    ])('has no endpoint for %s', (_name, candidate) => {
        expect(resolveRelayableIceEndpoint(candidate)).toBeUndefined();
        expect(toStandInIceCandidate(candidate, new Map([[39102, 40001], [9, 40002], [46154, 40003], [51234, 40004]])))
            .toBeUndefined();
    });

    it('puts the loopback address and the stand-in port in a candidate and leaves every other field as it was', () => {
        const standInPorts = new Map([[58490, 40001], [39102, 40002]]);

        expect(toStandInIceCandidate(MDNS_UDP_HOST, standInPorts)).toBe(
            'candidate:661274252 1 udp 2113937151 127.0.0.1 40001 typ host generation 0 ufrag ZcAI network-cost 999'
        );
        expect(toStandInIceCandidate(`a=${IPV4_UDP_HOST}`, standInPorts)).toBe(
            'a=candidate:187364571 1 udp 2122260223 127.0.0.1 40002 typ host generation 0 ufrag 4HCd network-id 1'
        );
    });

    it('has no stand-in candidate for a port without a stand-in', () => {
        expect(toStandInIceCandidate(IPV4_UDP_HOST, new Map([[58490, 40001]]))).toBeUndefined();
    });

    it('rewrites the candidate lines of a session description and leaves every other byte as it was', () => {
        const linesBefore = [
            'v=0',
            'o=- 4611731400430051336 2 IN IP4 127.0.0.1',
            's=-',
            't=0 0',
            'a=group:BUNDLE 0',
            'a=msid-semantic: WMS',
            'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
            'c=IN IP4 0.0.0.0'
        ];
        const linesAfter = [
            'a=end-of-candidates',
            'a=ice-ufrag:4HCd',
            'a=ice-pwd:nNJXT6pIaAwbbpT7vS0NJcFk',
            'a=ice-options:trickle',
            'a=fingerprint:sha-256 4A:AD:B9:B1:3F:82:18:3B:54:02:12:DF:3E:5D:49:6B:19:E5:7C:AB:3E:4B:65:2E:7D:46:3F:54:42:CD:54:F1',
            'a=setup:actpass',
            'a=mid:0',
            'a=sctp-port:5000',
            'a=max-message-size:262144'
        ];
        const candidateLines = [MDNS_UDP_HOST, TCP_HOST, IPV4_UDP_HOST, SERVER_REFLEXIVE, IPV6_UDP_HOST]
            .map((candidate) => `a=${candidate}`);
        const sdp = `${[...linesBefore, ...candidateLines, ...linesAfter].join('\r\n')}\r\n`;

        const standInSdp = toStandInSdp(sdp, new Map([[58490, 40001], [39102, 40002]]));

        expect(resolveSdpRelayableIceEndpoints(sdp)).toEqual([
            { realHost: '127.0.0.1', realPort: 58490 },
            { realHost: '192.0.2.2', realPort: 39102 }
        ]);
        expect(standInSdp).toBe(
            `${
                [
                    ...linesBefore,
                    'a=candidate:661274252 1 udp 2113937151 127.0.0.1 40001 typ host generation 0 ufrag ZcAI network-cost 999',
                    'a=candidate:187364571 1 udp 2122260223 127.0.0.1 40002 typ host generation 0 ufrag 4HCd network-id 1',
                    ...linesAfter
                ].join('\r\n')
            }\r\n`
        );
    });

    it('removes every candidate line of a session description when no port has a stand-in', () => {
        const sdp = `v=0\r\na=${IPV4_UDP_HOST}\r\na=mid:0\r\na=${MDNS_UDP_HOST}\r\n`;

        expect(toStandInSdp(sdp, new Map())).toBe('v=0\r\na=mid:0\r\n');
    });

    it('keeps the line endings a session description came with, a last line without one among them', () => {
        const sdp = `v=0\na=mid:0\na=${TCP_HOST}\na=${IPV4_UDP_HOST}`;

        expect(toStandInSdp(sdp, new Map([[39102, 40002]]))).toBe(
            'v=0\na=mid:0\na=candidate:187364571 1 udp 2122260223 127.0.0.1 40002 typ host generation 0 ufrag 4HCd network-id 1'
        );
        expect(toStandInSdp('v=0\r\na=mid:0\r\n', new Map())).toBe('v=0\r\na=mid:0\r\n');
    });
});
