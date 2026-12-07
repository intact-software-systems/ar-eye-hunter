import { bar, disc, plank } from './wooden-pieces.js';

// Scenery sits behind the fixtures. The striped beacon marker is a height
// reference, so a player can pass straight through it from either direction.
export function dressPostcard(stage, { scene, center, direction, lift }) {
    const x = offset => center + direction * offset;
    if (scene === 'orchard') {
        for (let i = 0; i < 7; i++) {
            const at = 1 + i * 2.45;
            const height = 1.35 + (i % 3) * .3;
            bar(stage, at - .09, 0, .18, height, '#a99468', -1.6);
            disc(stage, at, height, .84, '#93ae76', -1.4);
        }
        const trunk = x(-3.7);
        plank(stage, [[trunk-.4,0],[trunk+.3,0],[trunk+.15,4.3+lift],[trunk-.12,5.5+lift]], '#946944', -.8);
        for (const [dx, y, radius] of [[-4.4,6.25,1.0],[-3.65,6.85,1.22],[-2.65,6.95,.88]]) {
            disc(stage, x(dx), y + lift, radius, '#688a50', -.72);
        }
        for (const [dx,y] of [[-4.5,6.3],[-3.85,6.7],[-3.2,7.1]]) disc(stage,x(dx),y+lift,.12,'#b76848',-.57);
    } else if (scene === 'belfry') {
        for (let i = 0; i < 8; i++) {
            const at = i * 2.3 - .4;
            const height = 1.1 + i % 3 * .5;
            bar(stage, at, 0, 2, height, '#b29ca0', -1.4);
            plank(stage, [[at-.2,height],[at+1,height+.76],[at+2.2,height]], '#927e8a', -1.25);
            bar(stage, at+.85, height*.32, .32, .47, '#efc98a', -1.15);
        }
        const top = 6.32 + lift;
        for (const offset of [-2.15,2.15]) bar(stage, center+offset-.11, 0, .22, top, '#a48971', -.8);
        plank(stage, [[center-2.6,top],[center,top+1.18],[center+2.6,top]], '#815f65', -.7);
        bar(stage,center-.08,top-.84,.16,.84,'#856c57',-.45);
    } else {
        for (let i = 0; i < 3; i++) {
            const at = (i*6.2 + 1.2);
            plank(stage, [[at,.96],[at+1.3,.96],[at+1.0,.7],[at+.3,.7]], '#72969f', -1.1);
            plank(stage, [[at+.7,1.03],[at+.7,1.93],[at+.11,1.03]], '#dbd0bd', -1.13);
        }
        const post = x(3.35);
        const line = 3.8 + 1.22 * lift;
        bar(stage, post-.08, 0, .16, line, '#ae9280', -.54);
        bar(stage, Math.min(post, x(2.02)), line-.045, 1.33, .09, '#e6ca8d', -.41);
        for (let i=0; i<4; i++) bar(stage, Math.min(post,x(2.02))+.32*i, line-.05,.16,.1,'#bb6545',-.31);
    }
}
