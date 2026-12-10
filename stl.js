"use strict";
const STLTool = (() => {
  const maxTriangles = 200000;
  const maxBytes = 32 * 1024 * 1024;
  const axisNames = ["X", "Y", "Z"];
  const sampleName = "教材_段付き貫通孔.stl";

  function sampleMesh() {
    const coords = [];
    const sides = 48;
    const ring = (z, radius) => Array.from({ length: sides }, (_, i) => {
      const a = 2 * Math.PI * i / sides;
      const c = Math.cos(a), s = Math.sin(a);
      const k = radius || 1 / Math.max(Math.abs(c) / 6, Math.abs(s) / 6);
      return [k * c, k * s, z];
    });
    const quad = (a,b,c,d) => coords.push(...a,...b,...c,...a,...c,...d);
    const bands = [ring(0,0),ring(6,0),ring(6,3.3),ring(3,3.3),ring(3,2.0),ring(0,2.0)];
    for (let k = 0; k < bands.length; k++) {
      const a = bands[k], b = bands[(k+1) % bands.length];
      for (let i = 0; i < sides; i++) {
        const j = (i+1) % sides;
        quad(a[i],a[j],b[j],b[i]);
      }
    }
    return new Float64Array(coords);
  }

  function parseSTL(buffer) {
    if (!buffer.byteLength || buffer.byteLength > maxBytes) throw Error("ファイルサイズは1バイト以上32 MiB以下にしてください。");
    const view = new DataView(buffer);
    const bytes = new Uint8Array(buffer);
    if (buffer.byteLength >= 84) {
      const n = view.getUint32(80,true), length = 84 + 50*n;
      const isBinary = length === buffer.byteLength || (length < buffer.byteLength && bytes.subarray(0,84).includes(0));
      if (isBinary) {
        if (!n || n>maxTriangles) throw Error("STLの面数は1から20万までです。");
        const coords = new Float64Array(n*9);
        for (let i=0; i<n; i++) for (let j=0; j<9; j++) coords[i*9+j]=view.getFloat32(96+50*i+4*j,true);
        return coords;
      }
    }
    if (bytes.subarray(0,200).includes(0)) throw Error("バイナリSTLの面数とファイル長が一致しません。");
    const content = new TextDecoder().decode(bytes).trim();
    if (!/^solid(?:\s|$)/i.test(content)) throw Error("STLのヘッダーを読み取れません。ASCIIまたはバイナリSTLを選んでください。");
    const number = "[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?";
    const vertex = "\\s+vertex\\s+("+number+")\\s+("+number+")\\s+("+number+")";
    const facet = new RegExp("facet\\s+normal\\s+"+number+"\\s+"+number+"\\s+"+number+"\\s+outer\\s+loop"+vertex+vertex+vertex+"\\s+endloop\\s+endfacet","iy");
    const structure = /(?:end)?solid(?:[ \t][^\r\n]*)?(?:\r?\n|\r|$)/iy;
    const coords = [];
    let at = 0;
    while (at < content.length) {
      if (/\s/.test(content[at])) { at++; continue; }
      facet.lastIndex=at; const face=facet.exec(content);
      if (face) {
        if (coords.length>=maxTriangles*9) throw Error("20万三角形を超えています。");
        for (let k=1;k<=9;k++) coords.push(Number(face[k]));
        at=facet.lastIndex;
      } else {
        structure.lastIndex=at;
        if (!structure.exec(content)) throw Error("ASCII STLの面の記述が不完全です。各面の3頂点を確認してください。");
        at=structure.lastIndex;
      }
    }
    if (!coords.length) throw Error("三角形が見つかりません。");
    return new Float64Array(coords);
  }

  function measure(v) {
    const lo=[Infinity,Infinity,Infinity], hi=[-Infinity,-Infinity,-Infinity];
    let area=0, zero=0;
    for (let i=0;i<v.length;i+=9) {
      for (let k=0;k<9;k++) {
        const a=k%3, value=v[i+k]; if (!Number.isFinite(value)) throw Error("頂点に数値として読めない座標があります。");
        lo[a]=Math.min(lo[a],value);hi[a]=Math.max(hi[a],value);
      }
      const x=v[i+3]-v[i],y=v[i+4]-v[i+1],z=v[i+5]-v[i+2],u=v[i+6]-v[i],p=v[i+7]-v[i+1],q=v[i+8]-v[i+2];
      const local=Math.hypot(y*q-z*p,z*u-x*q,x*p-y*u)/2;
      area+=local; if(local===0) zero++;
    }
    const size=hi.map((h,a)=>h-lo[a]);const span=Math.max(...size);
    if (!Number.isFinite(area) || !Number.isFinite(span) || !span || area===0) throw Error("面積のある形状を読み取れません。座標の桁と縮退面を確認してください。");
    return {lo,hi,size,span,area,zero,count:v.length/9,center:lo.map((l,i)=>l+size[i]/2)};
  }

  function intersect(v,axis,h,span) {
    const result=[], eps=span*1e-11;
    const add=(x,y,z,points)=>{
      if(!points.some(p=>Math.max(Math.abs(x-p[0]),Math.abs(y-p[1]),Math.abs(z-p[2]))<=eps)) points.push([x,y,z]);
    };
    for(let i=0;i<v.length;i+=9){
      const d0=v[i+axis]-h,d1=v[i+3+axis]-h,d2=v[i+6+axis]-h;
      if((d0>eps && d1>eps && d2>eps)||(d0< -eps && d1< -eps && d2< -eps))continue;
      if(Math.abs(d0)<=eps && Math.abs(d1)<=eps && Math.abs(d2)<=eps)continue;
      const dp=[d0,d1,d2],points=[];
      for(let a=0;a<3;a++){
        const b=(a+1)%3,ia=i+a*3,ib=i+b*3,da=dp[a],db=dp[b];
        if(Math.abs(da)<=eps)add(v[ia],v[ia+1],v[ia+2],points);
        if((da < -eps && db>eps)||(da>eps && db < -eps)){
          const w=da/(da-db);add(v[ia]+w*(v[ib]-v[ia]),v[ia+1]+w*(v[ib+1]-v[ia+1]),v[ia+2]+w*(v[ib+2]-v[ia+2]),points);
        }
      }
      if(points.length===2) result.push(...points[0],...points[1]);
    }
    return result;
  }
  // In the bundled Z = 4.5 mm fixture, intersect the drawn contour with Y = 0.
  // The outer walls and the two pore walls give four distinct X coordinates.
  function sampleCrossings(segments, tolerance) {
    const values = [];
    for (let i = 0; i < segments.length; i += 6) {
      const [x0, y0, , x1, y1] = segments.slice(i, i + 6);
      if (Math.abs(y0) <= tolerance) values.push(x0);
      if (Math.abs(y1) <= tolerance) values.push(x1);
      if ((y0 < -tolerance && y1 > tolerance) || (y0 > tolerance && y1 < -tolerance)) {
        values.push(x0 + (x1 - x0) * (-y0 / (y1 - y0)));
      }
    }
    values.sort((a, b) => a - b);
    return values.filter((value, i) => i === 0 || value - values[i - 1] > tolerance);
  }
  function binary(v) {
    const b=new ArrayBuffer(84+50*v.length/9),dv=new DataView(b);
    dv.setUint32(80,v.length/9,true);
    for(let k=0;k<v.length/9;k++)for(let j=0;j<9;j++)dv.setFloat32(96+50*k+j*4,v[k*9+j],true);
    return b;
  }
  return {sampleMesh,parseSTL,measure,intersect,sampleCrossings,binary,sampleName,axisNames,maxBytes};
})();
if(typeof module!=="undefined" && module.exports) module.exports=STLTool;
if(typeof document!=="undefined" && document.getElementById("modelView")) startViewer();

