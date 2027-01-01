/** A user topic id under this prefix is granted by its name, with no declaration on any server (D1515). */
const GRANTED_WS_TOPIC_PREFIX = 'room.granted.';

/** Whether the topic id alone makes the topic granted, whatever a server declares (D1515). */
export function isNamedGrantedRallarWsTopicId(topicId: string): boolean {
    return topicId.startsWith(GRANTED_WS_TOPIC_PREFIX);
}
