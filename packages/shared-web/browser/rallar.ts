import { createRallarFacade } from '@shared-web/browser/composition/create-rallar-facade.ts';
import type { RallarFacade } from '@shared-web/browser/rallar-facade-contract.ts';

export { RallarRtcCaptureConnectionRequiredError } from '@shared-web/browser/connection/rallar-rtc-capture-connection-required-error.ts';
export { RallarRtcCaptureUnverifiedError } from '@shared-web/browser/connection/rallar-rtc-capture-unverified-error.ts';

export { createRallarFacade } from '@shared-web/browser/composition/create-rallar-facade.ts';

export {
    createRallarDataFacade,
    defineRallarDataStore
} from '@shared-web/browser/rallar-data.ts';

export { createRallarCrdtFacade } from '@shared-web/browser/rallar-crdt.ts';

export {
    matchesRallarMessageSelector,
    normalizeRallarMessageSelector
} from '@shared-web/browser/messages/rallar-message-selectors.ts';

export {
    evaluateRallarReadinessExpectation,
    normalizeRallarReadinessExpectation
} from '@shared-web/browser/readiness.ts';

export { DEFAULT_REALTIME_DATA_CHANNEL_LANE } from '@shared-web/browser/rallar-realtime-facade.ts';

export { toRoomFormationDenial } from '@shared-web/browser/rooms/formation/to-room-formation-denial.ts';

export type {
    RallarCrdtDocument,
    RallarCrdtFacade,
    RallarCrdtFacadeDefaults,
    RallarCrdtOpenOptions,
    RallarCrdtOpenScope,
    RallarCrdtSnapshotListener,
    RallarCrdtUpdateRefusal
} from '@shared-web/browser/rallar-crdt.ts';

export type {
    CreateRallarDataFacadeInput,
    RallarDataDurability,
    RallarDataFacade,
    RallarDataHydration,
    RallarDataScope,
    RallarDataStorageEstimate,
    RallarDataStore,
    RallarDataStoreDefinition,
    RallarDataStoreOptions
} from '@shared-web/browser/rallar-data.ts';

export type {
    RallarMessageSelector,
    RallarMessageSelectorInput
} from '@shared-web/browser/messages/rallar-message-selectors.ts';

export type {
    RallarOperationOptions,
    RallarOperationRetryPredicate,
    RallarRtcCaptureContext
} from '@shared-web/browser/rallar-operation-options.ts';

export type {
    CommandsOrchestrator,
    CommandsOrchestratorPolicies
} from '@shared/cache/CommandsOrchestrator.ts';

export type {
    RallarNormalizedReadinessExpectation,
    RallarReadinessEvaluation,
    RallarReadinessExpectation,
    RallarReadinessStatus
} from '@shared-web/browser/readiness.ts';

