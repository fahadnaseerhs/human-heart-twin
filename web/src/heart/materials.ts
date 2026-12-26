// The heart's shaders. Moved from the old page unchanged, except: the random flicker is gone, the arteries no
// longer shine by themselves, and the worst case lights the wall from the computed rhythm.
import * as T from "three";

/** One set of values shared by every shader of one heart view. */
export function makeUniforms() {
  return {
    uC: { value: 0 }, // squeeze of the lower chambers
    uK: { value: 0 }, // squeeze of the upper chambers
    uT: { value: 0 }, // heart time, for the electric signal
    uR: { value: 1 }, // longest movement in the file, mm
    uOpen: { value: 0 },
    uDeep: { value: 0 },
    uClear: { value: 0 },
    uPlane: { value: new T.Vector4(0, 0, -1, 1e4) },
    cutT: { value: null as T.Data3DTexture | null },
    cutN: { value: null as T.Data3DTexture | null },
    cutX: { value: null as T.Data3DTexture | null },
    uPick: { value: 0 },
    uShut: { value: new T.Vector3() }, // how much of the front, right and side artery's wall has stopped
    uWall: { value: 0 }, // squeeze of the wall that still moves
    fedT: { value: null as T.Data3DTexture | null }, // which artery feeds each point
    uAttack: { value: 0 },
    uHurt: { value: 0 },
    uBeat: { value: 0 }, // 1 while the normal signal runs
    uWave: { value: 0 }, // 1 while the computed rhythm runs
    waveT: { value: null as T.Data3DTexture | null },
    lo: { value: new T.Vector3() },
    hi: { value: new T.Vector3() },
  };
}
export type Uniforms = ReturnType<typeof makeUniforms>;
type Program = T.WebGLProgramParametersWithUniforms;

const COMMON = `uniform float uC,uK,uT,uR,uOpen,uDeep,uClear,uAttack,uHurt,uBeat,uWave,uWall;uniform vec3 uShut;
float squeeze(float shut){return uWall*(1.-.95*shut);}
vec3 starved(vec3 b,float shut){return mix(b,vec3(.12,.085,.17),shut*.86);}
vec3 tone(float k){vec3 q=k<.5?vec3(.40,.045,.038):k<1.5?vec3(.45,.13,.105):k<2.5?vec3(.47,.165,.135):k<3.5?vec3(.58,.21,.15):k<4.5?vec3(.20,.26,.43):k<5.5?vec3(.50,.18,.16):vec3(.18,.23,.39);
 float l=dot(q,vec3(.3,.5,.2));return mix(q,mix(vec3(l),q,.7)*.62,uOpen);}
vec3 marked(vec3 b,vec2 m){b=mix(b,vec3(.17,.17,.40),m.x*.6);return uAttack>.5?mix(b,vec3(.12,.085,.17),m.y*uHurt*.86):mix(b,vec3(.80,.46,.09),m.y*.62);}
float passing(float at){if(at>5000.)return 0.;float x=mod(uT-at,900.);return uBeat*smoothstep(0.,4.,x)*(1.-smoothstep(12.,60.,x));}
`;
// The computed rhythm covers the lower chambers' muscle only (parts 0 and 1), at each point's resting place.
const SIGNAL = `uniform highp sampler3D waveT;
vec3 signal(float normal,vec3 rest,float part){return vec3(1.,.55,.12)*.28*(uWave>.5?(part<1.5?texture(waveT,(rest-lo)/(hi-lo)).r:0.):uDeep*normal);}
`;

