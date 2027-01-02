/** One tab at a time holds the connection for friend play. */
export const friendPlayLock = 'rallar-table:online';
/** From the worker to every tab, with a port for the answer: does this tab hold the lock? */
export const FRIEND_PLAY_QUESTION = 'table:holds-friend-play';
