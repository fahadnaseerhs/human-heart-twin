// The body figure beside the heart. Its glowing vessels follow the heartbeat.
import * as T from "three";
const $=id=>document.getElementById(id);

function lights(scene){
  scene.add(new T.HemisphereLight(0xfff2ef,0x564561,1.35));
  for (const [color,strength,p] of [[0xffede4,2.4,[-2,5,4]],[0xffa17d,2.8,[4,1,-4]],[0x83bfff,2,[-4,1,-2]]]){
    const light=new T.DirectionalLight(color,strength);
    light.position.set(...p);scene.add(light);
  }
}

export async function bodyFigure(loader){
  const atlas=(await loader.loadAsync("bundles/atlas.glb")).scene;
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-41,41,87,-87,1,650);
  camera.position.set(0,-140,150); camera.lookAt(0,0,0);
  lights(scene);
  const renderer=new T.WebGLRenderer({alpha:true,antialias:true});
  renderer.setSize(500,1060);
  const pieces={};
  atlas.traverse(obj=>{
    if(!obj.isMesh)return;
    const [color,opacity]=({skin:[0x70b0cf,.165],bones:[0x9ac2db,.145],heart:[0xe44748,1],
      arteries:[0xf4574f,1],veins:[0x448fee,1]})[obj.name]||[0x94c3e0,.13];
    pieces[obj.name]=obj;
    obj.geometry.computeVertexNormals();
    obj.material=new T.MeshPhongMaterial({color,emissive:color,emissiveIntensity:.35,
      transparent:opacity<1,opacity,depthWrite:opacity===1});
  });
  scene.add(atlas);
  // Cache the three fixed atlas projections. The moving highlights follow vessel pixels only.
  for(const layer of ["base","arteries","veins"]){
    for(const [name,obj] of Object.entries(pieces))obj.visible=layer==="base"||layer===name;
    renderer.render(scene,camera);
    const c=document.createElement("canvas");
    c.width=500;c.height=1060;c.className=layer;
    c.getContext("2d").drawImage(renderer.domElement,0,0);
    $("atlasBody").append(c);
  }
  for(const obj of Object.values(pieces)){obj.geometry.dispose();obj.material.dispose();}
  renderer.dispose();
}
