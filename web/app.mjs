import {buildRelief,foreground} from './mesh.mjs';
import {makeGlb,readGlb} from './glb.mjs';
import {createViewer} from './viewer.mjs';
const $=id=>document.getElementById(id), fmt=new Intl.NumberFormat('zh-CN');
const files=$('file'),generate=$('generate'),sel=$('mode'),thumb=$('thumb'),status=$('status'),depth=$('depth'),mask=$('mask'),exportBtn=$('export');
const buttons=[...document.querySelectorAll('[data-mode]')],resultType=$('result-type');
let viewer, input=null, result=null, busy=false, config={enabled:false}, previewURL='', effect=0, spin=false;
const labels={relief:'离线浮雕',ai:'AI 补全 3D'};
const capBytes=10*1024*1024;
function tell(s,error=false){status.textContent=s;status.dataset.error=String(error);}
function setControls(){
  const ai=sel.value==='ai';
  generate.disabled=busy||!input||(ai&&!config.enabled);
  sel.disabled=busy;files.disabled=busy;$('sample').disabled=busy;
  exportBtn.disabled=!result;
  $('relief-controls').hidden=ai;
  $('mode-note').textContent=ai
    ?config.enabled?`TripoSR · ${config.device}。模型会推断背面，输入以透明底或干净背景为佳。`:'未启用本地 TripoSR，请按 README 安装权重和依赖。'
    :'根据轮廓和明暗生成正面起伏，背面为平底，不是完整重建。';
}
function updateFx(restart=false){
  const density=Number($('density').value),intensity=Number($('power').value)/100;
  $('density-value').value=fmt.format(density);$('power-value').value=`${Math.round(intensity*100)}%`;$('depth-value').value=`${depth.value}%`;
  $('replay').disabled=!effect||!result;
  viewer?.setEffects({effect,density,intensity},restart);
}
async function decode(blob){
  const h=Array.from(new Uint8Array(await blob.slice(0,16).arrayBuffer()));
  const isPNG=h.slice(0,8).join(',')==='137,80,78,71,13,10,26,10';
  const isJPG=h[0]===255&&h[1]===216&&h[2]===255;
  const isWebP=String.fromCharCode(...h.slice(0,4))==='RIFF'&&String.fromCharCode(...h.slice(8,12))==='WEBP';
  if(!isPNG&&!isJPG&&!isWebP)throw new Error('仅支持 PNG、JPEG 和 WebP 图片。');
  const image=await createImageBitmap(blob,{imageOrientation:'from-image'});
  if(image.width<4||image.height<4||image.width*image.height>28000000||Math.max(image.width,image.height)>10000){image.close();throw new Error('图片尺寸须为 4 像素以上、最长边 10,000 以内，总像素不超过 2,800 万。');}
  return image;
}
function readPixels(image,size){
  const c=document.createElement('canvas'),s=size/Math.max(image.width,image.height);
  c.width=Math.max(1,Math.round(image.width*s));c.height=Math.max(1,Math.round(image.height*s));
  const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0,c.width,c.height);
  return {c,ctx,pixels:ctx.getImageData(0,0,c.width,c.height),w:c.width,h:c.height};
}
async function setInput(blob,name){
  if(!blob||busy)return false;
  busy=true;setControls();
  try{
    if(!blob.size||blob.size>capBytes)throw new Error('请选一张不超过 10 MB 的图片。');
    const image=await decode(blob);
    input?.image.close();if(previewURL)URL.revokeObjectURL(previewURL);
    previewURL=URL.createObjectURL(blob);thumb.src=previewURL;
    input={image,name};$('source-name').textContent=name;
    tell('图片已就绪。点击生成模型。');
    return true;
  }catch(e){tell(e instanceof DOMException?'图片无法解码，请重新导出后再试。':e.message,true);return false;}
  finally{busy=false;setControls();}
}
async function useSample(){
  try{
    const r=await fetch('/sample.png');
    if(!r.ok)throw new Error('示例图片加载失败。');
    if(await setInput(await r.blob(),'琥珀机器人 · 示例')){
      sel.value='relief';setControls();await create();
    }
  }catch(e){tell(e.message,true);}
}
function safeName(s){
  return s.replace(/\.(png|jpe?g|webp)$/i,'').replace(/[^\p{L}\p{N}_-]+/gu,'-').replace(/^-+|-+$/g,'').slice(0,70)||'formfield';
}
async function aiMesh(image){
  const {c,ctx,pixels,w,h}=readPixels(image,640);
  const {mask:fg,kind}=foreground(pixels.data,w,h,true);
  if(!fg.some(v=>v))throw new Error('没有可用的主体，换一张透明底或干净背景图片。');
  if(kind==='flat'){for(let i=0;i<fg.length;i++)if(!fg[i])pixels.data[4*i+3]=0;ctx.putImageData(pixels,0,0);}
  const blob=await new Promise((resolve)=>c.toBlob(resolve,'image/png'));
  if(!blob)throw new Error('无法转换输入图片。');
  const r=await fetch('/api/generate',{method:'POST',headers:{'Content-Type':'image/png','X-Formfield':'1'},body:blob});
  if(!r.ok){
    let body={};try{body=await r.json();}catch{}
    throw new Error(body.error||`AI 生成未完成（${r.status}）。`);
  }
  const bytes=await r.arrayBuffer();
  return {mesh:readGlb(bytes),bytes,kind};
}
async function create(){
  if(busy||!input)return;
  const mode=sel.value;
  if(mode==='ai'&&!config.enabled){tell('还没启用 AI 模型。',true);return;}
  busy=true;setControls();tell(mode==='ai'?'TripoSR 正在本机生成。CPU 可能需要几分钟，请保持页面打开。':'正在计算浮雕网格…');
  try{
    await new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)));
    let mesh,bytes,kind;
    if(mode==='relief'){
      const {pixels,w,h}=readPixels(input.image,142);
      mesh=buildRelief(pixels.data,w,h,Number(depth.value)/100,mask.checked);kind=mesh.kind;bytes=makeGlb(mesh);
    }else{({mesh,bytes,kind}=await aiMesh(input.image));}
    viewer?.setMesh(mesh);viewer?.reset();
    result={bytes,name:`${safeName(input.name)}-${mode==='ai'?'triposr':'relief'}.glb`};
    resultType.textContent=labels[mode];
    $('stats').textContent=`${fmt.format(mesh.positions.length/3)} 顶点 · ${fmt.format(mesh.indices.length/3)} 三角面`;
    tell(kind==='complex'?'已生成。背景不够单一，未自动抠除。':'已生成，可以旋转查看或下载。');
    updateFx(true);
  }catch(e){tell(e instanceof TypeError&&mode==='ai'?'无法连接本机 AI 服务。请确认启动窗口仍在运行。':e.message,true);}
  finally{busy=false;setControls();}
}
try{viewer=createViewer($('view'));if(viewer.backend!=='WebGL 2')$('view-hint').textContent='CPU 预览 · 拖动旋转';}
catch(e){$('view-hint').textContent='此浏览器无法显示三维预览，仍可导出。';console.warn(e.message);}
files.addEventListener('change',()=>{const first=files.files?.[0];files.value='';if(first)setInput(first,first.name);});
const drop=$('drop');
for(const events of ['dragover','dragenter'])drop.addEventListener(events,e=>{e.preventDefault();if(!busy)drop.classList.add('drag');});
drop.addEventListener('dragleave',()=>drop.classList.remove('drag'));
drop.addEventListener('drop',e=>{e.preventDefault();drop.classList.remove('drag');const first=e.dataTransfer.files[0];if(first&&!busy)setInput(first,first.name);});
window.addEventListener('dragover',e=>{if(e.dataTransfer?.types.includes('Files'))e.preventDefault();});
window.addEventListener('drop',e=>{if(e.dataTransfer?.types.includes('Files'))e.preventDefault();});
$('sample').addEventListener('click',useSample);generate.addEventListener('click',create);sel.addEventListener('change',setControls);
for(const b of buttons)b.addEventListener('click',()=>{effect=Number(b.dataset.mode);for(const x of buttons)x.setAttribute('aria-pressed',String(x===b));updateFx(true);});
$('replay').addEventListener('click',()=>updateFx(true));
for(const id of ['power','density','depth'])$(id).addEventListener('input',()=>updateFx());
$('spin').addEventListener('click',()=>{spin=!spin;$('spin').setAttribute('aria-pressed',String(spin));viewer?.setSpin(spin);});
for(const id of ['front','reset'])$(id).addEventListener('click',()=>{spin=false;$('spin').setAttribute('aria-pressed','false');viewer?.setSpin(false);viewer?.reset(id==='front');});
exportBtn.addEventListener('click',()=>{
  if(!result)return;
  const a=document.createElement('a'),url=URL.createObjectURL(new Blob([result.bytes],{type:'model/gltf-binary'}));
  a.href=url;a.download=result.name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
setControls();
fetch('/api/status').then(r=>r.ok?r.json():config).then(c=>{config=c;setControls();}).catch(()=>{});
useSample();
