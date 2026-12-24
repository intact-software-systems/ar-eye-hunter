import type { BrowserContext, Page } from '@playwright/test';

import {
    installRelayedPeerConnections,
    type RelayedPeerConnectionRequest
} from './install-relayed-peer-connections.ts';
import type { RelayedPeerEndpoints } from './relayed-peer-endpoints.ts';

export interface RelayedPeerConnectionsInput {
    /** A page, or a browser context for every page of it. */
    readonly target: BrowserContext | Page;
    /** The test's name for the target, the same in every run; it starts the name of each of its endpoints. */
    readonly pageLabel: string;
    /** The same for every page whose peer connections are to reach each other. */
    readonly endpoints: RelayedPeerEndpoints;
}

const RELAYED_PEER_CONNECTION_BINDING_NAME = '__askPeerConnectionRelay';

/**
 * Sends the WebRTC traffic of the target's pages through the datagram relay behind `endpoints`, from the next
 * document each page loads. Call it for every page of a test before the page creates a peer connection: a page
 * without it would hand its browser the real address of a peer, and that path would bypass the relay.
 *
 * Only UDP host candidates are relayed, so with it a peer connection connects only to a page of the same test.
 */
export async function initRelayedPeerConnections(input: RelayedPeerConnectionsInput): Promise<void> {
    const { target, pageLabel, endpoints } = input;
    await target.exposeBinding(
        RELAYED_PEER_CONNECTION_BINDING_NAME,
        (_source, request: RelayedPeerConnectionRequest) => endpoints.answerPageRequest(pageLabel, request)
    );
    await target.addInitScript(installRelayedPeerConnections, RELAYED_PEER_CONNECTION_BINDING_NAME);
}
