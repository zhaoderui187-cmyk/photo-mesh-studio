import test from 'node:test';
import assert from 'node:assert/strict';
import {buildRelief,foreground,bounds} from '../web/mesh.mjs';
import {makeGlb,readGlb} from '../web/glb.mjs';
const make=(w,h,fill)=>Uint8ClampedArray.from(Array.from({length:w*h},(_,i)=>fill(i%w,i/w|0)).flat());
const translucent=make(12,12,(x,y)=>x>1&&x<10&&y>1&&y<9?[205,110,55,255]:[0,0,0,0]);
const solid=make(12,12,(x,y)=>x>1&&x<10&&y>1&&y<9?[205,110,55,255]:[230,232,236,255]);
test('foreground respects transparency and flat backgrounds',()=>{
  const a=foreground(translucent,12,12),b=foreground(solid,12,12);
  assert.equal(a.kind,'alpha');assert.equal(b.kind,'flat');assert.deepEqual(a.mask,b.mask);
  assert.equal(foreground(solid,12,12,false).mask.filter(Boolean).length,144);
});
test('complex backgrounds are kept, empty input rejected',()=>{
  const p=make(7,7,(x,y)=>[x*40,y*35,200,255]);
  const m=foreground(p,7,7,true);
  assert.equal(m.kind,'complex');assert.equal(m.mask.filter(Boolean).length,49);
  assert.throws(()=>buildRelief(make(4,4,()=>[0,0,0,0]),4,4),/没检测到/);
  assert.throws(()=>foreground(new Uint8Array(4),3,3),/尺寸/);
});
test('relief has consistently oriented closed triangles and a flat rear',()=>{
  const m=buildRelief(translucent,12,12,.58);
  const p=m.positions,f=m.indices,n=m.normals,edge=new Map();
  let volume=0;
  for(let i=0;i<f.length;i+=3){
    const [a,b,c]=f.subarray(i,i+3);
    for(const [u,v] of [[a,b],[b,c],[c,a]]){
      const k=`${Math.min(u,v)}:${Math.max(u,v)}`;
      const s=edge.get(k)||[0,0];s[u<v?0:1]++;edge.set(k,s);
    }
    const x=a*3,y=b*3,z=c*3;
    volume+=(p[y+1]*p[z+2]-p[y+2]*p[z+1])*p[x]+(p[y+2]*p[z]-p[y]*p[z+2])*p[x+1]+(p[y]*p[z+1]-p[y+1]*p[z])*p[x+2];
  }
  assert.ok(volume>0);for(const v of edge.values())assert.deepEqual(v,[1,1]);
  const z=new Set([...p].filter((_,i)=>i%3===2));
  assert.ok(z.size>1);
  for(let i=1;i<p.length/3;i+=2) assert.equal(p[i*3+2],p[5]);
  for(let i=0;i<n.length;i+=3)assert.ok(Math.abs(Math.hypot(n[i],n[i+1],n[i+2])-1)<1e-6);
  const f0=buildRelief(translucent,12,12,0),f1=buildRelief(translucent,12,12,1);
  const span=({positions})=>{const {min,max}=bounds(positions);return max[2]-min[2];};
  assert.ok(span(f1)>2*span(f0));
});
test('GLB binary round-trip preserves positions, colors and triangle indices',()=>{
  const m=buildRelief(solid,12,12),buf=makeGlb(m), res=readGlb(buf);
  assert.equal(new DataView(buf).getUint32(8,true),buf.byteLength);
  assert.deepEqual(res.indices,m.indices);
  assert.equal(res.positions.length,m.positions.length);
  assert.ok(res.positions.every((v,i)=>Math.abs(v-m.positions[i])<1e-6));
  assert.ok(res.colors.every((v,i)=>Math.abs(v-m.colors[i])<1e-6));
});
test('GLB rejects short, corrupt and unsupported data',()=>{
  const b=makeGlb(buildRelief(solid,12,12));
  assert.throws(()=>readGlb(b.slice(0,40)),/GLB/);
  new DataView(b).setUint32(0,0,true);
  assert.throws(()=>readGlb(b),/GLB/);
});
