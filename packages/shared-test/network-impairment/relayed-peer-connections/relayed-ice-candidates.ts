import { isIPv4 } from 'node:net';

/**
 * The UDP socket of this machine that an ICE host candidate names, as a relay reaches it. A candidate may name it
 * with or without the `a=` of an SDP line.
 */
export interface RelayableIceEndpoint {
    readonly realHost: string;
    readonly realPort: number;
}

/** The stand-in port of each real port a candidate may name; a candidate whose port is missing is not passed on. */
export type StandInPortByRealPort = ReadonlyMap<number, number>;

const LOOPBACK_ADDRESS = '127.0.0.1';
const MDNS_NAME_SUFFIX = '.local';
const SDP_CANDIDATE_LINE_PREFIX = 'a=candidate:';
/** `candidate:<foundation> <component> <transport> <priority> <address> <port> typ <type> ...` (RFC 8839). */
const CANDIDATE_FIELD = { transport: 2, address: 4, port: 5, typeKeyword: 6, type: 7 };

/**
 * The endpoint a relay can stand in for, or none: only a UDP host candidate names a socket of this machine that
 * a loopback relay reaches. One with an IPv4 address is reached at that address. One with an mDNS name is reached
 * at the loopback address, because a browser that hides its address behind such a name has bound the socket to
 * every address. A TCP, IPv6, reflexive or relayed candidate has none.
 */
export function resolveRelayableIceEndpoint(candidate: string): RelayableIceEndpoint | undefined {
    const fields = candidate.split(' ');
    const address = fields[CANDIDATE_FIELD.address] ?? '';
    const realPort = Number(fields[CANDIDATE_FIELD.port]);
    const isUdpHost = /^(a=)?candidate:/u.test(candidate) &&
        fields[CANDIDATE_FIELD.transport]?.toLowerCase() === 'udp' &&
        fields[CANDIDATE_FIELD.typeKeyword] === 'typ' &&
        fields[CANDIDATE_FIELD.type] === 'host';
    if (!isUdpHost || !Number.isInteger(realPort) || realPort < 1 || realPort > 65_535) {
        return undefined;
    }
    if (isIPv4(address)) {
        return { realHost: address, realPort };
    }
    return address.toLowerCase().endsWith(MDNS_NAME_SUFFIX) ? { realHost: LOOPBACK_ADDRESS, realPort } : undefined;
}

/** Every endpoint the candidate lines of a session description name that a relay can stand in for. */
export function resolveSdpRelayableIceEndpoints(sdp: string): readonly RelayableIceEndpoint[] {
    return sdp.split(/\r?\n/u)
        .filter((line) => line.startsWith(SDP_CANDIDATE_LINE_PREFIX))
        .flatMap((line) => resolveRelayableIceEndpoint(line) ?? []);
}

/**
 * The candidate with the loopback address and the stand-in port in place of its own, and every other field as it
 * was; none for a candidate that has no stand-in, which must not reach the browser.
 */
export function toStandInIceCandidate(candidate: string, standInPorts: StandInPortByRealPort): string | undefined {
    const endpoint = resolveRelayableIceEndpoint(candidate);
    const standInPort = endpoint === undefined ? undefined : standInPorts.get(endpoint.realPort);
    if (standInPort === undefined) {
        return undefined;
    }
    return candidate.split(' ')
        .with(CANDIDATE_FIELD.address, LOOPBACK_ADDRESS)
        .with(CANDIDATE_FIELD.port, String(standInPort))
        .join(' ');
}

/**
 * The session description with each candidate line replaced by its stand-in, a candidate line without a stand-in
 * removed with its line ending, and every other line, `a=end-of-candidates` among them, byte for byte as it was.
 */
export function toStandInSdp(sdp: string, standInPorts: StandInPortByRealPort): string {
    return sdp.split(/(?<=\n)/u)
        .flatMap((lineWithEnding) => {
            if (!lineWithEnding.startsWith(SDP_CANDIDATE_LINE_PREFIX)) {
                return lineWithEnding;
            }
            const line = lineWithEnding.replace(/\r?\n$/u, '');
            const standIn = toStandInIceCandidate(line, standInPorts);
            return standIn === undefined ? [] : `${standIn}${lineWithEnding.slice(line.length)}`;
        })
        .join('');
}
