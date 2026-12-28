/**
 * Which of two API processes opens their one link: the one whose stream id sorts first. Both ends compute it from
 * the same two ids, so exactly one dials and the other only accepts (D1123: one link per pair).
 */
export function resolveReplicaLinkDialer(streamId: string, otherStreamId: string): string {
    return streamId < otherStreamId ? streamId : otherStreamId;
}