export type {
    ApiMiddleware,
    RallarAdvancedFacade,
    RallarAuthChangeListener,
    RallarAuthChangeReason,
    RallarAuthState,
    RallarBrowserMiddleware,
    RallarCallDataInput,
    RallarCallEndOptions,
    RallarCallHandle,
    RallarCallInviteInput,
    RallarCallInviteListener,
    RallarCallInviteResult,
    RallarCallMediaInput,
    RallarCallParticipantState,
    RallarCallParticipantStatus,
    RallarCallSignalEvent,
    RallarCallSignalKind,
    RallarCallSignalListener,
    RallarCallSignalPayload,
    RallarCallSignalSend,
    RallarCallStartInput,
    RallarCallState,
    RallarCallStatus,
    RallarCameraSourceStartOptions,
    RallarChannelRecovery,
    RallarChannelsFacade,
    RallarConnectStatus,
    RallarCreateRoomInput,
    RallarDefaults,
    RallarDiagnosticsPorts,
    RallarDiagnosticsPortsInput,
    RallarDirectorAppointOptions,
    RallarDirectorIntentLifetime,
    RallarDirectorOutputOptions,
    RallarDirectorRelayClaim,
    RallarDirectorRelayConfig,
    RallarDirectorRelayEnvelope,
    RallarDirectorRelayHandle,
    RallarDirectorRelayMessage,
    RallarDirectorRelaySendResult,
    RallarDirectorRelaySendStatus,
    RallarDirectorRole,
    RallarDirectorState,
    RallarDirectorStatus,
    RallarDirectorStatusListener,
    RallarDirectorStatusOptions,
    RallarFacade,
    RallarGroupPresencePolicy,
    RallarIncomingCallInvite,
    RallarJoinRoomInput,
    RallarJoinRoomOptions,
    RallarLeaveRoomOptions,
    RallarListPeopleEventsOptions,
    RallarListRoomEventsInput,
    RallarListRoomEventsOptions,
    RallarLiveNoneKept,
    RallarMediaSourceAttachOptions,
    RallarMediaSourceController,
    RallarMediaSourceHandle,
    RallarMediaSourceKind,
    RallarMediaSourcesFacade,
    RallarMediaSourceState,
    RallarMediaSourceStatus,
    RallarMessage,
    RallarMessageDeliveryListener,
    RallarMessageDeliveryOutcome,
    RallarMessageHandle,
    RallarMessageLane,
    RallarMessageListener,
    RallarMessageOrder,
    RallarMessageOrderGap,
    RallarMessageOrderGapReason,
    RallarMessageReplyOptions,
    RallarMessageReplyOutcome,
    RallarMessageReplyWaitOptions,
    RallarMessageSendBase,
    RallarMessageTransport,
    RallarMessageWaitOptions,
    RallarMicrophoneSourceStartOptions,
    RallarOnChangeOptions,
    RallarPageReloadFacade,
    RallarPageReloadListener,
    RallarPageReloadSignal,
    RallarPageReloadState,
    RallarPeopleEventOptions,
    RallarPeopleState,
    RallarPerson,
    RallarProductFacade,
    RallarQuickJoinPartialFailureError,
    RallarQuickJoinRoomInput,
    RallarRealtimeBinarySendInput,
    RallarRealtimeHealthOptions,
    RallarRealtimeJsonLane,
    RallarRealtimeJsonLaneSendOptions,
    RallarRealtimeJsonSendInput,
    RallarRealtimeLaneHealth,
    RallarRealtimeListener,
    RallarRealtimeMessage,
    RallarRealtimeSendOptions,
    RallarRealtimeSendResult,
    RallarRegisterOptions,
    RallarRemoteStream,
    RallarReplayEventsResult,
    RallarReplayPeopleEventsOptions,
    RallarReplayRoomEventsInput,
    RallarReplayRoomEventsOptions,
    RallarRoomConnectOptions,
    RallarRoomEventOptions,
    RallarRoomFormation,
    RallarRoomFormationCommandOptions,
    RallarRoomFormationDenial,
    RallarRoomFormationStatus,
    RallarRoomFormationWaitResult,
    RallarRoomFormationWaitStatus,
    RallarRoomGovernanceOptions,
    RallarRoomInviteOptions,
    RallarRoomJoinCodeOptions,
    RallarRoomJoinPartialFailureError,
    RallarRoomLayout,
    RallarRoomLayoutEvent,
    RallarRoomLayoutListener,
    RallarRoomLayoutRole,
    RallarRoomLayoutWaitOptions,
    RallarRoomLayoutWaitResult,
    RallarRoomLifecycleOptions,
    RallarRoomMember,
    RallarRoomMessageChannelDefinition,
    RallarRoomPresenceWaitOptions,
    RallarRoomPresenceWaitResult,
    RallarRoomRealtimeJsonChannel,
    RallarRoomRealtimeJsonDefaults,
    RallarRoomRealtimeJsonSendOptions,
    RallarRoomRealtimeSendResult,
    RallarRoomRealtimeSendStatus,
    RallarRoomRealtimeTransportOptions,
    RallarRoomReconfigureOptions,
    RallarRoomSession,
    RallarRoomSessionMessageDefinition,
    RallarRoomSessionRealtimeInput,
    RallarRoomState,
    RallarRoomSummary,
    RallarRoomSwitchOperation,
    RallarRoomSwitchPartialFailureError,
    RallarRoomTargetInput,
    RallarRoomTopicGrant,
    RallarRoomTopicMember,
    RallarRoomTopicRole,
    RallarRoomTransportState,
    RallarRoomTransportStatus,
    RallarRtcCandidateDiagnostics,
    RallarRtcCandidatePairDiagnostics,
    RallarRtcDiagnostics,
    RallarRtcDiagnosticsOptions,
    RallarRtcIceConfigRefreshOptions,
    RallarRtcLaneStatus,
    RallarRtcLifecycleEvent,
    RallarRtcLifecycleKind,
    RallarRtcLifecycleListener,
    RallarRtcPeerConnectionStatus,
    RallarRtcPeerDiagnostics,
    RallarRtcPeerSignalingCounts,
    RallarRtcPeerStatus,
    RallarRtcReconnectOptions,
    RallarRtcRecoveryResult,
    RallarRtcRecoveryStatus,
    RallarRtcRoomLaneWaitOptions,
    RallarRtcRoomLaneWaitResult,
    RallarRtcRoomLaneWaitStatus,
    RallarRtcRoomMode,
    RallarRtcRoomTransportOptions,
    RallarRtcSendInput,
    RallarRtcSignalAdmission,
    RallarRtcSignalingFailure,
    RallarRtcStatus,
    RallarRtcStatusListener,
    RallarRtcStatusOptions,
    RallarRtcStatusSubscriptionOptions,
    RallarRtcWaitForOpenOptions,
    RallarRtcWaitForOpenResult,
    RallarScopedOperationOptions,
    RallarScreenSourceStartOptions,
    RallarSessionHeartbeat,
    RallarSetRoomMemberRoleInput,
    RallarSetupInput,
    RallarStartOptions,
    RallarStartResult,
    RallarStateEventListener,
    RallarStateEventMessage,
    RallarStateListener,
    RallarStorageUnavailablePolicy,
    RallarSubscriptionScope,
    RallarTargetedChannel,
    RallarTargetedChannelDefinition,
    RallarTargetedChannelSendOptions,
    RallarTargetedSendResult,
    RallarTargetedSendStatus,
    RallarTargetMembership,
    RallarTargetSelector,
    RallarTopicSubscription,
    RallarTopicSubscriptionStatus,
    RallarTypedMessageChannel,
    RallarTypedMessageChannelDefinition,
    RallarTypedMessageSendOptions,
    RallarTypedMessageSendStrategy,
    RallarTypedPayloadListener,
    RallarTypedRtcSendOptions,
    RallarTypedWsSendOptions,
    RallarUnsubscribe,
    RallarUpdateRoomInput,
    RallarWaitForOpenOptions,
    RallarWaitForOpenStatus,
    RallarWsFacade,
    RallarWsLifecycleEvent,
    RallarWsLifecycleKind,
    RallarWsLifecycleListener,
    RallarWsReadyState,
    RallarWsSendInput,
    RallarWsStatus,
    RallarWsStatusListener,
    RallarWsWaitForOpenResult
} from '@shared-web/browser/rallar-facade-contract.ts';

