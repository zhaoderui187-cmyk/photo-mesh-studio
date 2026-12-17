// Grid reconstruction. Input color is sRGB. World space uses +Y up and +Z front.
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
export const srgbToLinear=(x)=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
export const linearToSrgb=(x)=>x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055;
export function foreground(rgba,w,h,remove=true){
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w*h>800000||rgba.length!==4*w*h)throw new Error('图像尺寸异常。');
  const n=w*h, mask=new Uint8Array(n);
  let transparent=0;
  for(let i=0;i<n;i++){mask[i]=+(rgba[4*i+3]>87);transparent+=1-mask[i];}
  if(transparent>0||!remove)return {mask,kind:transparent?'alpha':'none'};
  const corners=[0,w-1,(h-1)*w,n-1];
  const center=[0,1,2].map(k=>corners.reduce((t,v)=>t+rgba[4*v+k],0)/4);
  const dist=(i)=>(rgba[4*i]-center[0])**2+(rgba[4*i+1]-center[1])**2+(rgba[4*i+2]-center[2])**2;
  if(corners.some(i=>dist(i)>34**2))return {mask,kind:'complex'};
  const queue=new Int32Array(n);let head=0,tail=0;
  const push=(i)=>{if(mask[i]&&dist(i)<48**2){mask[i]=0;queue[tail++]=i;}};
  for(let x=0;x<w;x++){push(x);push((h-1)*w+x);}
  for(let y=0;y<h;y++){push(y*w);push(y*w+w-1);}
  while(head<tail){
    const i=queue[head++],x=i%w;
    if(x)push(i-1);if(x<w-1)push(i+1);if(i>=w)push(i-w);if(i<n-w)push(i+w);
  }
  return {mask,kind:tail?'flat':'complex'};
}
export function normalsFor(p,f){
  const n=new Float32Array(p.length);
  for(let i=0;i<f.length;i+=3){
    const a=f[i]*3,b=f[i+1]*3,c=f[i+2]*3;
    const x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2],
      X=p[c]-p[a],Y=p[c+1]-p[a+1],Z=p[c+2]-p[a+2];
    const nx=y*Z-z*Y,ny=z*X-x*Z,nz=x*Y-y*X;
    for(const k of [a,b,c]){n[k]+=nx;n[k+1]+=ny;n[k+2]+=nz;}
  }
  for(let i=0;i<n.length;i+=3){
    const d=Math.hypot(n[i],n[i+1],n[i+2]);
    if(d>1e-16){n[i]/=d;n[i+1]/=d;n[i+2]/=d;}else n[i+2]=1;
  }
  return n;
}
export function bounds(p){
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for(let i=0;i<p.length;i++){const k=i%3;min[k]=Math.min(min[k],p[i]);max[k]=Math.max(max[k],p[i]);}
  return {min,max};
}
export function normalizeGeometry(p){
  const {min,max}=bounds(p),size=Math.max(...max.map((m,k)=>m-min[k]));
  if(!Number.isFinite(size)||size<1e-8)throw new Error('模型没有有效的空间范围。');
  return Float32Array.from(p,(v,i)=>(v-(min[i%3]+max[i%3])/2)*2/size);
}
export function buildRelief(rgba,w,h,depth=.58,remove=true){
  if(w*h>256*256)throw new Error('浮雕网格过大。');
  const {mask,kind}=foreground(rgba,w,h,remove);
  let xmin=w,xmax=-1,ymin=h,ymax=-1;
  const at=(x,y)=>x>=0&&x<w&&y>=0&&y<h&&!!mask[y*w+x];
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(at(x,y)){xmin=Math.min(x,xmin);xmax=Math.max(x,xmax);ymin=Math.min(y,ymin);ymax=Math.max(y,ymax);}
  if(xmax<0)throw new Error('没检测到前景。请换透明底图片，或取消移除纯色背景。');
  // Bridge ambiguous diagonal contacts so the front and back form a coherent shell.
  for(let y=ymin;y<ymax;y++)for(let x=xmin;x<xmax;x++){
    const a=at(x,y),b=at(x+1,y),c=at(x,y+1),d=at(x+1,y+1);
    if(a&&d&&!b&&!c)mask[y*w+x+1]=2;
    if(b&&c&&!a&&!d)mask[y*w+x]=2;
  }
  const scale=2/Math.max(xmax-xmin+1,ymax-ymin+1),mx=(xmin+xmax+1)/2,my=(ymin+ymax+1)/2;
  const stride=w+1, ids=new Int32Array((w+1)*(h+1));ids.fill(-1);
  const p=[],col=[],idx=[]; let sum=[0,0,0],cells=0;
  for(let i=0;i<w*h;i++)if(mask[i]===1){for(let t=0;t<3;t++)sum[t]+=rgba[4*i+t]/255;cells++;}
  sum=sum.map(v=>v/cells);
  const get=(x,y)=>{
    const u=y*stride+x;if(ids[u]>=0)return ids[u];
    let rgb=[0,0,0],n=0,solid=0,light=0,weight=0;
    for(let dy=-1;dy<=0;dy++)for(let dx=-1;dx<=0;dx++)if(at(x+dx,y+dy)){
      solid++;const i=(y+dy)*w+x+dx;
      if(mask[i]!==1)continue;
      n++;for(let k=0;k<3;k++)rgb[k]+=rgba[4*i+k]/255;
    }
    for(let dy=-2;dy<=1;dy++)for(let dx=-2;dx<=1;dx++)if(at(x+dx,y+dy)){
      const i=(y+dy)*w+x+dx;if(mask[i]!==1)continue;
      const f=1/(1+(dx+.5)**2+(dy+.5)**2);weight+=f;
      light+=f*(.2126*rgba[4*i]+.7152*rgba[4*i+1]+.0722*rgba[4*i+2])/255;
    }
    rgb=n?rgb.map(v=>v/n):sum;
    const l=weight?light/weight:.5;
    const z=.065+clamp(depth,0,1)*(.045+.37*l+.065*(solid/4));
    const X=(x-mx)*scale,Y=(my-y)*scale, j=p.length/3;ids[u]=j;
    p.push(X,Y,z,X,Y,-.08);
    col.push(...rgb,...sum.map(v=>.045+.58*v));
    return j;
  };
  const quad=(a,b,c,d)=>idx.push(a,b,c,a,c,d);
  for(let y=ymin;y<=ymax;y++)for(let x=xmin;x<=xmax;x++)if(at(x,y)){
    const a=get(x,y),b=get(x+1,y),c=get(x+1,y+1),d=get(x,y+1);
    quad(a,d,c,b);quad(a+1,b+1,c+1,d+1);
    if(!at(x,y-1))quad(a,b,b+1,a+1);
    if(!at(x+1,y))quad(b,c,c+1,b+1);
    if(!at(x,y+1))quad(c,d,d+1,c+1);
    if(!at(x-1,y))quad(d,a,a+1,d+1);
  }
  // Center the model in depth without pushing the detail off the pivot.
  const {min,max}=bounds(p),m=(min[2]+max[2])/2;for(let i=2;i<p.length;i+=3)p[i]-=m;
  const positions=new Float32Array(p),indices=new Uint32Array(idx),colors=new Float32Array(col);
  return {positions,indices,colors,normals:normalsFor(positions,indices),kind};
}
