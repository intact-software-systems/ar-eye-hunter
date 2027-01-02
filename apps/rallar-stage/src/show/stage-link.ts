export interface StageLink {
    readonly roomId: string;
    /** Undefined once the guest is in: a reload then needs no invitation. */
    readonly invitationSecret: string | undefined;
}

interface StagePageLink extends StageLink {
    readonly page: 'join' | 'screen';
}

/** The fragment of an address never reaches a server or its log. */
export function toStageLink(origin: string, { page, roomId, invitationSecret }: StagePageLink): URL {
    const link = new URL(`/${page}`, origin);
    link.hash = new URLSearchParams({
        room: roomId,
        ...(invitationSecret !== undefined && { invite: invitationSecret })
    }).toString();
    return link;
}

export function readStageLink(address: URL): StageLink | undefined {
    const fields = new URLSearchParams(address.hash.slice(1));
    const roomId = fields.get('room');
    return roomId ? { roomId, invitationSecret: fields.get('invite') ?? undefined } : undefined;
}