export const rallar: RallarFacade = createRallarFacade();

export type { ALAckMode } from '@shared/al-contracts/al-contract.ts';
export type { ALDurabilityAlgo, ALQosPolicyRequest, ALReceiptMode } from '@shared/al-contracts/al-policy.ts';
export type {
    ALPublicationDrainBudget,
    ALPublicationPolicy
} from '@shared/al-contracts/publication/al-publication-policy.ts';
export type {
    ALPublicationStageLimit,
    ALPublicationStageLimits
} from '@shared/al-contracts/publication/al-publication-stage-limits.ts';
export type { ALChannelPurpose } from '@shared/al-contracts/resolve-al-channel-send-defaults.ts';
export type {
    ALDeliveryFailure,
    ALDeliveryReceiptExhaustedCause
} from '@shared/alm/delivery/al-delivery-failure.ts';
export type {
    ALDeliveryAttempt,
    ALDeliveryCarrierFallback,
    ALDeliveryDurabilityDowngrade,
    ALDeliveryEvidence,
    ALDeliveryFallbackReason,
    ALDeliveryHopAcceptance,
    ALDeliveryLifecycle,
    ALDeliveryReceiptEvidence,
    ALDeliveryRelayRejection,
    ALDeliveryState
} from '@shared/alm/delivery/al-delivery-lifecycle.ts';
export type { ALInboundOrderingCounters } from '@shared/alm/inbound/admission/al-inbound-ordering-counters.ts';
export type { ALInboundResyncCursor } from '@shared/alm/inbound/al-inbound-resync-required.ts';
export type {
    ALInboundOrderingSkip,
    ALInboundOrderingSkipReason
} from '@shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts';
export type { ALStorageResetEvent } from '@shared/alm/open-indexed-db-admission-database.ts';
export type { ALOrderedTrackRateLimits } from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
export type { ALOutboundCongestionEpisodes } from '@shared/alm/outbound/congestion/al-outbound-congestion-episodes.ts';
export type { ALOutboundLinkEstimates } from '@shared/alm/outbound/link-estimate/al-outbound-link-estimates.ts';
export type { ALOutboundPublicationFigures } from '@shared/alm/outbound/publication/al-outbound-publication-figures.ts';
export type { ALOutboundPublicationCounters } from '@shared/alm/outbound/publication/al-outbound-publication-ledger.ts';
export type { ALOutboundPublicationStageReport } from '@shared/alm/outbound/publication/al-outbound-publication-stage.ts';
export type {
    ALStorageEvent,
    ALStorageHealthState,
    ALStorageHealthStatus,
    ALStoragePersistOutcome,
    ALStorageRecoveryOutcome
} from '@shared/alm/storage/al-storage-event.ts';
export type { ALStorageUnavailable, ALStorageUnavailableCause } from '@shared/alm/storage/al-storage-unavailable.ts';
export type { ALVolatileSessionReport } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
export type { BoundedHistogram } from '@shared/measurement/bounded-histogram.ts';

export type { RoomClock, RoomClockCommand } from '@shared/api/group-deadlines/room-clock.ts';
export type { RoomDeadline, RoomDeadlineChange } from '@shared/api/group-deadlines/room-deadline.ts';
export type { RoomSchedule } from '@shared/api/group-deadlines/room-schedule.ts';
export type {
    RoomTimeline,
    RoomTimelineAdvance,
    RoomTimelineExtension,
    RoomTimelineSuccessor,
    RoomTimelineSuccessorChange
} from '@shared/api/group-deadlines/room-timeline.ts';
export type { QuickJoinGroupResult } from '@shared/api/mutation/group-quick-join.ts';
export type {
    RoomClockObservation,
    RoomDeadlineObservation,
    RoomTimelineObservation
} from './rooms/time/room-time-operations.ts';
export type { RoomAccessObservation } from './state-read/watch-room-access.ts';

export type { GroupJoinCodeResponse } from '@shared/api/state-types.ts';
