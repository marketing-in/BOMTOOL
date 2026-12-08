"use client";
import React,{Suspense,lazy,useEffect,useMemo,useRef,useState} from 'react';
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {Play,Pause,RotateCcw,ArrowLeft} from 'lucide-react';
import {planProduction,lineStations,boardAt,DEFAULTS} from './factoryLine.js';
import {createKit,stepAt} from './factory/common.js';
import {buildStage} from '@/components/line/line-stage';
import {boardSlab,boardTexture} from './boardLook.js';
import {buildBody} from './partModels.js';
import {partPads} from './blueprint';

// The SMT production line for the studio board: machines on one straight conveyor, boards flowing
// through on the planned schedule, each machine's signal tower showing its state. Clicking a machine
// (or its button below) opens the inner view: that machine's own cycle in 3D plus its process data.
// The machines, conveyors and hall are the stage (src/components/line/line-stage.ts): one of our lines
// is drawn as its real machines, as on the Lines page; circuitflow's own line keeps its generic ones.
const INNER={'./factory/loader.js':()=>import('./factory/loader.js'),'./factory/printer.js':()=>import('./factory/printer.js'),'./factory/spi.js':()=>import('./factory/spi.js'),'./factory/pnp.js':()=>import('./factory/pnp.js'),'./factory/reflow.js':()=>import('./factory/reflow.js'),'./factory/aoi.js':()=>import('./factory/aoi.js')};
const PANELS={loader:lazy(()=>import('./factory/loaderPanel.jsx')),printer:lazy(()=>import('./factory/printerPanel.jsx')),spi:lazy(()=>import('./factory/spiPanel.jsx')),pnp:lazy(()=>import('./factory/pnpPanel.jsx')),reflow:lazy(()=>import('./factory/reflowPanel.jsx')),aoi:lazy(()=>import('./factory/aoiPanel.jsx'))};
const RATES=[[1,'1×'],[10,'10×'],[50,'50×']];
// In a station of several machines (two placers) a board stands in each for this part of its share, then rides on to the next.
const STAND=.85;
const secs=s=>s<60?s.toFixed(1)+' s':s<3600?Math.floor(s/60)+' min '+String(Math.round(s%60)).padStart(2,'0')+' s':(s/3600).toFixed(1)+' h';

