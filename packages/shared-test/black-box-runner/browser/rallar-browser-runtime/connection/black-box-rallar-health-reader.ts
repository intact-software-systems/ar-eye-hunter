import {
    isIdentityList,
    isSameIdentitySet
} from '@shared-test/rallar-bb-test/browser/diagnostic-recording/routine-diagnostic-values.ts';
import type { RallarRealtimeLaneHealth } from '@shared-web/browser/rallar-realtime-facade.ts';
import type {
    RallarRoomTransportStatus,
    RallarRtcDiagnostics,
    RallarRtcDiagnosticsOptions
} from '@shared-web/browser/rallar-rtc-facade.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import {
    isSameGroupLayoutIdentity,
    type GroupLayoutIdentity
} from '@shared/api/group-lifecycle/group-layout-identity.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { BlackBoxRallarRuntimeDiagnostics } from '../black-box-rallar-diagnostics.ts';
import type {
    BlackBoxRallarConnectionConfig,
    BlackBoxRallarDocumentFacts,
    BlackBoxRallarHealthDiagnostics,
    BlackBoxRallarHealthInput,
    BlackBoxRallarRealtimeSendDiagnostics
} from '../black-box-rallar-operation-contracts.ts';
import { blackBoxRallarScopeDiagnosticsOf } from '../black-box-rallar-operation-policy.ts';
import {
    toBlackBoxRallarSerializedError,
    type BlackBoxRallarSerializedError
} from '../black-box-rallar-serialized-error.ts';
import type { BlackBoxBrowserRallarRuntimeDependency } from '../browser-rallar-runtime-composition.ts';
import { resolveBlackBoxRallarLaneId, resolveBlackBoxRallarTransport } from './black-box-rallar-connection-policy.ts';

export namespace BlackBoxRallarHealthReader {
    export interface Dependencies {
        readonly rallar: BlackBoxBrowserRallarRuntimeDependency;
        readonly diagnostics: BlackBoxRallarRuntimeDiagnostics;
        readonly readDocument: () => BlackBoxRallarDocumentFacts;
    }

    export interface Read {
        readonly config: BlackBoxRallarConnectionConfig | undefined;
        readonly crdt: BlackBoxRallarHealthDiagnostics['crdt'];
        readonly director: BlackBoxRallarHealthDiagnostics['director'];
        readonly formation: BlackBoxRallarHealthDiagnostics['formation'];
        readonly input: BlackBoxRallarHealthInput;
    }

    export interface ReadySelection {
        readonly readyPeerIds: readonly string[];
        readonly acceptedLayoutIdentity: GroupLayoutIdentity;
    }

    export interface Selection {
        readonly explicit: readonly string[] | undefined;
        readonly waited: ReadySelection | undefined;
    }

    export interface Status {
        readonly rallarStatus: ReturnType<BlackBoxBrowserRallarRuntimeDependency['status']>;
        readonly rallarConnected: boolean;
        readonly wsStatus: ReturnType<BlackBoxBrowserRallarRuntimeDependency['ws']['status']>;
        readonly rtcStatus: ReturnType<BlackBoxBrowserRallarRuntimeDependency['rtc']['status']>;
    }
}

export class BlackBoxRallarHealthReader {
    readonly readDocument: () => BlackBoxRallarDocumentFacts;
    readonly #rallar: BlackBoxBrowserRallarRuntimeDependency;
    readonly #runtimeDiagnostics: BlackBoxRallarRuntimeDiagnostics;

    constructor(dependencies: BlackBoxRallarHealthReader.Dependencies) {
        this.#rallar = dependencies.rallar;
        this.readDocument = dependencies.readDocument;
        this.#runtimeDiagnostics = dependencies.diagnostics;
    }

