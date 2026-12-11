import * as THREE from 'three';
import type {Plan} from './plan.js';
import {TILE} from './spatial.js';
import {drawShopfront,frontGlazingKey,frontKey,shopAtlasLayout,SHOP_FASCIA_HEIGHT,SHOPFRONT_HEIGHT} from './shop-sign-art.js';
type Front=NonNullable<Plan['shops']>[number];
function bakeAtlas(shops: Front[], keyOf: typeof frontKey, section: 'glazing' | 'fascia') {
    const unique=[...new Map(shops.map(s=>[keyOf(s),s])).entries()];
    const {columns,rows,width,height}=shopAtlasLayout(unique.length,section);
    const canvas=document.createElement('canvas');
    canvas.width=columns*width; canvas.height=rows*height;
    const ctx=canvas.getContext('2d'); if(!ctx)return;
    const slots=new Map<string,number>();
    unique.forEach(([key,s],i)=>{
        slots.set(key,i);
        drawShopfront(ctx,s,(i%columns)*width,Math.floor(i/columns)*height,width,height,section==='fascia');
    });
    const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;texture.anisotropy=4;
    texture.name=section==='fascia'?'Вывески Кудрово':'Остекление витрин Кудрово';
    return { texture, columns, rows, width, height, slots };
}

export function addShopfronts(root:THREE.Group,shops:Front[]){
    if(!shops.length || typeof document==='undefined')return;
    const glazing=bakeAtlas(shops,frontGlazingKey,'glazing'), signs=bakeAtlas(shops,frontKey,'fascia');
    if(!glazing || !signs){
        glazing?.texture.dispose();
        signs?.texture.dispose();
        return;
    }
    const mat=new THREE.MeshLambertMaterial({map:glazing.texture});
    const cutoff=(1-SHOP_FASCIA_HEIGHT/SHOPFRONT_HEIGHT).toFixed(6);
    const signInset=.5/signs.height;
    mat.onBeforeCompile=s=>{
        s.uniforms.shopFascias={value:signs.texture};
        const varyings='varying vec2 vFasciaUv; varying float vFasciaHeight;\n';
        s.vertexShader=varyings+'attribute vec2 storefrontCell, fasciaCell;\nattribute float storefrontBottom;\n'+
            s.vertexShader.replace('#include <uv_vertex>',`#include <uv_vertex>
                vec2 storefrontUV=mix(vec2(.007,storefrontBottom),vec2(.993),uv);
                vMapUv=(storefrontCell+storefrontUV)/vec2(${glazing.columns}.0,${glazing.rows}.0);
                vFasciaHeight=(storefrontUV.y-${cutoff})/(1.0-${cutoff});
                vec2 fasciaUV=vec2(storefrontUV.x,mix(${signInset},${1-signInset},vFasciaHeight));
                vFasciaUv=(fasciaCell+fasciaUV)/vec2(${signs.columns}.0,${signs.rows}.0);`);
        s.fragmentShader=varyings+'uniform sampler2D shopFascias;\n'+s.fragmentShader.replace('#include <map_fragment>',`
            vec2 glassDx=dFdx(vMapUv), glassDy=dFdy(vMapUv), signDx=dFdx(vFasciaUv), signDy=dFdy(vFasciaUv);
            if(vFasciaHeight>=0.0) diffuseColor*=textureGrad(shopFascias,vFasciaUv,signDx,signDy);
            else diffuseColor*=textureGrad(map,vMapUv,glassDx,glassDy);`);
    };
    mat.customProgramCacheKey=()=>'kudrovo-storefront-'+glazing.columns+'x'+glazing.rows+'-'+signs.columns+'x'+signs.rows+'-'+signs.height;
    mat.addEventListener('dispose',()=>{glazing.texture.dispose();signs.texture.dispose();});
    const groups=new Map<string,{x:number;y:number;fronts:Front[]}>();
    const cellSize = TILE / 2;
    for(const s of shops){
        const x=(Math.floor(s.point[0]/cellSize)+.5)*cellSize,y=(Math.floor(s.point[1]/cellSize)+.5)*cellSize,key=x+','+y;
        let group=groups.get(key);if(!group)groups.set(key,group={x,y,fronts:[]});group.fronts.push(s);
    }
    for(const b of groups.values()){
        const g=new THREE.PlaneGeometry(1,1),mesh=new THREE.InstancedMesh(g,mat,b.fronts.length),cells:number[]=[],fascias:number[]=[],bottoms:number[]=[];
        mesh.name='Витрины и вывески';
        mesh.userData.storefrontIds=b.fronts.map(s=>s.osm);
        b.fronts.forEach((s,i)=>{
            const co=Math.cos(s.angle),si=Math.sin(s.angle),slot=glazing.slots.get(frontGlazingKey(s))!,fascia=signs.slots.get(frontKey(s))!;
            const plaque=s.display==='plaque';
            const m=new THREE.Matrix4().makeBasis(new THREE.Vector3(co*s.width,si*s.width,0),new THREE.Vector3(0,0,plaque ? .67 : 2.8),new THREE.Vector3(si,-co,0));
            m.setPosition(s.point[0]-b.x,s.point[1]-b.y,plaque ? 2.08 : 1.57);mesh.setMatrixAt(i,m);
            cells.push(slot%glazing.columns,glazing.rows-1-Math.floor(slot/glazing.columns));
            fascias.push(fascia%signs.columns,signs.rows-1-Math.floor(fascia/signs.columns));
            // Address-only sites carry a nameplate; only measured ground-floor POIs use the glazing artwork.
            bottoms.push(plaque ? .765 : .007);
        });
        g.setAttribute('storefrontCell',new THREE.InstancedBufferAttribute(new Float32Array(cells),2));
        g.setAttribute('fasciaCell',new THREE.InstancedBufferAttribute(new Float32Array(fascias),2));
        g.setAttribute('storefrontBottom',new THREE.InstancedBufferAttribute(new Float32Array(bottoms),1));
        mesh.computeBoundingSphere();const lod=new THREE.LOD();lod.position.set(b.x,b.y,0);lod.addLevel(mesh,0);lod.addLevel(new THREE.Group(),240,.08);root.add(lod);
    }
}
