import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';

import {
    validateNetworkImpairmentLinkDefinition,
    type NetworkImpairmentLinkKind
} from '../../../../network-impairment/create-network-impairment-link.ts';
import { decodeNetworkImpairment, type NetworkImpairment } from '../../../../network-impairment/network-impairment.ts';

/** The lane's relay environment as read; an absent or empty variable takes its default. */
export interface AlmLaneNetworkRelayValues {
    /** `RALLAR_BLACK_BOX_ALM_RELAYED_API_PORT`; absent runs the lane without relays. */
    readonly relayedApiPort: string | undefined;
    /** `RALLAR_BLACK_BOX_ALM_NETWORK_IMPAIRMENT`; absent leaves the relays unimpaired. */
    readonly networkImpairment: string | undefined;
    /** The address the pages are given as the API's, `VITE_RALLAR_API_BASE_URL` or its default. */
    readonly apiBaseUrl: string;
}

/** The relays a lane run puts below its pages, and what each does to the traffic it carries for the whole run. */
export interface AlmLaneNetworkRelayParameters {
    /** The port of the address the pages are given as the API's; the stream relay listens on it. */
    readonly relayListenPort: number;
    /** The port the API itself listens on; the stream relay passes every connection on to it. */
    readonly apiListenPort: number;
    /** Each direction of every connection to the API: HTTP and the product WebSocket. */
    readonly stream: NetworkImpairment;
    /** Each direction between two UDP ports of the pages' peer connections. */
    readonly datagram: NetworkImpairment;
}

const RELAYED_API_PORT_NAME = 'RALLAR_BLACK_BOX_ALM_RELAYED_API_PORT';
const NETWORK_IMPAIRMENT_NAME = 'RALLAR_BLACK_BOX_ALM_NETWORK_IMPAIRMENT';
const MAX_PORT = 65_535;
/** The relays listen on the loopback address alone, so only these hosts reach them. */
const LOOPBACK_HOSTNAMES = ['localhost', '127.0.0.1'];
const LINK_KINDS: readonly NetworkImpairmentLinkKind[] = ['stream', 'datagram'];
const UNIMPAIRED: NetworkImpairment = {
    latencyMs: 0,
    jitterMs: 0,
    lossRatio: 0,
    bytesPerSecond: 'uncapped',
    queueLimitMs: 'unbounded',
    seed: 0
};

/**
 * The port the lane's API listens on behind the stream relay, or `unset`. The full-stack configuration reads it to
 * start the API there and the lane reads it to open the relay, so both read it here.
 */
export function decodeAlmLaneRelayedApiPort(value: string | undefined): Either<readonly string[], number | 'unset'> {
    const port = value?.trim() ?? '';
    if (port.length === 0) {
        return Either.ofRight('unset');
    }
    return /^\d+$/.test(port) && Number(port) >= 1 && Number(port) <= MAX_PORT
        ? Either.ofRight(Number(port))
        : Either.ofLeft([
            `${RELAYED_API_PORT_NAME}=${port} is not accepted; accepted values: a port from 1 to ${MAX_PORT}.`
        ]);
}

/**
 * `unrelayed` for every run that sets neither variable. Left names every refused value: a port that is no port or is
 * the advertised one, an advertised address the loopback relays cannot stand on, an impairment set without the port,
 * and every issue of an impairment its relay cannot apply. A stream cannot lose a unit, so the impairment is one per
 * relay and not one for both.
 */
