import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

type Animal = 'Puffin' | 'Whale' | 'Fish' | 'Rabbit';

const bend: Record<Animal, string> = {
    Puffin: 'transformed.y += flex * max(abs(position.x)-.107,0.);',
    Rabbit: 'transformed.x += flex * max(position.y-.34,0.) * (position.x>0.?1.:-.5);',
    Fish: 'transformed.x += flex * max(-position.z-.13,0.);',
    Whale: 'transformed.y += flex * max(-position.z-2.1,0.);'
};

export class WildlifeModel extends THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> {
    readonly flex = new THREE.Uniform(0);
    private borrowed = false;
    private readonly kind: Animal;
    constructor(kind: Animal) {
        super(
            new THREE.BufferGeometry(),
            new THREE.MeshStandardMaterial({
                vertexColors: true,
                side: THREE.DoubleSide,
                transparent: true,
                forceSinglePass: true
            })
        );
        this.name = kind;
        this.kind = kind;
        this.material.customProgramCacheKey = () => kind;
        this.material.onBeforeCompile = (shader) => {
            shader.uniforms.flex = this.flex;
            shader.vertexShader = 'uniform float flex;\n' +
                shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + bend[kind]);
        };
    }

    show(visible: boolean) {
        this.visible = visible;
        if (visible && !this.geometry.hasAttribute('position')) {
            this.geometry.dispose();
            this.geometry = createSilhouette(this.kind);
        }
    }

    borrow(source: THREE.Group) {
        const part = source.getObjectByName(this.name);
        if (part instanceof THREE.Mesh && part.geometry.hasAttribute('color')) {
            this.geometry.dispose();
            this.geometry = part.geometry;
            this.borrowed = true;
        }
    }

    dispose() {
        this.removeFromParent();
        if (!this.borrowed) {
            this.geometry.dispose();
        }
        this.material.dispose();
    }
}

type Triple = [number, number, number];

function createSilhouette(kind: Animal) {
    const parts: THREE.BufferGeometry[] = [];
    function oval(at: Triple, size: Triple, tint: number) {
        const shape = new THREE.IcosahedronGeometry(1, 1).scale(...size).translate(...at);
        const { r, g, b } = new THREE.Color(tint);
        const colours = [];
        for (let i = 0; i < shape.getAttribute('position').count; i++) {
            colours.push(r, g, b);
        }
        shape.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
        parts.push(shape);
    }
    const ink = 0x213450, cream = 0xfff6de, fur = 0xce935f;
    if (kind === 'Puffin') {
        oval([0, .13, 0], [.116, .114, .14], ink);
        oval([0, .121, .06], [.1, .11, .09], cream);
        oval([0, .25, .046], [.109, .105, .113], ink);
        oval([0, .239, .163], [.048, .055, .06], 0xff6f22);
        for (const s of [-1, 1]) {
            oval([s * .156, .12, -.017], [.105, .04, .088], ink);
            oval([s * .056, .265, .111], [.054, .063, .042], cream);
            oval([s * .078, .27, .137], [.019, .021, .016], ink);
        }
    }
    else if (kind === 'Rabbit') {
        oval([0, .145, -.045], [.173, .144, .197], fur);
        oval([0, .225, .13], [.137, .128, .13], fur);
        oval([0, .15, -.235], [.07, .069, .068], cream);
        for (const s of [-1, 1]) {
            oval([s * .067, .42, .094], [.052, .14, .04], fur);
            oval([s * .084, .255, .221], [.021, .022, .022], ink);
        }
    }
    else if (kind === 'Whale') {
        oval([0, 1.3, .56], [1.25, 1.3, 4.05], ink);
        oval([0, 1.2, -3.1], [.5, .46, 1.44], ink);
        oval([0, 1.42, -4.18], [1.93, .19, .64], ink);
    }
    else {
        oval([0, .17, .06], [.105, .15, .32], 0x369295);
        oval([0, .17, -.32], [.042, .153, .117], 0xf56845);
        for (const s of [-1, 1]) {
            oval([s * .082, .204, .24], [.019, .025, .024], ink);
        }
    }
    return mergeGeometries(parts);
}
