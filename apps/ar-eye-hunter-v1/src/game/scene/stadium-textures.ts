import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture.js';
import type { Scene } from '@babylonjs/core/scene.js';

export function createStadiumTexture(scene: Scene): DynamicTexture {
    const texture = new DynamicTexture('night-stands', { width: 1024, height: 512 }, scene);
    const paint = texture.getContext();
    for (let row = 0; row < 512; row++) {
        const glow = Math.exp(-(((row - 380) / 94) ** 2));
        paint.fillStyle = `rgb(${9 + 39 * glow},${12 + 44 * glow},${33 + 97 * glow})`;
        paint.fillRect(0, row, 1024, 1);
    }
    for (let i = 1; i <= 550; i++) {
        const x = i * 863 % 1024;
        const y = i * i * 197 % 376;
        paint.fillStyle = i % 7 ? '#465398' : '#bccfff';
        paint.fillRect(x, y, 1, 1);
    }
    for (let i = 0; i < 48; i++) {
        const roof = 262 + (i * 73) % 118;
        const left = i * 22;
        paint.fillStyle = i % 2 ? '#151d42' : '#0c1531';
        paint.fillRect(left, roof, 20, 180);
        paint.fillStyle = i % 5 ? '#303d71' : '#4298c0';
        paint.fillRect(left, roof, 20, 2);
        for (let y = roof + 6; y < 416; y += 7) {
            paint.fillStyle = y % 3 ? '#25325b' : '#e89658';
            paint.fillRect(left + 3, y, 6 + y % 9, 2);
        }
    }
    for (let tier = 0; tier < 3; tier++) {
        const y = 410 + tier * 34;
        paint.fillStyle = '#0a132b';
        paint.fillRect(0, y, 1024, 34);
        for (let x = 0; x < 1024; x += 64) {
            paint.fillStyle = tier === 1 ? '#f79243' : '#33d9ff';
            paint.fillRect(x, y + 1, 61, 2);
            paint.fillStyle = '#202e4c';
            paint.fillRect(x, y + 5, 61, 24);
            for (let i = 0; i < 5; i++) {
                paint.fillStyle = i % 2 ? '#0c1d37' : '#405885';
                paint.fillRect(x + 2, y + 6 + i * 4, 55, 2);
            }
            paint.fillStyle = tier === 0 ? '#ffe2ae' : '#5c97ac';
            paint.fillRect(x + 6, y + 8, 9, 5);
        }
    }
    texture.update();
    return texture;
}

export function createMatrixGridTexture(scene: Scene): DynamicTexture {
    const texture = new DynamicTexture('matrix-floor-grid', { width: 1024, height: 1024 }, scene);
    const paint = texture.getContext();
    paint.fillStyle = '#03070e';
    paint.fillRect(0, 0, 1024, 1024);
    for (let x = 0; x < 1024; x += 128) {
        for (let y = 0; y < 1024; y += 128) {
            paint.fillStyle = '#203852';
            paint.fillRect(x + 2, y + 2, 124, 124);
            paint.fillStyle = (x + y) % 256 ? '#0d182c' : '#101c31';
            paint.fillRect(x + 3, y + 4, 123, 122);
            paint.fillStyle = '#182f43';
            paint.fillRect(x + 10, y + 14, 108, 1);
            paint.fillRect(x + 10, y + 113, 108, 1);
            paint.fillStyle = '#31546b';
            for (let mark = 0; mark < 5; mark++) {
                paint.fillRect(x + 14 + mark * 6, y + 19, 3, 6);
            }
            paint.font = '12px monospace';
            paint.fillText(String((x + y * 2) % 91).padStart(2, '0'), x + 91, y + 105);
        }
    }
    for (let i = 0; i < 1024; i += 512) {
        for (let w = 36; w > 0; w -= 2) {
            paint.fillStyle = w <= 4 ? '#22d3ff' : 'rgba(4,156,196,0.036)';
            paint.fillRect(i + 64 - w / 2, 0, w, 1024);
            paint.fillRect(0, i + 64 - w / 2, 1024, w);
        }
        for (let j = 0; j < 1024; j += 64) {
            paint.fillStyle = '#eda047';
            paint.fillRect(i + 80, j + 4, 3, 28);
        }
    }
    texture.update();
    return texture;
}
