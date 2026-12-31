import * as T from 'three';
const panorama = new URL('./lagoon.webp', import.meta.url).href;

export class Lagoon {
    private readonly water = new T.ShaderMaterial({
        depthWrite: false,
        depthTest: false,
        uniforms: {
            art: {
                value: new T.TextureLoader().load(panorama, (texture) => {
                    texture.colorSpace = T.SRGBColorSpace;
                })
            },
            time: { value: 0 },
            tilt: { value: 0 },
            crop: { value: 1 }
        },
        vertexShader: `
            varying vec2 screen;
            void main(){
                screen=uv;
                gl_Position=vec4(position.xy,1.,1.);
            }`,
        fragmentShader: `
            uniform sampler2D art;
            uniform float time, tilt, crop;
            varying vec2 screen;
            void main(){
                vec2 p=vec2((screen.x-.5)*crop+.5,screen.y*(1.-tilt));
                float lake=1.-smoothstep(.52,.61,p.y);
                float wave=sin(p.y*245.+time*1.3+sin(p.x*31.)) + sin(p.y*380.-time*1.7+p.x*17.);
                p.x+=lake*wave*.0016;
                p.y+=lake*sin(p.x*57.+time+wave)*.0008;
                gl_FragColor=texture2D(art,p);
                #include <colorspace_fragment>
            }`
    });
    readonly model = new T.Mesh(new T.PlaneGeometry(2, 2), this.water);
    constructor() {
        this.model.frustumCulled = false;
        this.model.renderOrder = -100;
    }
    pose(time: number, draw: number, aspect: number) {
        this.water.uniforms.time.value = time;
        this.water.uniforms.tilt.value = .23 * draw;
        this.water.uniforms.crop.value = T.MathUtils.clamp(aspect, .59, 1);
    }
}