    getLaneHealth = (
        config: BlackBoxRallarConnectionConfig,
        destination?: Pick<BlackBoxRallarRealtimeSendDiagnostics, 'laneId' | 'peerIds'>
    ): readonly RallarRealtimeLaneHealth[] => {
        const laneId = resolveConnectionRtcLaneId(config);
        if (laneId === undefined) {
            return [];
        }

        return this.#rallar.realtime.health({
            laneIds: [destination?.laneId ?? laneId],
            peerIds: destination?.peerIds ?? config.rallar.peerIds
        });
    };

    getWsStatus = (): ReturnType<BlackBoxBrowserRallarRuntimeDependency['ws']['status']> => this.#rallar.ws.status();

    async waitForReadyPeers(
        context: BlackBoxRallarRuntimeDiagnostics.Context,
        timeoutMs: number,
        signal: AbortSignal
    ): Promise<BlackBoxRallarHealthReader.ReadySelection> {
        if (!context.roomRef) {
            throw new TypeError('waitForReadyPeersMs requires an exact room.');
        }
        if (timeoutMs <= 0) {
            throw new Error('The command deadline expired before room peers were ready.');
        }
        const status = await this.#rallar.rtc.waitForRoom(context.roomRef, {
            laneId: context.laneId,
            connect: false,
            timeoutMs,
            signal
        });
        const { acceptedLayoutIdentity, readyPeerIds } = status.rtc;
        if (!isReadyRoom(context, status) || acceptedLayoutIdentity?.state !== 'active') {
            throw new Error('Realtime room peers were not ready before send.');
        }
        return { readyPeerIds: [...readyPeerIds], acceptedLayoutIdentity: { ...acceptedLayoutIdentity } };
    }

    readRealtimeSelection(
        config: BlackBoxRallarConnectionConfig,
        context: BlackBoxRallarRuntimeDiagnostics.Context,
        { explicit, waited }: BlackBoxRallarHealthReader.Selection
    ): Pick<BlackBoxRallarRealtimeSendDiagnostics, 'peerIds' | 'selection'> {
        const room = context.roomRef ?? context.roomId;
        if (room === undefined) {
            return {
                peerIds: [...(explicit ?? this.getRtcStatus(config).readyPeerIds)],
                selection: { source: explicit === undefined ? 'global-ready' : 'explicit' }
            };
        }

        try {
            const status = this.#rallar.rtc.roomStatus(room, { laneId: context.laneId });
            const { state, desiredPeerIds, readyPeerIds, acceptedLayoutIdentity } = status.rtc;
            if (
                waited && (
                    !isReadyRoom(context, status) || !isSameIdentitySet(waited.readyPeerIds, readyPeerIds) ||
                    !acceptedLayoutIdentity ||
                    !isSameGroupLayoutIdentity(waited.acceptedLayoutIdentity, acceptedLayoutIdentity)
                )
            ) {
                throw new Error('Realtime room peers are no longer ready for the requested send.');
            }
            const snapshot = {
                state,
                desiredPeerIds: [...desiredPeerIds],
                readyPeerIds: [...readyPeerIds],
                acceptedLayoutIdentity: acceptedLayoutIdentity && { ...acceptedLayoutIdentity }
            };
            return {
                peerIds: explicit === undefined ? snapshot.readyPeerIds : [...explicit],
                selection: { source: explicit === undefined ? 'room-ready' : 'explicit', room: snapshot }
            };
        }
        catch (error) {
            if (explicit === undefined) {
                throw error;
            }
            return { peerIds: [...explicit], selection: { source: 'explicit' } };
        }
    }

    getRtcStatus = (
        config: BlackBoxRallarConnectionConfig
    ): ReturnType<BlackBoxBrowserRallarRuntimeDependency['rtc']['status']> =>
        this.#rallar.rtc.status({ laneId: resolveConnectionRtcLaneId(config) });

    getStatusDiagnostics = (config: BlackBoxRallarConnectionConfig): BlackBoxRallarHealthReader.Status => {
        return {
            rallarStatus: this.#rallar.status(),
            rallarConnected: this.#rallar.isConnected(),
            wsStatus: this.getWsStatus(),
            rtcStatus: this.getRtcStatus(config)
        };
    };

    health = async (
        read: BlackBoxRallarHealthReader.Read
    ): Promise<BlackBoxRallarHealthDiagnostics> => {
        const config = read.config;
        const transport = config ? resolveBlackBoxRallarTransport(config) : undefined;
        const rtcLaneId = config ? resolveConnectionRtcLaneId(config) : undefined;
        const rtcStatus = this.#rallar.rtc.status({ laneId: rtcLaneId });
        let rtcDiagnostics: RallarRtcDiagnostics | undefined;
        let rtcDiagnosticsError: BlackBoxRallarSerializedError | undefined;
        if (read.input.includeRtcDiagnostics === true) {
            try {
                rtcDiagnostics = await this.#rallar.rtc.diagnostics(
                    toRtcDiagnosticsOptions(rtcLaneId, read.input.rtcDiagnosticsPeerIds)
                );
            }
            catch (caught) {
                const error = toError(caught);
                rtcDiagnosticsError = toBlackBoxRallarSerializedError(error);
                this.#runtimeDiagnostics.emitError({
                    config,
                    topic: 'rallar.browser.rtc.diagnostics_failed',
                    error
                });
            }
        }
        return {
            document: this.readDocument(),
            connected: this.#rallar.isConnected(),
            status: this.#rallar.status(),
            wsStatus: this.getWsStatus(),
            rtcStatus,
            connection: config?.connection,
            actor: config?.actor,
            transport,
            roomId: config?.roomId,
            ...(config ? blackBoxRallarScopeDiagnosticsOf(config) : {}),
            session: this.#rallar.session(),
            health: config ? this.getLaneHealth(config) : [],
            ...(rtcDiagnostics !== undefined ? { rtcDiagnostics } : {}),
            ...(rtcDiagnosticsError !== undefined ? { rtcDiagnosticsError } : {}),
            crdt: read.crdt,
            director: read.director,
            ...(read.formation !== undefined ? { formation: read.formation } : {})
        };
    };
}

function isReadyRoom(context: BlackBoxRallarRuntimeDiagnostics.Context, status: RallarRoomTransportStatus): boolean {
    const { roomRef, rtc } = status;
    return !!roomRef && !!context.roomRef && isSameGroupRef(roomRef, context.roomRef) &&
        rtc.laneId === context.laneId && rtc.state === 'open' && rtc.readyPeerIds.length > 0 &&
        isIdentityList(rtc.desiredPeerIds) && isIdentityList(rtc.readyPeerIds) &&
        isSameIdentitySet(rtc.desiredPeerIds, rtc.readyPeerIds);
}

function resolveConnectionRtcLaneId(config: BlackBoxRallarConnectionConfig): string | undefined {
    return resolveBlackBoxRallarTransport(config) === 'realtime' ? resolveBlackBoxRallarLaneId(config) : undefined;
}

function toRtcDiagnosticsOptions(
    laneId: string | undefined,
    peerIds: readonly string[] | undefined
): RallarRtcDiagnosticsOptions | undefined {
    if (laneId === undefined && peerIds === undefined) {
        return undefined;
    }
    return {
        ...(laneId === undefined ? {} : { laneIds: [laneId] }),
        ...(peerIds === undefined ? {} : { peerIds })
    };
}
