/** The product only admits a user WS topic under `app.` or `room.`; the scenario scope stays in the typeId. */
export const ALM_CONFORMANCE_TOPIC_ID = 'room.alm-conformance';

/** A `room.` topic makes any send room-scoped, so a world send publishes under `app.`. */
export const ALM_CONFORMANCE_WORLD_TOPIC_ID = 'app.alm-conformance.world';

/**
 * The members topic the lanes' API profiles declare `scope: 'room'`. Outside `room.`, so a world send on it passes the
 * page's call and the WS service, and only the topic's declared scope refuses it.
 */
export const ALM_CONFORMANCE_ROOM_SCOPED_TOPIC_ID = 'app.alm-conformance-room-scoped';

/** The members topic the lanes' API profiles let a fast message pass on; no topic of the repository does by itself. */
export const ALM_CONFORMANCE_FAST_TOPIC_ID = 'app.alm-conformance-fast';

/** The granted topic the lanes' API profiles install; only a session that elected to receive it is sent its messages. */
export const ALM_CONFORMANCE_GRANTED_TOPIC_ID = 'room.alm-conformance-granted';
