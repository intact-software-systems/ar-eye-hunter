import * as THREE from 'three';

import type { CreationMesh } from '../creations/creation-mesh.ts';

const count = 23;
export class WildlifeEffects extends THREE.Group {
    private readonly spray = new THREE.InstancedMesh(
        new THREE.PlaneGeometry(2, 2),
        createParticleMaterial(),
        count
    );
    private readonly ring = new THREE.Mesh(
        new THREE.RingGeometry(.9, 1, 32),
        new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, color: 0xc8f7ff })
    );
    private readonly particle = new THREE.Object3D();
    constructor() {
        super();
        this.spray.frustumCulled = false;
        this.ring.rotation.x = -Math.PI / 2;
        this.add(this.spray, this.ring);
    }

    ripple(x: number, t: number, scale: number) {
        this.ring.visible = t >= 0 && t < 1;
        this.ring.position.set(x, .027, 0);
        this.ring.scale.setScalar(scale * (.27 + t * .77));
        this.ring.material.opacity = .77 * (1 - t);
    }

    sprayWater(x: number, t: number, breath: boolean) {
        const { spray, particle } = this;
        spray.visible = t >= 0 && t < 1;
        if (!spray.visible) {
            return;
        }
        spray.count = breath ? count : 11;
        spray.material.uniforms.firefly.value = false;
        spray.material.uniforms.strength.value = 1 - t * t;
        for (let i = 0; i < spray.count; i++) {
            const phase = i * 2.4;
            const age = breath ? THREE.MathUtils.clamp((t - .56 * i / count) / .44, 0, 1) : t;
            const radius = (breath ? 1.25 : .46) * age;
            const height = (breath ? 2.52 : .5) * (1 - i % 4 * .09) * 4 * age * (1 - age);
            particle.position.set(x + Math.sin(phase) * radius, (breath ? .53 : 0) + height, Math.cos(phase) * radius);
            particle.scale.setScalar((breath ? .15 : .04) * (1 - age));
            particle.scale.y *= 1.8;
            particle.updateMatrix();
            spray.setMatrixAt(i, particle.matrix);
        }
        spray.instanceMatrix.needsUpdate = true;
    }

    gather(companion: CreationMesh, t: number, level: number) {
        this.ring.visible = false;
        const { spray, particle } = this;
        const box = companion.drawingBounds();
        box.getCenter(this.position);
        const size = Math.min(1.5, .36 + .5 * Math.max(box.max.x - box.min.x, box.max.z - box.min.z));
        spray.visible = true;
        spray.count = level ? 9 : 4;
        spray.material.uniforms.firefly.value = true;
        spray.material.uniforms.strength.value = THREE.MathUtils.smoothstep(t, 0, 1);
        for (let i = 0; i < spray.count; i++) {
            const phase = i * 2.4 + t * (.43 + .05 * (i % 4));
            const radius = size + 1.45 * (1 - THREE.MathUtils.smoothstep(t, .1, 3 + i * .21));
            particle.position.set(
                Math.sin(phase) * radius,
                .31 + .31 * Math.sin(phase * 2 + i),
                Math.cos(phase) * radius
            );
            particle.scale.setScalar(.126 + .043 * Math.sin(t * 2 + i));
            particle.updateMatrix();
            spray.setMatrixAt(i, particle.matrix);
        }
        spray.instanceMatrix.needsUpdate = true;
    }
}

function createParticleMaterial() {
    return new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { firefly: { value: false }, strength: { value: 1 } },
        vertexShader: `
 varying vec2 point;
 void main(){
    point=position.xy;
    vec4 centre=modelViewMatrix*instanceMatrix[3];
    centre.xy+=point*vec2(instanceMatrix[0].x,instanceMatrix[1].y);
    gl_Position=projectionMatrix*centre;
 }`,
        fragmentShader: `
 varying vec2 point;
 uniform bool firefly;
 uniform float strength;
 void main(){
    float radius=dot(point,point);
    float glow=exp(-4.*radius)*.46+exp(-42.*radius);
    vec3 tint=firefly?vec3(1.,.77,.14):vec3(.76,.96,1.);
    gl_FragColor=vec4(tint,strength*(firefly?glow:1.-smoothstep(.5,1.,radius)));
    #include <colorspace_fragment>
 }`
    });
}