function startViewer() {
  const el=id=>document.getElementById(id);
  const canvas=el("modelView"), section=el("sectionView"), sctx=section.getContext("2d");
  const surface=document.createElement("div");surface.style.cssText="position:relative";
  canvas.before(surface);surface.append(canvas);
  const overlay=document.createElement("canvas");overlay.setAttribute("aria-hidden","true");overlay.style.cssText="position:absolute;inset:0;pointer-events:none;width:100%;height:100%";surface.append(overlay);
  const axes=STLTool.axisNames;
  const gl=canvas.getContext("webgl",{alpha:false,antialias:true});
  let graphics=null,fallback=null;
  if(gl) graphics=setupGL(gl); else fallback=canvas.getContext("2d");
  let vertex,stats,fileName,lines,position,plane=2,yaw=.70,pitch=.63,zoom=1,pending=0,readToken=0,source="教材サンプル";
  let normals=[], picked=[], drawingMap=null, inputDigest=null, inputBytes=null;
  let pointMethod=null, rejected=null;
  const english=()=>el("operation-record").lang==="en";
  const tr=(ja,en)=>english()?en:ja;
  const fmt=n=>n===0?"0":(Math.abs(n)<.001 || Math.abs(n)>=1e7 ? n.toExponential(3):Number(n.toPrecision(5)).toLocaleString("ja-JP",{maximumFractionDigits:7}));
  const unit=()=>el("lengthUnit").value;
  const status=(s,bad=false)=>{el("status").textContent=s;el("status").classList.toggle("error",bad);};
  function select(v,name,kind,byteLength=null,digest=null) {
    const m=STLTool.measure(v);
    const geometry=new Float32Array(v.length*2), ns=[];
    for(let i=0;i<v.length;i+=9){
      const x=(v[i+3]-v[i])/m.span,y=(v[i+4]-v[i+1])/m.span,z=(v[i+5]-v[i+2])/m.span;
      const a=(v[i+6]-v[i])/m.span,b=(v[i+7]-v[i+1])/m.span,c=(v[i+8]-v[i+2])/m.span;
      const nx=y*c-z*b,ny=z*a-x*c,nz=x*b-y*a,n=Math.hypot(nx,ny,nz)||1;
      if(!graphics)ns.push([nx/n,ny/n,nz/n]);
      for(let p=0;p<3;p++){
        const start=(i+p*3)*2;
        for(let k=0;k<3;k++)geometry[start+k]=(v[i+p*3+k]-m.center[k])/m.span;
        geometry[start+3]=nx/n;geometry[start+4]=ny/n;geometry[start+5]=nz/n;
      }
    }
    if(graphics){gl.bindBuffer(gl.ARRAY_BUFFER,graphics.buffer);gl.bufferData(gl.ARRAY_BUFFER,geometry,gl.STATIC_DRAW);}
    vertex=v;stats=m;fileName=name;source=kind;normals=ns;el("sectionRange").value=kind==="教材サンプル"?"250":"500";el("sectionAxis").value="Z";
    inputBytes=byteLength; inputDigest=digest; rejected=null;
    el("prediction").value="";el("observation").value="";
    resetView();status(kind+"　"+name+(m.zero?"　面積ゼロの面を含みます。":""));refresh();
    window.MaterialLabSettings?.onDataLoaded(applyLabPreset,"stl");
  }
  function applyLabPreset(config) {
    // The bundled fixture is defined in millimetres. User-selected source units apply to imported coordinates.
    const fixture=source==="教材サンプル";
    el("lengthUnit").value=fixture?"mm":(config?.stl.unit || "mm");
    el("sectionAxis").value=config?.stl.axis || "Z";
    el("sectionRange").value=config?config.stl.percent*10:(fixture?250:500);
    refresh();
    return fixture && config && config.stl.unit!=="mm"?"見本の単位は既知のmmです。指定した単位は持ち込みSTLに適用します。":"";
  }
  function resetView(){yaw=.70;pitch=.63;zoom=1;invalidate();}
  function refresh(keepMeasurement=false){
    plane=axes.indexOf(el("sectionAxis").value);position=stats.lo[plane]+stats.size[plane]*Number(el("sectionRange").value)/1000;
    el("sampleCheckPlane").disabled=source!=="教材サンプル";
    if(!keepMeasurement){picked=[];pointMethod=null;makeFields();drawingMap=null;}
    lines=STLTool.intersect(vertex,plane,position,stats.span);
    describeMeasurement();
    el("planeLabel").textContent=tr(axes[plane]+" 軸に垂直","Normal to "+axes[plane]);
    el("sectionValue").textContent=axes[plane]+" = "+fmt(position)+" "+unit();
    el("spanStat").textContent=stats.size.map(fmt).join(" × ")+" "+unit();el("areaStat").textContent=fmt(stats.area)+" "+unit()+"²";
    el("triStat").textContent=stats.count.toLocaleString("ja-JP");el("badStat").textContent=String(stats.zero);
    invalidate();
  }
  function size(c){
    const w=Math.max(1,c.clientWidth),h=Math.max(1,c.clientHeight),dpi=Math.min(2,devicePixelRatio||1);
    const width=Math.round(w*dpi),height=Math.round(h*dpi);
    if(c.width!==width || c.height!==height){c.width=width;c.height=height;}
    return {w,h,dpi};
  }
  function invalidate(){if(!pending)pending=requestAnimationFrame(()=>{pending=0;if(vertex)draw();});}
  function draw(){
    const {w,h,dpi}=size(canvas),o=size(overlay), cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
    const scale=Math.min(w,h)*.72*zoom,rx=[cy,-sy,0],ry=[-sp*sy,-sp*cy,cp],rz=[cp*sy,cp*cy,sp];
    const proj=(x,y,z)=>[w/2+scale*(rx[0]*x+rx[1]*y),h/2-scale*(ry[0]*x+ry[1]*y+ry[2]*z),rz[0]*x+rz[1]*y+rz[2]*z];
    if(graphics){
      gl.viewport(0,0,canvas.width,canvas.height);gl.clearColor(.926,.949,.932,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      gl.useProgram(graphics.program);gl.uniform3fv(graphics.rx,rx);gl.uniform3fv(graphics.ry,ry);gl.uniform3fv(graphics.rz,rz);gl.uniform2f(graphics.s,2*scale/w,2*scale/h);
      gl.drawArrays(gl.TRIANGLES,0,vertex.length/3);
    }else if(fallback){
      const c=fallback;c.setTransform(dpi,0,0,dpi,0,0);c.fillStyle="#eaf1eb";c.fillRect(0,0,w,h);
      const faces=[];
      for(let i=0;i<vertex.length;i+=9){
        const pp=[]; for(let j=0;j<9;j+=3) pp.push(proj((vertex[i+j]-stats.center[0])/stats.span,(vertex[i+j+1]-stats.center[1])/stats.span,(vertex[i+j+2]-stats.center[2])/stats.span));
        const n=normals[i/9]; faces.push([pp[0][2]+pp[1][2]+pp[2][2],pp,.30+.70*Math.abs(n[0]*.31+n[1]*.43+n[2]*.848)]);
      }
      faces.sort((a,b)=>a[0]-b[0]);
      for(const [,p,t] of faces){
        c.fillStyle="rgb("+[48+52*t,98+68*t,83+64*t].map(Math.round).join(",")+")";
        c.beginPath();c.moveTo(p[0][0],p[0][1]);c.lineTo(p[1][0],p[1][1]);c.lineTo(p[2][0],p[2][1]);c.closePath();c.fill();c.strokeStyle=c.fillStyle;c.lineWidth=.5;c.stroke();
      }
    }
    const c=overlay.getContext("2d");c.setTransform(o.dpi,0,0,o.dpi,0,0);c.clearRect(0,0,w,h);
    const projected=i=>proj((lines[i]-stats.center[0])/stats.span,(lines[i+1]-stats.center[1])/stats.span,(lines[i+2]-stats.center[2])/stats.span);
    c.strokeStyle="#ad4b21";c.lineWidth=1.6;c.beginPath();
    for(let i=0;i<lines.length;i+=6){const a=projected(i),b=projected(i+3);c.moveTo(a[0],a[1]);c.lineTo(b[0],b[1]);} c.stroke();
    c.font="600 12px sans-serif";c.fillStyle="#25493c";c.textBaseline="middle";
    for(let i=0;i<3;i++){const x=42+25*rx[i],y=h-37-25*ry[i];c.strokeStyle=["#98452b","#146e56","#385f8a"][i];c.beginPath();c.moveTo(42,h-37);c.lineTo(x,y);c.stroke();c.fillText(axes[i],x+2,y-3);}
    drawSection();
  }
  function drawSection(){
    const {w,h,dpi}=size(section),c=sctx;c.setTransform(dpi,0,0,dpi,0,0);c.fillStyle="#f8f7f1";c.fillRect(0,0,w,h);
    const dims=[[1,2],[0,2],[0,1]][plane],x=dims[0],y=dims[1],scale=Math.min((w-88)/(stats.size[x]||stats.span*.02),(h-88)/(stats.size[y]||stats.span*.02));
    const X=a=>w/2+13+(a-stats.center[x])*scale, Y=b=>h/2-4-(b-stats.center[y])*scale;
    drawingMap={x,y,from:(u,v)=>[stats.center[x]+(u-w/2-13)/scale, stats.center[y]-(v-h/2+4)/scale]};
    const target=Math.max(stats.size[x],stats.size[y],stats.span*.02)/4,mag=10**Math.floor(Math.log10(target)),d=target/mag;
    const step=(d<1.5?1:d<3?2:d<7?5:10)*mag;
    c.font="11px sans-serif";c.fillStyle="#556657";c.lineWidth=1;
    function grid(axis,vmin,vmax,drawLine){
      const first=Math.ceil((vmin-stats.center[axis])/step)*step;
      for(let i=0;i<65;i++){const v=stats.center[axis]+first+i*step;if(v>vmax+step*1e-8)break;drawLine(v);}
    }
    const xmin=stats.center[x]-(w/2-43)/scale,xmax=stats.center[x]+(w/2-43)/scale;
    const ymin=stats.center[y]-(h/2-32)/scale,ymax=stats.center[y]+(h/2-32)/scale;
    grid(x,xmin,xmax,v=>{const u=X(v);c.strokeStyle="#d6dfd5";c.beginPath();c.moveTo(u,23);c.lineTo(u,h-33);c.stroke();c.textAlign="center";c.fillText(fmt(v),u,h-18);});
    grid(y,ymin,ymax,v=>{const u=Y(v);c.strokeStyle="#d6dfd5";c.beginPath();c.moveTo(37,u);c.lineTo(w-14,u);c.stroke();c.textAlign="right";c.fillText(fmt(v),34,u+4);});
    c.lineWidth=2;c.strokeStyle="#9c4827";c.beginPath();for(let i=0;i<lines.length;i+=6){c.moveTo(X(lines[i+x]),Y(lines[i+y]));c.lineTo(X(lines[i+3+x]),Y(lines[i+3+y]));}c.stroke();
    c.font="600 12px sans-serif";c.fillStyle="#415846";c.textAlign="left";c.fillText(axes[y]+" ("+unit()+")",8,16);c.textAlign="right";c.fillText(axes[x]+" ("+unit()+")",w-10,h-3);
    if(!lines.length){c.textAlign="center";c.fillText(tr("この位置に交線はありません","No intersections on this plane"),w/2,h/2);}
    if(picked.length){
      c.strokeStyle="#005b79";c.fillStyle="#005b79";c.lineWidth=2;
      if(picked.length===2){c.beginPath();c.setLineDash([5,3]);c.moveTo(X(picked[0][0]),Y(picked[0][1]));c.lineTo(X(picked[1][0]),Y(picked[1][1]));c.stroke();c.setLineDash([]);}
      for(const [i,p] of picked.entries()){
        const u=X(p[0]),v=Y(p[1]);c.beginPath();c.arc(u,v,4,0,2*Math.PI);c.fill();
        c.textAlign="left";c.fillText(i?"B":"A",u+7,v-7);
      }
    }
  }
  function setupGL(g){
    const vs="attribute vec3 pos; attribute vec3 normal; uniform vec3 rx,ry,rz; uniform vec2 scale; varying float shade; void main(){gl_Position=vec4(dot(pos,rx)*scale.x,dot(pos,ry)*scale.y,-dot(pos,rz)*0.8,1.0); shade=0.30+0.70*abs(dot(normal,vec3(.310,.430,.848)));}";
    const fs="precision mediump float; varying float shade; void main(){gl_FragColor=vec4(vec3(.18,.37,.31)+shade*vec3(.24,.32,.31),1.0);}";
    const program=g.createProgram();
    for(const [type,src] of [[g.VERTEX_SHADER,vs],[g.FRAGMENT_SHADER,fs]]){
      const sh=g.createShader(type);g.shaderSource(sh,src);g.compileShader(sh);if(!g.getShaderParameter(sh,g.COMPILE_STATUS))return null;g.attachShader(program,sh);
    }
    g.linkProgram(program);if(!g.getProgramParameter(program,g.LINK_STATUS))return null;
    g.useProgram(program);const buffer=g.createBuffer();g.bindBuffer(g.ARRAY_BUFFER,buffer);
    for(const [name,offset] of [["pos",0],["normal",12]]){const x=g.getAttribLocation(program,name);g.enableVertexAttribArray(x);g.vertexAttribPointer(x,3,g.FLOAT,false,24,offset);}
    g.enable(g.DEPTH_TEST);return {program,buffer,rx:g.getUniformLocation(program,"rx"),ry:g.getUniformLocation(program,"ry"),rz:g.getUniformLocation(program,"rz"),s:g.getUniformLocation(program,"scale")};
  }
  function adjust(x){zoom=Math.max(.15,Math.min(6,zoom*x));invalidate();}
  function rotate(dx,dy){yaw+=dx;pitch=Math.max(-1.52,Math.min(1.52,pitch+dy));invalidate();}
  const pointers=new Map(); let previousGap=0;
  canvas.addEventListener("pointerdown",e=>{canvas.setPointerCapture(e.pointerId);pointers.set(e.pointerId,[e.clientX,e.clientY]);previousGap=0;});
  canvas.addEventListener("pointermove",e=>{
    if(!pointers.has(e.pointerId))return;
    const p=pointers.get(e.pointerId);pointers.set(e.pointerId,[e.clientX,e.clientY]);
    if(pointers.size===1)rotate((e.clientX-p[0])*.01,(e.clientY-p[1])*.01);
    if(pointers.size===2){const [a,b]=pointers.values(),g=Math.hypot(a[0]-b[0],a[1]-b[1]);if(previousGap && g)adjust(g/previousGap);previousGap=g;}
  });
  for(const evt of ["pointerup","pointercancel","lostpointercapture"])canvas.addEventListener(evt,e=>{pointers.delete(e.pointerId);previousGap=0;});
  canvas.addEventListener("wheel",e=>{e.preventDefault();adjust(Math.exp(-.0015*e.deltaY));},{passive:false});
  canvas.addEventListener("keydown",e=>{const keys={ArrowLeft:()=>rotate(-.12,0),ArrowRight:()=>rotate(.12,0),ArrowUp:()=>rotate(0,.12),ArrowDown:()=>rotate(0,-.12),Home:resetView,"+":()=>adjust(1.2),"=":()=>adjust(1.2),"-":()=>adjust(1/1.2)};if(keys[e.key]){e.preventDefault();keys[e.key]();}});
  el("homeView").onclick=resetView;el("zoomIn").onclick=()=>adjust(1.25);el("zoomOut").onclick=()=>adjust(.8);
  const planeDims=()=>[[1,2],[0,2],[0,1]][plane];
  function pointDistance(a,b) {
    return Math.hypot(b[0]-a[0], b[1]-a[1]);
  }
  function describeMeasurement(){
    const inPlane = planeDims().map(a=>axes[a]);
    const unitLabel = unit();
    const endpoints = picked.map(point => point.slice());
    const distance = picked.length === 2 ? pointDistance(picked[0],picked[1]) : null;
    const delta = distance === null ? null : picked[1].map((b,k)=>b-picked[0][k]);
    el("caliper").textContent=distance!==null?tr("A–B 間の直線距離　","Distance A–B: ")+fmt(distance)+" "+unitLabel
      :picked.length===1?tr("次に点Bを選んでください。","Select point B next.")
      :tr("断面で2点を選ぶと距離を表示します。","Select two points on the section to measure.");
    const fixture=source==="教材サンプル";
    const checkHere=fixture && plane===2 && position===4.5 && unitLabel==="mm";
    const sliceTolerance=stats.span*1e-11;
    const crossings=checkHere?STLTool.sampleCrossings(lines,sliceTolerance):[];
    let check=null;
    if(checkHere){
      const measured=crossings.length===4?crossings[2]-crossings[1]:null;
      check={xAtY0:crossings,expectedWidth:6.6,measuredWidth:measured,unit:"mm",tolerance:1e-8,
        passed:measured!==null && Math.abs(measured-6.6)<=1e-8};
    }
    const fields = [
      ...(rejected ? [["直前の入力エラー","Last rejected input",rejected]] : []),
      ["対象","STL file",fileName],
      ["入力の出所","Input origin",fixture?["教材内蔵の設計形状","Built-in teaching geometry"]:["読み込んだファイル","Imported file"]],
      ...(!fixture?[["ファイル識別子（SHA-256）","File SHA-256",inputDigest||["この環境では取得不可","Unavailable in this environment"]]]:[]),
      ["座標単位（換算なし）","Assigned coordinate unit (no conversion)",unitLabel],
      ["断面の軸と位置","Slice axis and position",axes[plane]+" = "+fmt(position)+" "+unitLabel],
      ["面内の軸","In-plane axes",inPlane.join(", ")],
      ["断面の線分数","Triangle–plane segments",lines.length/6],
      ["手動の端点","Selected points",endpoints.length ? endpoints.map((p,i)=>(i?"B":"A")+" ("+p.map(fmt).join(", ")+")").join(" / ") : ["未選択","None"]],
      ...(delta?[["差を式に代入","Distance calculation","√(("+fmt(delta[0])+")² + ("+fmt(delta[1])+")²)"]]:[]),
      ["2点間距離","Distance",distance === null ? ["2点を選択してください","Choose two points"] : fmt(distance)+" "+unitLabel]
    ];
    if(check)fields.push(["見本の断面から検算（Y=0）","Fixture check from contour at Y=0",
      ["交点 X = "+crossings.map(fmt).join(", ")+" mm。設計幅 6.6 mm ／ "+(check.passed?"一致":"要確認")+"（許容差 10⁻⁸ mm）",
       "Intersections X = "+crossings.map(fmt).join(", ")+" mm. Design width 6.6 mm / "+(check.passed?"pass":"review")+" (tolerance 10⁻⁸ mm)"]]);
    window.OperationRecord.set(fields,{tool:"STL", input:fileName, inputKind:fixture?"bundled-fixture":"imported-file",
      inputBytes,inputSHA256:inputDigest, coordinateUnit:unitLabel,
      sliceAxis:axes[plane],slicePosition:position,inPlaneAxes:inPlane,selectedPoints:endpoints,distance,
      axisBounds:[stats.lo[plane],stats.hi[plane]],slicePercent:Number(el("sectionRange").value)/10,
      triangleCount:stats.count,zeroAreaTriangleCount:stats.zero,intersectionSegmentCount:lines.length/6,
      triangleSurfaceAreaSum:stats.area,boundingBox:{min:stats.lo,max:stats.hi},intersectionTolerance:sliceTolerance,
      delta,selectionMethod:pointMethod,fixtureCheck:check,
      lastRejectedAttempt:rejected?rejected[1]:null});
  }
  function makeFields(){
    const group=el("caliperFields");group.replaceChildren();
    for(const point of ["A","B"])for(const [k,a] of planeDims().entries()){
      const label=document.createElement("label"), input=document.createElement("input");
      label.textContent=point+" · "+axes[a]+" ("+unit()+") ";input.type="number";input.step="any";input.id="coord"+point+k;
      input.style.cssText="width:100%;font:inherit;padding:4px";label.append(input);group.append(label);
    }
  }
  function syncMeasurement(){
    for(const [i,p] of picked.entries())for(let k=0;k<2;k++)el("coord"+(i?"B":"A")+k).value=String(p[k]);
    describeMeasurement();invalidate();
  }
  function reject(ja,en) {
    rejected=[ja,en];describeMeasurement();el("caliper").textContent=tr(ja,en);
  }
  function inBounds(point) {
    return planeDims().every((axis,k)=>point[k]>=stats.lo[axis] && point[k]<=stats.hi[axis]);
  }
  section.addEventListener("click",e=>{
    if(!drawingMap)return;const box=section.getBoundingClientRect();
    if(!lines.length){reject("交線のある位置に断面を移してください。","Move the section to a plane with contour segments.");return;}
    const point=drawingMap.from(e.clientX-box.left,e.clientY-box.top);
    if(!inBounds(point)){reject("外形範囲外です。表示中の点を保持します。","Outside the model bounds; displayed points retained.");return;}
    rejected=null;pointMethod="manual-canvas";
    if(picked.length===2){picked=[];makeFields();}
    picked.push(point);syncMeasurement();
  });
  el("clearCaliper").onclick=()=>{picked=[];pointMethod=null;rejected=null;makeFields();syncMeasurement();};
  el("setCaliper").onclick=()=>{
    const ps=["A","B"].map(a=>[0,1].map(k=>el("coord"+a+k).valueAsNumber));
    if(!lines.length){reject("この位置に交線がありません。測定を保留します。","No contour on this plane; measurement withheld.");return;}
    if(!ps.flat().every(Number.isFinite)){reject("座標が不足。表示中の選択を保持します。","Incomplete coordinates; previous selection retained.");return;}
    if(!ps.every(inBounds)){reject("座標が範囲外。表示中の選択を保持します。","Coordinates out of bounds; previous selection retained.");return;}
    rejected=null;pointMethod="manual-coordinates";picked=ps;syncMeasurement();
  };
  el("sectionAxis").onchange=()=>{rejected=null;refresh();};el("sectionRange").oninput=()=>{rejected=null;refresh();};
  el("lengthUnit").onchange=()=>{rejected=null;makeFields();syncMeasurement();refresh(true);};
  el("sampleCheckPlane").onclick=()=>{
    if(source!=="教材サンプル")return;
    rejected=null;el("lengthUnit").value="mm";el("sectionAxis").value="Z";el("sectionRange").value=750;
    refresh();
  };
  el("operation-record").querySelector("[data-lang]").addEventListener("click",()=>{
    el("planeLabel").textContent=tr(axes[plane]+" 軸に垂直","Normal to "+axes[plane]);
    describeMeasurement();invalidate();
  });
  function download(data,name,type){const url=URL.createObjectURL(new Blob([data],{type})),a=document.createElement("a");a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),3000);}
  el("saveSample").onclick=()=>download(STLTool.binary(STLTool.sampleMesh()),STLTool.sampleName,"application/octet-stream");
  el("saveNote").onclick=()=>{
    const txt=["STL断面ビューアー　観察記録","AI2L Materials Tools v1.2.2",new Date().toISOString(),"対象　"+fileName,"出所　"+source,
      ...(inputDigest?["SHA-256　"+inputDigest]:[]),
      "STLの1座標単位　"+unit(),"外形 X × Y × Z　"+stats.size.map(fmt).join(" × ")+" "+unit(),
      "三角形の面積合計　"+fmt(stats.area)+" "+unit()+"²","三角形数　"+stats.count+"（面積ゼロ "+stats.zero+"）",
      "断面　"+axes[plane]+" = "+fmt(position)+" "+unit()+"（軸全長の"+(Number(el("sectionRange").value)/10)+"%）",
      ...((picked.length===2)?["断面上の手動測距　"+planeDims().map(a=>axes[a]).join(", ")+" 座標 ("+unit()+")",
        "A "+picked[0].map(fmt).join(", ")+" ／ B "+picked[1].map(fmt).join(", "),"直線距離　"+fmt(pointDistance(picked[0],picked[1]))+" "+unit()]:[]),
      "予想　"+el("prediction").value,"観察と次の計測　"+el("observation").value,
      "方法　三角形メッシュの外接範囲と面積合計。選んだ平面と三角形の交線を表示。重複や閉曲面性は検査対象外。",""].join("\r\n");
    download("\uFEFF"+txt,"STL_断面観察記録.txt","text/plain;charset=utf-8");
  };
  function sample(){readToken++;el("meshFile").value="";el("lengthUnit").value="mm";select(STLTool.sampleMesh(),STLTool.sampleName,"教材サンプル");}
  el("loadSample").onclick=sample;
  el("meshFile").onchange=async e=>{
    const file=e.target.files[0];if(!file)return;const token=++readToken;
    status("読込中　"+file.name);
    try{
      if(file.size>STLTool.maxBytes)throw Error("ファイルの上限は32 MiBです。");
      const bytes=await file.arrayBuffer();if(token!==readToken)return;
      const coords=STLTool.parseSTL(bytes);
      let digest=null;
      if(window.crypto?.subtle){
        try{const hash=await window.crypto.subtle.digest("SHA-256",bytes);
          digest=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,"0")).join("");
        }catch{/* Measurement remains available when the browser cannot hash. */}
      }
      if(token!==readToken)return;
      select(coords,file.name,"手元のSTL",file.size,digest);
    }catch(err){if(token===readToken){
      status("読み込めませんでした。"+err.message+" 表示中："+fileName,true);
      rejected=["読込失敗："+file.name+"。表示中は "+fileName+"。","Could not load "+file.name+"; still showing "+fileName+"."];
      describeMeasurement();
    }} 
    finally{if(token===readToken)e.target.value="";}
  };
  if(window.ResizeObserver)new ResizeObserver(invalidate).observe(surface);window.addEventListener("resize",invalidate);
  window.OperationRecord.sources([STLTool.parseSTL,STLTool.measure,STLTool.intersect,STLTool.sampleCrossings,pointDistance]);
  sample();
  window.MaterialLabSettings?.mount("stl",applyLabPreset);
}