export function decodeAlmLaneNetworkRelayParameters(
    values: AlmLaneNetworkRelayValues
): Either<readonly string[], AlmLaneNetworkRelayParameters | 'unrelayed'> {
    const apiListenPort = decodeAlmLaneRelayedApiPort(values.relayedApiPort);
    const impairmentText = values.networkImpairment?.trim() ?? '';
    if (apiListenPort.right === 'unset') {
        return impairmentText.length === 0 ? Either.ofRight('unrelayed') : Either.ofLeft([
            `${NETWORK_IMPAIRMENT_NAME} is accepted only with ${RELAYED_API_PORT_NAME}, which puts the relays in the path.`
        ]);
    }
    const advertised = URL.canParse(values.apiBaseUrl) ? new URL(values.apiBaseUrl) : undefined;
    const relayListenPort = advertised === undefined ? undefined : toUrlPort(advertised);
    const impairments = decodeRelayImpairments(impairmentText);
    const issues = [
        ...(apiListenPort.left ?? []),
        ...(apiListenPort.right === relayListenPort
            ? [
                `${RELAYED_API_PORT_NAME}=${relayListenPort} is the port of the API address the pages are given ` +
                `(${values.apiBaseUrl}), where the relay listens; the API needs another port.`
            ]
            : []),
        ...(advertised !== undefined && LOOPBACK_HOSTNAMES.includes(advertised.hostname) ? [] : [
            `${RELAYED_API_PORT_NAME} needs an API address on ${LOOPBACK_HOSTNAMES.join(' or ')}, where the relay ` +
            `listens; the pages are given ${values.apiBaseUrl}.`
        ]),
        ...(impairments.left ?? [])
    ];
    if (
        issues.length > 0 || apiListenPort.right === undefined || relayListenPort === undefined ||
        impairments.right === undefined
    ) {
        return Either.ofLeft(issues);
    }
    return Either.ofRight({ relayListenPort, apiListenPort: apiListenPort.right, ...impairments.right });
}

/** Unimpaired relays when the variable is unset, else the two members of its JSON object. */
function decodeRelayImpairments(
    impairmentText: string
): Either<readonly string[], Pick<AlmLaneNetworkRelayParameters, NetworkImpairmentLinkKind>> {
    if (impairmentText.length === 0) {
        return Either.ofRight({ stream: UNIMPAIRED, datagram: UNIMPAIRED });
    }
    const members = toJsonMembers(impairmentText);
    if (members === undefined) {
        return Either.ofLeft([
            `${NETWORK_IMPAIRMENT_NAME} is not accepted; accepted values: a JSON object with one impairment per ` +
            `relay, ${LINK_KINDS.join(' and ')}.`
        ]);
    }
    const stream = decodeRelayImpairment(members.stream, 'stream');
    const datagram = decodeRelayImpairment(members.datagram, 'datagram');
    const issues = [
        ...Object.keys(members)
            .filter((member) => !LINK_KINDS.some((kind) => kind === member))
            .map((member) =>
                `${NETWORK_IMPAIRMENT_NAME} ${member} is unknown; its members are ${LINK_KINDS.join(', ')}.`
            ),
        ...(stream.left ?? []),
        ...(datagram.left ?? [])
    ];
    return issues.length > 0 || stream.right === undefined || datagram.right === undefined
        ? Either.ofLeft(issues)
        : Either.ofRight({ stream: stream.right, datagram: datagram.right });
}

/** One relay's member: every issue of a value that is no impairment, or that a link of the relay's kind refuses. */
function decodeRelayImpairment(
    member: ApiJsonValue | undefined,
    kind: NetworkImpairmentLinkKind
): Either<readonly string[], NetworkImpairment> {
    const toMemberIssues = (issues: readonly string[]): readonly string[] =>
        issues.map((issue) => `${NETWORK_IMPAIRMENT_NAME} ${kind}: ${issue}.`);
    return decodeNetworkImpairment(member).flatMap<readonly string[], NetworkImpairment>(
        (issues) => Either.ofLeft(toMemberIssues(issues)),
        (impairment) => {
            const issues = validateNetworkImpairmentLinkDefinition({ kind, impairment });
            return issues.length === 0 ? Either.ofRight(impairment) : Either.ofLeft(toMemberIssues(issues));
        }
    );
}

/** The members of the JSON object the text holds; none for text that is no JSON object. */
function toJsonMembers(text: string): ApiJsonObject | undefined {
    try {
        const parsed: ApiJsonValue = JSON.parse(text);
        return isApiJsonObject(parsed) ? parsed : undefined;
    }
    catch {
        return undefined;
    }
}

function toUrlPort(url: URL): number {
    if (url.port.length > 0) {
        return Number(url.port);
    }
    return url.protocol === 'https:' ? 443 : 80;
}
