import { computeRoomPublicationAudience } from './room-publication/compute-room-publication-admission.ts';
import type { RallarServerWsSharedRoom } from './router/rallar-server-ws-router-contracts.ts';
import type { GroupRoomWsAuthorizerDependencies } from './ws-topic-room-authorizer.ts';

/** What a judgement takes of its room: the reads, and the audience computed from them. */
export interface RoomJudgementSources extends GroupRoomWsAuthorizerDependencies {
    readonly computeAudience: typeof computeRoomPublicationAudience;
}

/**
 * Each source used once for all judgements that share the room; `undefined` shares none. The audience can be shared, as
 * it depends on the room, the topic and the targets and receipt that the judged messages have in common, and not on who
 * publishes.
 */
export function shareRoomJudgement(
    dependencies: GroupRoomWsAuthorizerDependencies,
    shared: RallarServerWsSharedRoom | undefined
): RoomJudgementSources {
    return shared === undefined ? { ...dependencies, computeAudience: computeRoomPublicationAudience } : {
        nowEpochMs: dependencies.nowEpochMs,
        readGroupSnapshot: (ref, input) =>
            shared.snapshot ??= Promise.resolve(dependencies.readGroupSnapshot(ref, input)),
        readPublicationAuthority: (ref, topicId) =>
            shared.authority ??= Promise.resolve(dependencies.readPublicationAuthority(ref, topicId)),
        readPreActivationAppData: (ref) =>
            shared.preActivationAppData ??= Promise.resolve(dependencies.readPreActivationAppData(ref)),
        computeAudience: (publication) => shared.audience ??= computeRoomPublicationAudience(publication)
    };
}
