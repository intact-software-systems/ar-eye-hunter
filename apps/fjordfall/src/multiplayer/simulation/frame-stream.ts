import type { PlayFrame } from '../../play/solo-play.ts';
import type { Snapshot } from '../channels/room-protocol.ts';
import type { RoomIdentity } from '../connect-room.ts';
import { PoseStream } from './pose-stream.ts';

export class FrameStream {
    private readonly stream = new PoseStream();
    private readonly identity: RoomIdentity;
    private readonly round: number;
    constructor(identity: RoomIdentity, round: number) {
        this.identity = identity;
        this.round = round;
    }
    sample(frames: ReadonlyMap<string, PlayFrame>, sounds: PlayFrame['sounds']): Snapshot {
        const own = frames.get(this.identity.own)!;
        const { poses, retained } = this.stream.sample(own, [...frames.values()]);
        const players = new Map(own.players.map((player) => [player.id, player]));
        const views = [];
        for (const [id, frame] of frames) {
            if (id === this.identity.own) {
                continue;
            }
            const host = frame.players.find((player) => player.id === this.identity.own);
            if (host) {
                players.set(host.id, host);
            }
            const { camera, occupied, speed, prompt, message, game } = frame;
            views.push({ id, camera: cameraPose(camera), occupied, speed, prompt, message, game });
        }
        return {
            kind: 'snapshot',
            round: this.round,
            tick: own.tick,
            poses,
            retained,
            sounds,
            players: [...players.values()],
            views
        };
    }
}

// Chase heading belongs to the local controls. Room cameras carry only the viewing pose.
function cameraPose({ x, y, z, yaw, pitch }: PlayFrame['camera']) {
    return { x, y, z, yaw, pitch };
}