// `line`: one of our lines (src/lib/ops/sim-stations.ts) — its stations, machines and sheet rates; without it, circuitflow's own line.
export default function FactoryLine({board,parts,line}){
 const [cfg,setCfg]=useState(DEFAULTS);
 const plan=useMemo(()=>planProduction(board,parts,{...cfg,line}),[board,parts,cfg,line]);
 const S=plan.stations;
 const total=plan.stats.total;
 const [playing,setPlaying]=useState(false),[rate,setRate]=useState(10),[ui,setUi]=useState({T:0,status:{}}),[focus,setFocus]=useState(null),[inner,setInner]=useState({t:0,step:0,duration:1,steps:[],k:0}),[failed,setFailed]=useState(false);
 // world: the stage and its scene, built once for a line. sim: the run on it — this plan's boards — rebuilt when the plan changes.
 const host=useRef(null),clock=useRef({T:0,seek:0,playing:false,rate:10,innerT:0,innerSeek:null}),api=useRef(null),world=useRef(null),sim=useRef(null);
 clock.current.playing=playing;clock.current.rate=rate;

 // --- the stage: renderer, camera, the hall and the line's machines. Changing the boards or the nozzles leaves it standing.
 useEffect(()=>{
  const el=host.current;if(!el)return;let renderer;
  try{renderer=new THREE.WebGLRenderer({antialias:true,alpha:true})}catch{setFailed(true);return}
  renderer.setPixelRatio(Math.min(2,devicePixelRatio||1));renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;renderer.outputColorSpace=THREE.SRGBColorSpace;el.appendChild(renderer.domElement);
  const camera=new THREE.PerspectiveCamera(34,1,.05,400),controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;controls.maxPolarAngle=Math.PI*.49;controls.minDistance=1;controls.maxDistance=80;
  const owned=[];const keep=x=>{owned.push(x);return x};
  // paint: the light the real machine models are painted for (as on the Lines page: a face towards the operator reads as its own colour), with a soft fill from behind.
  const lights=(sc,withFloor=true,paint=false)=>{sc.add(paint?new THREE.HemisphereLight(0xffffff,0xb5b2aa,2.4):new THREE.HemisphereLight(0xffffff,0x8a8578,1.1));const sun=new THREE.DirectionalLight(0xffffff,paint?1.9:1.5);sun.position.set(6,14,9);sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);Object.assign(sun.shadow.camera,{left:-22,right:22,top:12,bottom:-12,near:1,far:60});sun.shadow.bias=-.0004;sc.add(sun);
   if(paint){const fill=new THREE.DirectionalLight(0xffffff,.5);fill.position.set(-6,5,-8);sc.add(fill)}
   if(!withFloor)return;const floor=new THREE.Mesh(keep(new THREE.PlaneGeometry(400,400)),keep(new THREE.ShadowMaterial({opacity:.1})));floor.rotation.x=-Math.PI/2;floor.receiveShadow=true;sc.add(floor)};
  // --- overview scene: machines, link conveyors, the unloader and the hall; every machine is clickable.
  const stage=buildStage(lineStations(line)),U=stage.units;
  const scene=new THREE.Scene();lights(scene,false,stage.real);scene.background=new THREE.Color(0xd5d6d1);scene.fog=new THREE.Fog(0xd5d6d1,22,48);scene.add(stage.group);
  // --- inner scene (built on focus)
  let innerScene=null,innerObj=null,innerKit=null,saved=null;
  const openInner=async(id,k)=>{const load=INNER['./factory/'+id+'.js'];if(!load)return;const mod=await load(),plan=sim.current?.plan;if(!api.current||!plan)return;closeInner();
   innerKit=createKit(THREE,plan);innerObj=mod.build(innerKit,{THREE,plan,result:plan.results[k],k});innerScene=new THREE.Scene();lights(innerScene);innerScene.background=new THREE.Color(0xcfd0cb);innerScene.add(innerObj.group);
   saved=saved||{pos:camera.position.clone(),target:controls.target.clone()};
   const bb=new THREE.Box3().setFromObject(innerObj.group),c=bb.getCenter(new THREE.Vector3()),r=bb.getBoundingSphere(new THREE.Sphere()).radius;
   if(innerObj.view){camera.position.set(...innerObj.view.position);controls.target.set(...innerObj.view.target)}else{controls.target.copy(c);camera.position.copy(c).addScaledVector(new THREE.Vector3(.25,.7,.8).normalize(),r/Math.sin(camera.fov*Math.PI/360)*.9)}
   clock.current.innerT=0;innerObj.update(0);setInner({t:0,step:0,duration:innerObj.duration,steps:innerObj.steps||[],k,rate:innerObj.rate||1})};
  const closeInner=()=>{if(innerObj){innerScene.remove(innerObj.group);innerObj.group.traverse(o=>{o.geometry?.dispose?.()});innerKit?.dispose();innerObj=null;innerScene=null;innerKit=null}};
  const backToLine=()=>{closeInner();if(saved){camera.position.copy(saved.pos);controls.target.copy(saved.target);saved=null}};
  // --- camera
  // Below the high-bay lamps (they hang down to y ≈ 6), so their rods never cross the view of the line.
  // circuitflow's own line is looked at as it always was. Ours is shorter and its boards life size: the camera stands
  // where the whole line with its unloader just fits the panel (as far as the hall allows), a little to the left of its middle.
  // (12.3: how far the machines' fronts are from the camera at k = 1; 1.2: room for the first name tag and what the perspective takes.)
  if(stage.ours){const mid=(stage.x0+stage.unload.x+.55)/2,half=mid-stage.x0+1.2,k=Math.min(1.45,Math.max(.7,half/(12.3*Math.tan(camera.fov*Math.PI/360)*((el.clientWidth||800)/(el.clientHeight||460)))));
   camera.position.set(mid-.3*k,Math.min(5.6,.6+4.7*k),12.6*k);controls.target.set(mid,.6,0)}
  else{camera.position.set(stage.x0*.15,5.3,12.6);controls.target.set(0,.6,0)}
  const ray=new THREE.Raycaster(),ptr=new THREE.Vector2();let down=null;
  const pick=e=>{const r=renderer.domElement.getBoundingClientRect();ptr.set((e.clientX-r.left)/r.width*2-1,-((e.clientY-r.top)/r.height)*2+1);ray.setFromCamera(ptr,camera);return stage.pick(ray)};
  const onDown=e=>{down=[e.clientX,e.clientY]};
  const onUp=e=>{if(innerObj||!down)return;const moved=Math.hypot(e.clientX-down[0],e.clientY-down[1])>5;down=null;if(moved)return;const id=pick(e);if(id)setFocus(id)};
  const onMove=e=>{if(innerObj)return;renderer.domElement.style.cursor=pick(e)?'pointer':''};
  renderer.domElement.addEventListener('pointerdown',onDown);renderer.domElement.addEventListener('pointerup',onUp);renderer.domElement.addEventListener('pointermove',onMove);
  const size=()=>{const w=el.clientWidth||800,h=el.clientHeight||460;renderer.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix()};size();
  const ro=new ResizeObserver(size);ro.observe(el);let visible=true;const io=new IntersectionObserver(([e])=>{visible=e.isIntersecting});io.observe(el);
  // anim runs while production runs (heads, squeegees); wall always (vapour over a real oven).
  let anim=0,wall=0,raf=0,last=performance.now(),lastUi=0,shownT=-1,shownI=-1;
  const tick=now=>{raf=requestAnimationFrame(tick);const dt=Math.min(.1,(now-last)/1000);last=now;wall+=dt;const c=clock.current,r=sim.current;
   if(r){if(c.seek!=null){c.T=c.seek;c.seek=null;r.applyLine(c.T)}
    if(c.playing){c.T=Math.min(r.total,c.T+dt*c.rate);r.applyLine(c.T);anim+=dt;if(c.T>=r.total){c.playing=false;setPlaying(false)}}}
   if(!innerObj)for(let i=0;i<U.length;i++)U[i].run(anim,U[i].inside,stage.ours?wall:anim);
   if(innerObj){const d=innerObj.duration;if(c.innerSeek!=null){c.innerT=c.innerSeek;c.innerSeek=null}else c.innerT+=dt*(innerObj.rate||1)*(c.innerRate||1);if(c.innerT>d+1.2)c.innerT=0;const at=innerObj.update(Math.min(d,c.innerT));
    // A station can ask the camera to follow something (the board through the oven): keep the offset, move the target.
    if(at?.target){const want=new THREE.Vector3(...at.target),off=camera.position.clone().sub(controls.target),next=controls.target.clone().lerp(want,.2);controls.target.copy(next);camera.position.copy(next).add(off)}}
   if(now-lastUi>90){lastUi=now;if(r&&c.T!==shownT){shownT=c.T;setUi({T:c.T,status:r.status()})}if(innerObj&&c.innerT!==shownI){shownI=c.innerT;const t=Math.min(innerObj.duration,c.innerT);setInner(s=>({...s,t,step:stepAt(innerObj.steps||[],t)}))}}
   if(visible){controls.update();renderer.render(innerScene||scene,camera)}};
  raf=requestAnimationFrame(tick);
  api.current={openInner,backToLine};world.current={scene,stage};
  return()=>{cancelAnimationFrame(raf);ro.disconnect();io.disconnect();closeInner();controls.dispose();renderer.domElement.removeEventListener('pointerdown',onDown);renderer.domElement.removeEventListener('pointerup',onUp);renderer.domElement.removeEventListener('pointermove',onMove);
   stage.dispose();scene.traverse(o=>{o.geometry?.dispose?.()});owned.forEach(x=>x.dispose?.());renderer.dispose();renderer.domElement.remove();api.current=null;world.current=null};
 },[line]);

 // --- the run: this plan's boards on the stage, moved to where the schedule has them, and what every machine shows.
 useEffect(()=>{
  const w=world.current;if(!w)return;const {scene,stage}=w,X=stage.stations,U=stage.units,CY=stage.cy,TH=stage.board.t,out=stage.unload;
  const owned=[];const keep=x=>{owned.push(x);return x};
  const mat=(color,metalness=.15,roughness=.6,extra={})=>keep(new THREE.MeshStandardMaterial({color,metalness,roughness,...extra}));
  // --- boards: the studio board itself — its outline and artwork per stage, and its real part models
  // (built at studio scale and shrunk, so small parts keep their true size; boxes on very large runs).
  // As large as the stage's conveyors take: near life size between a real machine's rails, larger on the generic belts.
  const f=Math.min(stage.board.l/board.width,stage.board.d/board.height),REF=10/Math.max(board.width,board.height);
  const topMats=['bare','paste','soldered'].map(st=>{const t=boardTexture(THREE,plan.board,plan.pads,st,f);if(t)keep(t);return t?mat(0xffffff,.1,.55,{map:t}):mat(0x1f6b45,.1,.55)}),edge=mat(0x1f6b45,.1,.6),slabGeo=keep(boardSlab(THREE,plan.board,f,TH));
  const proto=new THREE.Group();
  if(plan.machine.length*plan.schedule.length<=2500)for(const p of plan.machine){const body=buildBody(THREE,p,REF,{mat:(c,me,ro)=>mat(c,me,ro),partPads});const k=f/REF;body.mesh.scale.setScalar(k);body.mesh.position.set(p.x*f,.0006+body.h*k/2,p.y*f);body.mesh.rotation.y=(p.rot||0)*Math.PI/180;body.mesh.traverse(o=>{o.castShadow=true});proto.add(body.mesh)}
  else{const gs=plan.machine.map(p=>{const g=new THREE.BoxGeometry(Math.max(.004,p.w*f),Math.max(.004,(p.h||1)*f),Math.max(.004,p.d*f));g.rotateY((p.rot||0)*Math.PI/180);g.translate(p.x*f,(p.h||1)*f/2,p.y*f);return g});const m=gs.length?mergeGeometries(gs,false):null;gs.forEach(g=>g.dispose());if(m)proto.add(new THREE.Mesh(keep(m),mat(0x24282b,.2,.5)))}
  const boards=plan.schedule.map((row,i)=>{const g=new THREE.Group();const plate=new THREE.Mesh(slabGeo,[topMats[0],edge]);plate.castShadow=true;plate.position.y=TH;g.add(plate);
   const pm=proto.children.length?proto.clone():null;if(pm){pm.position.y=TH;g.add(pm)}g.visible=false;scene.add(g);return {g,plate,pm,i}});
  // A board stands in the middle of a machine; through the oven it rides from one end to the other.
  const S=plan.stations,first=S[0].id,N=plan.schedule.length,busy={},failed={};
  const entry=id=>id==='reflow'?X.reflow.left+.35:X[id].units[0].x,exit=id=>id==='reflow'?X.reflow.right-.35:X[id].units[X[id].units.length-1].x;
  for(const u of U)u.shown=-1;
  const applyLine=T=>{let good=0,bad=0,queued=0;
   for(let i=0;i<U.length;i++)U[i].inside=false;for(const st of S)busy[st.id]=false;
   for(const b of boards){const s=boardAt(plan,b.i,T),row=plan.schedule[b.i];let look=0;
    if(row.printer&&T>=row.printer.out)look=1;if(row.reflow&&T>=row.reflow.out)look=2;b.plate.material[0]=topMats[look];if(b.pm)b.pm.visible=!!row.pnp&&T>=row.pnp.out;
    if(T<row[first].out)queued++;
    if(s.state==='queued'){b.g.visible=false;continue}b.g.visible=true;
    if(s.state==='in'){const id=s.station,u=X[id].units,n=u.length;busy[id]=true;
     if(id==='reflow'||n<2){u[0].inside=true;b.g.position.set(id==='reflow'?entry(id)+(exit(id)-entry(id))*s.progress:u[0].x,CY,0)}
     else{const q=Math.min(n-1e-6,s.progress*n),k=Math.floor(q),fr=q-k,ride=k<n-1&&fr>STAND?(fr-STAND)/(1-STAND):0;u[k].inside=true;b.g.position.set(u[k].x+(u[Math.min(n-1,k+1)].x-u[k].x)*ride,CY,0)}}
    else if(s.state==='moving'){const a=S[s.from].id,c=S[s.to].id;b.g.position.set(exit(a)+(entry(c)-exit(a))*s.progress,CY,0)}
    else{const ok=plan.results[b.i].pass,n=ok?good++:bad++;b.g.position.set(out.x,CY+.03+n*.04,ok?out.ok:out.ng)}}
   X.loader?.setRemaining(queued);
   for(const st of S){const id=st.id,u=X[id].units;let done=0,inside=-1;for(let i=0;i<N;i++){const r=plan.schedule[i][id];if(T>=r.out)done++;else if(inside<0&&T>=r.in)inside=i}
    const last=done?plan.results[done-1]:null,fl=failed[id]=!!last&&((id==='spi'&&last.counts.spiFail>0)||(id==='aoi'&&last.counts.aoiFail>0)||(id==='xray'&&last.counts.xrayFail>0));
    for(let j=0;j<u.length;j++){const m=u[j],on=m.inside,L=m.lamps;L[0].material.emissiveIntensity=on?1.4:0;L[1].material.emissiveIntensity=!on&&!fl?1.1:0;L[2].material.emissiveIntensity=fl?1.4:0;
     // Operator screen: redrawn only when what it shows changes.
     const key=(fl?2:on?1:0)+4*(on?inside+1:0)+256*done;
     if(m.shown!==key){m.shown=key;m.screen.draw({name:st.short,state:fl?'Check failed':on?'Running':'Waiting',board:on&&inside>=0?`${inside+1}/${N}`:'—',cycle:secs(plan.times[id]),done:`${done}/${N}`})}}}};
  applyLine(0);
  sim.current={plan,total:plan.stats.total,applyLine,status:()=>({busy:{...busy},failed:{...failed}})};
  return()=>{sim.current=null;for(const b of boards)scene.remove(b.g);proto.traverse(o=>{o.geometry?.dispose?.()});owned.forEach(x=>x.dispose?.())};
 },[plan,board,line]);

 useEffect(()=>{clock.current.T=0;clock.current.seek=0;setUi({T:0,status:{}});setPlaying(false);setFocus(null)},[plan]);
 // Opening a machine shows the board inside it now, else the last board it finished (else board 1).
 const boardFor=id=>{const T=clock.current.T;let k=0;plan.schedule.forEach((r,i)=>{if(T>=r[id].in)k=i});return k};
 useEffect(()=>{if(focus)api.current?.openInner(focus,boardFor(focus));else api.current?.backToLine()},[focus]);// eslint-disable-line react-hooks/exhaustive-deps
 const seek=T=>{const v=Math.max(0,Math.min(total,T));clock.current.seek=v;setUi(u=>({...u,T:v}))};
 const set=(k,v)=>setCfg(c=>({...c,[k]:v}));
 const st=plan.stats,now=ui.T,station=S.find(s=>s.id===focus),Panel=focus?PANELS[focus]:null;
 const stateOf=id=>ui.status?.failed?.[id]?'fail':ui.status?.busy?.[id]?'run':'idle';

 return <section className="factory" aria-label="Production line">
  <div className="factory-bar">
   {focus?<><button type="button" className="button small" onClick={()=>setFocus(null)}><ArrowLeft size={14}/>Line</button><h3>{station.name}{station.machine?<small className="muted"> · {station.machine}</small>:null}</h3><span className="subtle-tag">Simulated</span>
    <label className="factory-field">Board<select aria-label="Board shown" value={inner.k} onChange={e=>api.current?.openInner(focus,+e.target.value)}>{plan.schedule.map((_,i)=><option key={i} value={i}>{i+1}</option>)}</select></label></>
   :<><button type="button" className="icon-button" aria-label={playing?'Pause production':'Run production'} onClick={()=>{if(clock.current.T>=total)seek(0);setPlaying(p=>!p)}}>{playing?<Pause size={17}/>:<Play size={17}/>}</button>
    <button type="button" className="icon-button" aria-label="Restart production" onClick={()=>{setPlaying(false);seek(0)}}><RotateCcw size={16}/></button>
    <input type="range" className="factory-scrub" min="0" max={total} step="0.1" value={Math.min(now,total)} aria-label="Production time" onChange={e=>{const v=+e.target.value;setPlaying(false);seek(v>=total-.15?total:v)}}/>
    <span className="factory-time">{secs(now)} / {secs(total)}</span>
    <div className="segmented" role="group" aria-label="Speed">{RATES.map(([v,l])=><button type="button" key={v} aria-pressed={rate===v} className={rate===v?'active':''} onClick={()=>setRate(v)}>{l}</button>)}</div>
    <label className="factory-field">Boards<input type="number" min="1" max="50" value={cfg.boards} aria-label="Boards" onChange={e=>set('boards',Math.max(1,Math.min(50,+e.target.value||1)))}/></label>
    <div className="segmented" role="group" aria-label="Nozzles">{[2,4,8].map(v=><button type="button" key={v} aria-pressed={cfg.nozzles===v} className={cfg.nozzles===v?'active':''} onClick={()=>set('nozzles',v)}>{v}</button>)}</div></>}
  </div>
  <div className="board-view factory-view">{failed?<div className="board-placeholder">3D needs WebGL.</div>:<div ref={host} className="factory-host"/>}
   {focus&&inner.steps.length>0&&<div className="factory-step" aria-live="polite"><b>{inner.step+1}/{inner.steps.length}</b> {inner.steps[inner.step]?.label}</div>}
   {!focus&&<div className="factory-hint">Click a machine</div>}</div>
  {focus?<div className="factory-detail">
    {station.facts?.length?<dl className="factory-facts">{station.facts.map(f=><div key={f.label}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}</dl>:null}
    <div className="factory-inner-bar"><input type="range" min="0" max={inner.duration} step="0.01" value={inner.t} aria-label="Cycle time" onChange={e=>{clock.current.innerSeek=+e.target.value}}/><span className="factory-time">{secs(inner.t)} / {secs(inner.duration)}</span>
     <div className="segmented" role="group" aria-label="Cycle speed">{[[.5,'½×'],[1,'1×'],[3,'3×']].map(([v,l])=><button type="button" key={v} aria-pressed={(clock.current.innerRate||1)===v} className={(clock.current.innerRate||1)===v?'active':''} onClick={()=>{clock.current.innerRate=v;setInner(s=>({...s}))}}>{l}</button>)}</div></div>
    <div className="factory-columns"><ol className="factory-steps">{inner.steps.map((s,i)=><li key={i} className={i===inner.step?'now':i<inner.step?'done':''}><button type="button" onClick={()=>{clock.current.innerSeek=s.t}}><span className="numeric">{secs(s.t)}</span>{s.label}</button></li>)}</ol>
     <div className="factory-data">{Panel?<Suspense fallback={<p className="muted">Loading…</p>}><Panel plan={plan} result={plan.results[inner.k]} k={inner.k} t={inner.t} duration={inner.duration}/></Suspense>:null}</div></div>
   </div>
  :<><dl className="factory-stats">
    <div><dt>Takt</dt><dd>{secs(st.takt)}<small> {S.find(s=>s.id===st.bottleneck).short}</small></dd></div>
    <div><dt>Per hour</dt><dd>{Math.floor(st.perHour)}<small> boards</small></dd></div>
    <div><dt>First board</dt><dd>{secs(st.first)}</dd></div>
    <div><dt>{cfg.boards} boards</dt><dd>{secs(st.total)}</dd></div>
    <div><dt>First pass</dt><dd>{Math.round(st.fpy)}<small>%</small></dd></div>
   </dl>
   <ol className="factory-stations">{S.map(s=><li key={s.id} className={stateOf(s.id)+(st.bottleneck===s.id?' bottleneck':'')}><button type="button" aria-label={`Open ${s.name}${s.machine?`, ${s.machine}`:''}`} title={s.machine||s.name} onClick={()=>setFocus(s.id)}><i/><strong>{s.short}</strong>{s.label?<small className="factory-model">{s.label}</small>:null}<span className="numeric">{secs(plan.times[s.id])}</span><small>{Math.round(st.utilisation[s.id])}% busy</small></button></li>)}</ol>
   {plan.line&&!S.some(s=>s.id==='aoi')&&<p className="factory-note muted">No AOI on this line: solder and placement defects are not caught inline — first pass here counts only what SPI sees.</p>}
   {(plan.hand.length>0||plan.bottom.length>0)&&<p className="factory-note muted">{plan.hand.length?`${plan.hand.length} through-hole after the line`:''}{plan.hand.length&&plan.bottom.length?' · ':''}{plan.bottom.length?`${plan.bottom.length} bottom-side in a second pass`:''}</p>}</>}
 </section>;
}
