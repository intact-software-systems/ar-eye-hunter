import { decodeAlmLaneRelayedApiPort } from '../../packages/shared-test/rallar-bb-test/conformance/alm/lane-network-relays/decode-alm-lane-network-relay-parameters.ts';

/**
 * The port the ALM lane's API listens on behind its stream relay (`RALLAR_BLACK_BOX_ALM_RELAYED_API_PORT`, D1322),
 * or none when the variable is unset. Only the lane opens that relay: under any other spec nothing listens on the
 * advertised port while it is set.
 */
export function readFullStackRelayedApiPort(env: Readonly<NodeJS.ProcessEnv>): number | undefined {
    return decodeAlmLaneRelayedApiPort(env.RALLAR_BLACK_BOX_ALM_RELAYED_API_PORT).fold(
        (issues) => {
            throw new RangeError(issues.join(' '));
        },
        (port) => port === 'unset' ? undefined : port
    );
}

/**
 * The address the API process itself answers on: the advertised address as it was given when the API listens on its
 * port, else with the listening port in place of its own.
 */
export function toFullStackApiListenBaseUrl(apiBaseUrl: string, apiListenPort: number): string {
    const url = new URL(apiBaseUrl);
    const advertised = url.toString();
    url.port = String(apiListenPort);
    const listening = url.toString();
    if (listening === advertised) {
        return apiBaseUrl;
    }
    return listening.endsWith('/') ? listening.slice(0, -1) : listening;
}
