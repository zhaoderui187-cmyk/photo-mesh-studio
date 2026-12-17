// Minimal glTF 2.0 subset for a self-contained, indexed per-vertex color mesh.
import {bounds,linearToSrgb,normalizeGeometry,normalsFor,srgbToLinear} from './mesh.mjs';
const MAGIC=0x46546c67, JSON_CHUNK=0x4e4f534a, BIN_CHUNK=0x004e4942, align=n=>(n+3)&~3;
export function makeGlb(mesh){
  const {positions,normals,indices,colors}=mesh;
  const linear=Float32Array.from(colors,srgbToLinear);
  const all=[positions,normals,linear,indices];
  const {min,max}=bounds(positions);
  let len=0;
  const bufferViews=all.map((a,i)=>{const v={buffer:0,byteOffset:len,byteLength:a.byteLength,target:i===3?34963:34962};len+=a.byteLength;return v;});
  const units=positions.length/3;
  const accessors=all.map((a,i)=>({bufferView:i,componentType:i===3?5125:5126,count:i===3?a.length:units,type:i===3?'SCALAR':'VEC3'}));
  Object.assign(accessors[0],{min,max});
  const g={asset:{version:'2.0',generator:'Formfield local'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],meshes:[{name:'Formfield relief',primitives:[{attributes:{POSITION:0,NORMAL:1,COLOR_0:2},indices:3,material:0}]}],materials:[{pbrMetallicRoughness:{metallicFactor:0,roughnessFactor:.84}}],buffers:[{byteLength:len}],bufferViews,accessors};
  const json=new TextEncoder().encode(JSON.stringify(g)), jl=align(json.length), total=28+jl+align(len);
  const bytes=new Uint8Array(total), d=new DataView(bytes.buffer);
  for(const [i,v] of [[0,MAGIC],[4,2],[8,total],[12,jl],[16,JSON_CHUNK],[20+jl,align(len)],[24+jl,BIN_CHUNK]])d.setUint32(i,v,true);
  bytes.fill(32,20,20+jl);bytes.set(json,20);
  all.forEach((a,i)=>{const base=28+jl+bufferViews[i].byteOffset;for(let k=0;k<a.length;k++){if(i===3)d.setUint32(base+4*k,a[k],true);else d.setFloat32(base+4*k,a[k],true);}});
  return bytes.buffer;
}
export function readGlb(buffer){
  const invalid=()=>{throw new Error('GLB 无效或不是支持的单网格顶点色格式。');};
  if(!(buffer instanceof ArrayBuffer)||buffer.byteLength<32||buffer.byteLength>64*1024*1024)invalid();
  const d=new DataView(buffer);
  if(d.getUint32(0,true)!==MAGIC||d.getUint32(4,true)!==2||d.getUint32(8,true)!==d.byteLength)invalid();
  const jl=d.getUint32(12,true),base=28+jl;
  if(jl%4||jl>2*1024*1024||base>d.byteLength||d.getUint32(16,true)!==JSON_CHUNK||d.getUint32(base-4,true)!==BIN_CHUNK||d.getUint32(base-8,true)!==d.byteLength-base)invalid();
  let g;
  try{g=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,jl)));}catch{invalid();}
  const p=g?.meshes?.[0]?.primitives?.[0];
  if(g?.asset?.version!=='2.0'||g.meshes?.length!==1||g.meshes[0].primitives.length!==1||!p?.attributes||!Number.isInteger(p.indices)||(p.mode!==undefined&&p.mode!==4)||g.buffers?.length!==1||g.buffers[0].uri||g.extensionsRequired?.length)invalid();
  if(g.nodes?.some(n=>n.matrix||n.rotation||n.translation||n.scale)||g.materials?.some(m=>m.pbrMetallicRoughness?.baseColorTexture))invalid();
  const get=(index,want,numMax)=>{
    const a=Number.isInteger(index)?g.accessors?.[index]:null,b=g.bufferViews?.[a?.bufferView];
    if(!a||!b||a.sparse||b.buffer!==0||!want.includes(a.type)||!Number.isInteger(a.count)||a.count<1||a.count>numMax)invalid();
    const l={SCALAR:1,VEC3:3,VEC4:4}[a.type],s={5121:1,5123:2,5125:4,5126:4}[a.componentType];
    if(!s|| (a.type==='SCALAR'&&a.componentType===5126))invalid();
    const off=b.byteOffset??0,rel=a.byteOffset??0,stride=b.byteStride??l*s,bl=b.byteLength;
    if(![off,rel,stride,bl].every(v=>Number.isInteger(v)&&v>=0)||stride<l*s||off+bl>d.byteLength-base||rel+(a.count-1)*stride+l*s>bl)invalid();
    const values=new (a.type==='SCALAR'?Uint32Array:Float32Array)(a.count*l);
    for(let i=0;i<a.count;i++)for(let j=0;j<l;j++){
      const k=base+off+rel+i*stride+j*s;
      let v=a.componentType===5126?d.getFloat32(k,true):s===4?d.getUint32(k,true):s===2?d.getUint16(k,true):d.getUint8(k);
      if(!Number.isFinite(v))invalid();
      if(a.normalized&&a.componentType!==5126)v/=(2**(8*s)-1);
      values[i*l+j]=v;
    }
    return {values,l,type:a.componentType,count:a.count,normalized:a.normalized};
  };
  const raw=get(p.attributes.POSITION,['VEC3'],1000000);
  if(raw.type!==5126||raw.count<3)invalid();
  const positions=normalizeGeometry(raw.values),indices=get(p.indices,['SCALAR'],6000000).values;
  if(!indices.length||indices.length%3||indices.some(i=>i>=raw.count))invalid();
  const normals=normalsFor(positions,indices),colors=new Float32Array(positions.length);
  const c=p.attributes.COLOR_0===undefined?null:get(p.attributes.COLOR_0,['VEC3','VEC4'],1000000);
  if(c&&(c.count!==raw.count||(c.type!==5126&&!c.normalized)))invalid();
  const baseColor=g.materials?.[p.material]?.pbrMetallicRoughness?.baseColorFactor ?? [1,1,1,1];
  for(let i=0;i<colors.length;i++)colors[i]=c?linearToSrgb(Math.max(0,Math.min(1,c.values[Math.floor(i/3)*c.l+i%3]*baseColor[i%3]))):[.74,.65,.93][i%3];
  return {positions,indices,normals,colors};
}