function rig<M extends T.Material>(m: M, part: "wall" | "mask" | "valve", U: Uniforms): M {
  m.onBeforeCompile = (s: Program) => {
    Object.assign(s.uniforms, U);
    s.vertexShader = COMMON + "attribute vec3 dx,da,n1,fed;attribute vec3 kind;attribute float at,area;uniform float uPick;varying float vAt,vK,vPick,vShut;varying vec2 vM;varying vec3 vRest;\n"
      + s.vertexShader
        .replace("#include <beginnormal_vertex>", "vShut=min(1.,dot(fed,uShut));vec3 objectNormal=normalize(mix(normal,n1,min(1.,squeeze(vShut))));")
        .replace("#include <begin_vertex>", "vPick=uPick>.5&&abs(area-uPick)<.5?1.:0.;vAt=at;vK=kind.x;vM=kind.yz;vShut=min(1.,dot(fed,uShut));vRest=position;vec3 transformed=position+dx*uR*squeeze(vShut)+da*uR*uK;");
    s.fragmentShader = COMMON + "uniform vec3 lo,hi;varying float vAt,vK,vPick,vShut;varying vec2 vM;varying vec3 vRest;\n" + SIGNAL + s.fragmentShader
      .replace("#include <color_fragment>", part === "valve" ? "diffuseColor.rgb=vec3(.74,.66,.52);" : "diffuseColor.rgb=mix(starved(marked(tone(vK),vM),vShut),vec3(.16,.95,.72),vPick*.8);")
      .replace("#include <emissivemap_fragment>", part === "wall" ? "totalEmissiveRadiance+=signal(passing(vAt),vRest,vK);" : "");
  };
  m.customProgramCacheKey = () => part;
  return m;
}

export const valveMaterial = (U: Uniforms) =>
  rig(new T.MeshStandardMaterial({ roughness: 0.7, transparent: true, side: T.DoubleSide, depthWrite: false }), "valve", U);

/** Marks where the wall has been cut through, so the cap can close it. */
function maskMaterials(U: Uniforms, plane: T.Plane) {
  const sides = [[T.BackSide, T.IncrementWrapStencilOp], [T.FrontSide, T.DecrementWrapStencilOp]] as const;
  return sides.map(([side, op]) =>
    rig(new T.MeshBasicMaterial({ side, depthWrite: false, depthTest: false, colorWrite: false, stencilWrite: true,
      stencilFunc: T.AlwaysStencilFunc, stencilFail: op, stencilZFail: op, stencilZPass: op, clippingPlanes: [plane] }), "mask", U));
}

/** The cut face finds each point's resting place in a small 3D map, so colour runs through the wall. */
function capMaterial(U: Uniforms) {
  const m = new T.MeshLambertMaterial({ side: T.DoubleSide, stencilWrite: true, stencilRef: 0,
    stencilFunc: T.NotEqualStencilFunc, stencilFail: T.ReplaceStencilOp, stencilZFail: T.ReplaceStencilOp, stencilZPass: T.ReplaceStencilOp });
  m.onBeforeCompile = (s: Program) => {
    Object.assign(s.uniforms, U);
    s.vertexShader = "varying vec3 wp;\n" + s.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nwp=(modelMatrix*vec4(position,1.)).xyz;");
    s.fragmentShader = COMMON + "precision highp sampler3D;uniform sampler3D cutT,cutN,cutX,fedT;uniform vec3 lo,hi;varying vec3 wp;\n" + SIGNAL + s.fragmentShader
      .replace("#include <color_fragment>", `bool shuts=dot(uShut,uShut)>0.;float shut=0.;vec3 q=wp;for(int i=0;i<5;i++){if(shuts)shut=min(1.,dot(texture(fedT,(q-lo)/(hi-lo)).rgb,uShut));q=mix(q,wp-(texture(cutX,(q-lo)/(hi-lo)).rgb*255.-128.)/127.*uR*squeeze(shut),.8);}
vec3 uv=(q-lo)/(hi-lo);vec4 smoothT=texture(cutT,uv),nearT=texture(cutN,uv);
vec3 g=uv*vec3(textureSize(cutN,0))-.5,f=fract(g),mixed=vec3(0.);ivec3 g0=ivec3(floor(g)),top=textureSize(cutN,0)-1;
for(int e=0;e<8;e++){ivec3 c=ivec3(e&1,(e>>1)&1,e>>2);vec3 w=mix(1.-f,f,vec3(c));
mixed+=w.x*w.y*w.z*tone(floor(texelFetch(cutN,clamp(g0+c,ivec3(0),top),0).a*255./30.+.5));}
diffuseColor.rgb=starved(marked(mixed*1.25+.012,smoothT.gb),shut*step(nearT.a*255./30.,.5));`)
      .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance+=signal(nearT.r>.997?0.:passing(smoothT.r*408.),q,floor(nearT.a*255./30.+.5));");
  };
  return m;
}

