import type { GroupRef } from '../../api/group-types.ts';

/**
 * Whether a topic is granted: the RTC origin signs a publication on it, and a relay or receiver judges every frame on
 * it by proof. A browser page answers from the topic policy its connect read: the server's declaration, room or none.
 */
export interface RtcGrantedTopicReader {
    isGrantedTopic(groupRef: GroupRef | undefined, topicId: string): boolean;
}
