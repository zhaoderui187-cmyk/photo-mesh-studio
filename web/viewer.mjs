const PI=Math.PI, MAX=6000, clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const smooth=(t)=>{t=clamp(t,0,1);return t*t*(3-2*t);};
const fract=x=>x-Math.floor(x);
const rng=i=>fract(Math.sin(i*37.419+71.33)*43758.5453);
const vert=`#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aColor;
layout(location=2) in vec3 aNormal;
uniform vec4 uRot;
uniform vec4 uCamera;
uniform vec4 uStyle;
out vec3 vColor;
out float vFade;
vec3 rotate(vec3 p){
  vec3 q=vec3(uRot.x*p.x-uRot.y*p.z,p.y,uRot.y*p.x+uRot.x*p.z);
  return vec3(q.x,uRot.z*q.y-uRot.w*q.z,uRot.w*q.y+uRot.z*q.z);
}
void main(){
  vec3 q=rotate(aPos);
  float z=uCamera.z-q.z;
  gl_Position=vec4(q.x*uCamera.x,q.y*uCamera.y,(z-.1)*1.005-.1,z);
  gl_PointSize=uStyle.z;
  vec3 n=rotate(aNormal);
  float diffuse=max(0.0,dot(n,normalize(vec3(-.52,.68,1.0))));
  float rim=(1.0-abs(n.z))*0.13*max(0.2,n.x+.54);
  vColor=uStyle.x==1.0 ? aColor*(.64+.42*diffuse)+rim*vec3(.55,.4,1.) : aColor;
  vFade=uStyle.x==0.0 ? max(.14,1.-.19*length(aPos.xz)) : 1.;
}`;
const frag=`#version 300 es
precision highp float;
uniform vec4 uStyle;
in vec3 vColor;
in float vFade;
out vec4 pixel;
void main(){
  float opacity=uStyle.y*vFade;
  if(uStyle.x==2.0){
    float d=length(gl_PointCoord-.5)*2.;
    if(d>1.)discard;
    opacity*=1.-smoothstep(.2,1.,d);
  }
  pixel=vec4(vColor,opacity);
}`;
function sceneGL(gl){
  const shader=(type,src)=>{const s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(s));return s;};
  const pg=gl.createProgram();gl.attachShader(pg,shader(gl.VERTEX_SHADER,vert));gl.attachShader(pg,shader(gl.FRAGMENT_SHADER,frag));gl.linkProgram(pg);
  if(!gl.getProgramParameter(pg,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(pg));
  gl.useProgram(pg);gl.enable(gl.DEPTH_TEST);gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
  const uniforms=['uRot','uCamera','uStyle'].map(n=>gl.getUniformLocation(pg,n));
  function make(indexed=false){
    const vao=gl.createVertexArray();gl.bindVertexArray(vao);
    const buffers=Array.from({length:3},(_,i)=>{const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.vertexAttribPointer(i,3,gl.FLOAT,false,0,0);gl.enableVertexAttribArray(i);return b;});
    const index=indexed?gl.createBuffer():null;
    if(index)gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,index);
    gl.bindVertexArray(null);
    return {vao,buffers,index};
  }
  const mesh=make(true),grid=make(),points=make();
  const put=(obj,i,data,usage=gl.STATIC_DRAW)=>{gl.bindBuffer(gl.ARRAY_BUFFER,obj.buffers[i]);gl.bufferData(gl.ARRAY_BUFFER,data,usage);};
  function gridData(y){
    const gp=[],gc=[];
    for(let i=-10;i<=10;i++){
      const k=i*.25,h=i===0?1.4:1;
      gp.push(-2.5,y,k,2.5,y,k,k,y,-2.5,k,y,2.5);for(let j=0;j<4;j++)gc.push(.36*h,.34*h,.45*h);
    }
    put(grid,0,new Float32Array(gp));put(grid,1,new Float32Array(gc));put(grid,2,new Float32Array(gp.length));grid.n=gp.length/3;
  }
  put(points,2,new Float32Array(MAX*3));gridData(-1.06);
  return {
    setup(m,y){put(mesh,0,m.positions);put(mesh,1,m.colors);put(mesh,2,m.normals);gl.bindVertexArray(mesh.vao);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,m.indices,gl.STATIC_DRAW);mesh.n=m.indices.length;gridData(y);},
    particles(c){put(points,1,c);},
    draw(o){
      const {view,mode,alpha,pp,count,w,h,dpr}=o;
      gl.viewport(0,0,w,h);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      gl.useProgram(pg);gl.uniform4fv(uniforms[0],view.rot);gl.uniform4f(uniforms[1],view.f/aspect(w,h),view.f,view.dist,0);
      gl.uniform4f(uniforms[2],0,.40,1,0);gl.bindVertexArray(grid.vao);gl.drawArrays(gl.LINES,0,grid.n);
      if(mesh.n&&alpha>.015){gl.depthMask(alpha>.85);gl.uniform4f(uniforms[2],1,alpha,1,0);gl.bindVertexArray(mesh.vao);gl.drawElements(gl.TRIANGLES,mesh.n,gl.UNSIGNED_INT,0);gl.depthMask(true);}
      if(mode&&count){put(points,0,pp,gl.DYNAMIC_DRAW);gl.uniform4f(uniforms[2],2,.85,(mode===3?3.6:3.1)*dpr,0);gl.depthMask(false);gl.bindVertexArray(points.vao);gl.drawArrays(gl.POINTS,0,count);gl.depthMask(true);}
    }
  };
}
const aspect=(w,h)=>w/Math.max(1,h);
function scene2D(ctx){
  let mesh=null,floor=-1.06,pc;
  const rgb=([r,g,b])=>`rgb(${r*255},${g*255},${b*255})`;
  return {
    setup(m,y){mesh=m;floor=y;},
    particles(c){pc=c;},
    draw(o){
      const {view,mode,alpha,pp,count,w,h,dpr}=o;
      const [cy,sy,cx,sx]=view.rot;
      const project=(x,y,z)=>{
        const Z=sy*x+cy*z,Y=cx*y-sx*Z,Q=sx*y+cx*Z,scale=h*.5*view.f/Math.max(.14,view.dist-Q);
        return [w*.5+(cy*x-sy*z)*scale,h*.5-Y*scale,Q];
      };
      ctx.clearRect(0,0,w,h);ctx.lineWidth=.7*dpr;ctx.strokeStyle='#6f68844a';ctx.beginPath();
      for(let i=-10;i<=10;i++)for(const k of [0,1]){
        const a=k?project(i*.25,floor,-2.5):project(-2.5,floor,i*.25);
        const b=k?project(i*.25,floor,2.5):project(2.5,floor,i*.25);
        if(Math.max(a[2],b[2])<view.dist-.12){ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);}
      }
      ctx.stroke();
      if(mesh&&alpha>.015){
        const {positions:p,indices:f,colors:c,normals:n}=mesh,pts=[],face=[];
        for(let j=0;j<p.length;j+=3)pts.push(project(p[j],p[j+1],p[j+2]));
        // At extreme AI mesh complexity, sample for the software preview only.
        const stride=3*Math.max(1,Math.ceil(f.length/3/34000));
        for(let i=0;i<f.length;i+=stride){
          const a=pts[f[i]],b=pts[f[i+1]],d=pts[f[i+2]];
          if(Math.max(a[2],b[2],d[2])>view.dist-.12||(b[0]-a[0])*(d[1]-a[1])-(b[1]-a[1])*(d[0]-a[0])>=0)continue;
          face.push([i,a[2]+b[2]+d[2]]);
        }
        face.sort((a,b)=>a[1]-b[1]);ctx.globalAlpha=alpha;
        for(const [i] of face){
          const u=f[i]*3,v=f[i+1]*3,z=f[i+2]*3;
          const nz=sx*n[u+1]+cx*(sy*n[u]+cy*n[u+2]),ny=cx*n[u+1]-sx*(sy*n[u]+cy*n[u+2]);
          const light=.69+.37*Math.max(0,.44*ny+.83*nz);
          const paint=rgb([0,1,2].map(k=>(c[u+k]+c[v+k]+c[z+k])/3*light));
          ctx.beginPath();const a=pts[f[i]],b=pts[f[i+1]],d=pts[f[i+2]];
          ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.lineTo(d[0],d[1]);ctx.closePath();
          ctx.fillStyle=paint;ctx.fill();
          if(alpha>.96){ctx.strokeStyle=paint;ctx.lineWidth=.62*dpr;ctx.stroke();}
        }
      }
      if(mode&&pc){
        ctx.globalAlpha=.81;
        for(let j=0;j<count*3;j+=3){
          const [x,y,z]=project(pp[j],pp[j+1],pp[j+2]);if(z>view.dist-.12)continue;
          ctx.fillStyle=rgb(pc.subarray(j,j+3));ctx.fillRect(x,y,1.65*dpr,1.65*dpr);
        }
      }
      ctx.globalAlpha=1;
    }
  };
}
function sampleSurface(m){
  const {positions:p,indices:f,colors:c}=m, cum=new Float64Array(f.length/3);
  let area=0;
  for(let k=0;k<f.length;k+=3){
    const a=f[k]*3,b=f[k+1]*3,d=f[k+2]*3;
    const x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2],X=p[d]-p[a],Y=p[d+1]-p[a+1],Z=p[d+2]-p[a+2];
    area+=Math.hypot(y*Z-z*Y,z*X-x*Z,x*Y-y*X);cum[k/3]=area;
  }
  const pos=new Float32Array(MAX*3),col=new Float32Array(MAX*3), seeds=new Float32Array(MAX*4);
  for(let i=0;i<MAX;i++){
    const target=rng(i+7)*area;
    let lo=0,hi=cum.length-1;
    while(lo<hi){const mid=(lo+hi)>>1;if(cum[mid]<target)lo=mid+1;else hi=mid;}
    const a=f[3*lo]*3,b=f[3*lo+1]*3,d=f[3*lo+2]*3,r=Math.sqrt(rng(4*i+431)),t=rng(i+2329),u=1-r,v=r*(1-t),w=r*t;
    for(let j=0;j<3;j++){pos[3*i+j]=p[a+j]*u+p[b+j]*v+p[d+j]*w;col[3*i+j]=Math.min(1,(c[a+j]*u+c[b+j]*v+c[d+j]*w)*.50+[.49,.41,.60][j]);}
    for(let j=0;j<4;j++)seeds[i*4+j]=rng(i*5+j+5012);
  }
  return {pos,col,seeds};
}
export function createViewer(canvas){
  let gl=canvas.getContext('webgl2',{alpha:true,antialias:true,premultipliedAlpha:false});
  let renderer;
  if(gl){
    try{renderer=sceneGL(gl);}
    catch(error){
      console.warn('WebGL 初始化失败，切换到 CPU Canvas。',error.message);
      const copy=canvas.cloneNode();canvas.replaceWith(copy);canvas=copy;gl=null;
    }
  }
  if(!renderer){
    const ctx=canvas.getContext('2d');
    if(!ctx)throw new Error('浏览器不支持 Canvas 预览。');
    renderer=scene2D(ctx);
  }
  const backend=gl?'WebGL 2':'CPU Canvas';
  let mesh=null,cloud;
  let mode=0,power=.55,count=2400,from=0,spin=false,lost=false,floor=-1.06;
  let yaw=.30,pitch=.20,dist=3.32,elapsed=0,last=performance.now(),frame=0,dirty=true,tracking=null;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)'),pp=new Float32Array(MAX*3);
  function kick(){dirty=true;if(!frame&&!lost)frame=requestAnimationFrame(draw);}
  function draw(t){
    frame=0;
    if(lost)return;
    const dt=Math.min(Math.max(0,(t-last)*.001),.045);last=t;
    if(spin)yaw=(yaw+dt*.49)%(2*PI);
    const ongoing=mode===3&&!reduced.matches||((mode===1||mode===2)&&!reduced.matches&&t-from<2500);
    if(!dirty&&!spin&&!ongoing)return;
    const auto=spin||ongoing;if(auto)frame=requestAnimationFrame(draw);
    dirty=false;
    const dpr=Math.min(2,window.devicePixelRatio||1);
    const w=Math.max(1,Math.round(canvas.clientWidth*dpr)),h=Math.max(1,Math.round(canvas.clientHeight*dpr));
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
    const rot=[Math.cos(yaw),Math.sin(yaw),Math.cos(pitch),Math.sin(pitch)];
    elapsed=reduced.matches?2.5:Math.max(0,(t-from)*.001);
    let alpha=1;
    if(mode&&cloud){
      const {pos,seeds}=cloud,progress=smooth(elapsed/1.65);
      alpha=mode===1?.18+.75*progress:mode===2?1-.93*smooth(elapsed/.66):.82;
      for(let i=0;i<count;i++){
        const j=i*3,k=4*i,s=seeds[k],u=seeds[k+1],v=seeds[k+2],r=seeds[k+3];
        const x=pos[j],y=pos[j+1],z=pos[j+2];
        if(mode===1){
          const a=(1-progress)*(1+power),angle=2*PI*s+a*2.3;
          pp[j]=x+(Math.cos(angle)*(1.1+u)-.3*x)*a;
          pp[j+1]=y+(2*v-1)*1.3*a;
          pp[j+2]=z+(Math.sin(angle)*(1.1+u)-.3*z)*a;
        }else if(mode===2){
          const a=progress*(.26+power*2.05),mag=.9+v,θ=2*PI*s,vy=2*u-1;
          pp[j]=x+(x*.54+Math.cos(θ)*mag)*a;
          pp[j+1]=y+(y*.48+vy*mag)*a-.25*progress*progress;
          pp[j+2]=z+(z*.56+Math.sin(θ)*mag)*a;
        }else{
          const θ=2*PI*s+elapsed*(.26+power*.7)*(.75+v),radius=1.00+u*(.24+power*.40);
          pp[j]=radius*Math.cos(θ);pp[j+1]=(v-.5)*1.45+.21*Math.sin(θ+2*PI*r);pp[j+2]=radius*Math.sin(θ);
        }
      }
    }
    renderer.draw({view:{rot,dist:dist*Math.max(1,.93/aspect(w,h)),f:2.6},mode,alpha,pp,count:cloud?count:0,w,h,dpr});
  }
  new ResizeObserver(kick).observe(canvas);
  canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();lost=true;});
  canvas.addEventListener('webglcontextrestored',()=>{lost=false;renderer=sceneGL(gl);if(mesh){renderer.setup(mesh,floor);renderer.particles(cloud.col);}kick();});
  canvas.addEventListener('pointerdown',e=>{if(tracking!==null||e.button!==0)return;tracking={id:e.pointerId,x:e.clientX,y:e.clientY};canvas.setPointerCapture(e.pointerId);});
  canvas.addEventListener('pointermove',e=>{
    if(tracking?.id!==e.pointerId)return;
    yaw=(yaw+(e.clientX-tracking.x)*.009)%(2*PI);pitch=clamp(pitch+(e.clientY-tracking.y)*.009,-1.48,1.48);
    tracking.x=e.clientX;tracking.y=e.clientY;kick();
  });
  for(const name of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(name,e=>{if(tracking?.id===e.pointerId)tracking=null;});
  canvas.addEventListener('wheel',e=>{e.preventDefault();dist=clamp(dist*Math.exp(e.deltaY*.0016),1.75,8.5);kick();},{passive:false});
  function reset(front=false){yaw=front?0:.30;pitch=front?0:.20;dist=3.32;kick();}
  canvas.addEventListener('keydown',e=>{
    switch(e.key){
      case 'ArrowLeft':yaw-=.12;break;case 'ArrowRight':yaw+=.12;break;
      case 'ArrowUp':pitch=clamp(pitch-.12,-1.48,1.48);break;case 'ArrowDown':pitch=clamp(pitch+.12,-1.48,1.48);break;
      case '+':case '=':dist=clamp(dist*.90,1.75,8.5);break;case '-':dist=clamp(dist*1.11,1.75,8.5);break;
      case 'Home':reset();break;default:return;
    }
    e.preventDefault();kick();
  });
  return {
    backend,
    setMesh(m){
      cloud=sampleSurface(m);mesh=m;floor=1;
      for(let i=1;i<m.positions.length;i+=3)floor=Math.min(floor,m.positions[i]);
      floor-=.08;renderer.setup(mesh,floor);renderer.particles(cloud.col);from=performance.now();kick();
    },
    setEffects({effect,density,intensity},restart=false){
      if(mode!==effect||restart)from=performance.now();mode=effect;count=clamp(density|0,0,MAX);power=clamp(intensity,0,1);kick();
    },
    setSpin(on){spin=on;last=performance.now();kick();},
    reset
  };
}