function arteryMaterial(U: Uniforms) {
  const m = new T.MeshStandardMaterial({ roughness: 0.35, transparent: true, side: T.FrontSide });
  m.onBeforeCompile = (s: Program) => {
    Object.assign(s.uniforms, U);
    s.vertexShader = COMMON + "attribute vec3 dx,da,fed;attribute float narrow;varying float vN,vShut;\n" + s.vertexShader
      .replace("#include <begin_vertex>", "vN=narrow;vShut=min(1.,dot(fed,uShut));vec3 transformed=position+dx*60.*squeeze(vShut)+da*60.*uK;");
    s.fragmentShader = COMMON + "varying float vN,vShut;\n" + s.fragmentShader
      .replace("#include <color_fragment>", "diffuseColor.rgb=uAttack>.5?mix(vec3(.70,.035,.02),vec3(.085,.03,.06),vN*uHurt):mix(vec3(.70,.035,.02),vec3(1.,.55,.08),vN*.85);diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.085,.03,.06),vShut*.9);diffuseColor.a=mix(1.,.26,uClear);");
  };
  return m;
}

export function pipeMaterial(U: Uniforms, colour: number) {
  const m = new T.ShaderMaterial({ transparent: true, depthWrite: false, side: T.DoubleSide,
    vertexShader: "varying vec3 vP,vN;varying float vU;void main(){vU=uv.x;vP=(modelMatrix*vec4(position,1.)).xyz;vN=normalize(normalMatrix*normal);gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.);}",
    fragmentShader: "uniform vec4 uPlane;uniform vec3 tint;varying vec3 vP,vN;varying float vU;void main(){if(dot(uPlane.xyz,vP)+uPlane.w<0.)discard;float rim=1.-abs(normalize(vN).z);gl_FragColor=vec4(tint*(.35+.65*rim),(.16+.5*rim*rim)*(1.-smoothstep(.55,1.,vU)));}" });
  m.uniforms = { uPlane: U.uPlane, tint: { value: new T.Color(colour) } };
  return m;
}

/** Wires are flat ribbons that always face you. */
const wireMaterial = (U: Uniforms) => new T.ShaderMaterial({ uniforms: U, transparent: true, side: T.DoubleSide, depthWrite: false,
  vertexShader: `uniform float uC,uK;attribute vec3 dx,da,other,ox,oa;attribute vec3 info;varying float vAt,vK,vS;varying vec3 vP;
void main(){vec3 a=position+dx*60.*uC+da*60.*uK,b=other+ox*60.*uC+oa*60.*uK;vP=a;vAt=info.x;vK=info.y;vS=abs(info.z)>1.5?-sign(info.z):info.z;
vec4 p=viewMatrix*vec4(a,1.),q=viewMatrix*vec4(b,1.);vec2 d=q.xy-p.xy;d=length(d)>1e-5?normalize(d):vec2(1.,0.);
float w=vK<1.5||(vK>1.5&&vK<2.5)||vK>4.5?.75:.36;p.xy+=vec2(-d.y,d.x)*sign(info.z)*w;p.z+=1.3;gl_Position=projectionMatrix*p;}`,
  fragmentShader: `uniform float uT,uDeep,uBeat;uniform vec4 uPlane;varying float vAt,vK,vS;varying vec3 vP;
void main(){if(uDeep<.01||dot(uPlane.xyz,vP)+uPlane.w<-1.2)discard;float x=mod(uT-vAt,900.),on=vAt>5000.?0.:uBeat*smoothstep(0.,2.,x)*(1.-smoothstep(18.,85.,x));
vec3 b=vK>4.5||vK<.5?vec3(.80,.62,.20):mod(vK,2.)>.5?vec3(.18,.66,.50):vec3(.68,.42,.74);
gl_FragColor=vec4(mix(b*.8,vec3(1.,.97,.70),on),uDeep*mix(.72,1.,on)*(1.-.5*abs(vS)));}` });

/** The materials that outlive one patient. */
export function makeMaterials(U: Uniforms, plane: T.Plane) {
  return {
    wall: rig(new T.MeshPhongMaterial({ specular: 0x2e2422, shininess: 28, side: T.DoubleSide }), "wall", U),
    masks: maskMaterials(U, plane),
    cap: capMaterial(U),
    artery: arteryMaterial(U),
    wire: wireMaterial(U),
  };
}
export type Materials = ReturnType<typeof makeMaterials>;
