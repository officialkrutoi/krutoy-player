// Built-in cover disc. No remote assets, audio, storage, paths or additional subscriptions.
(() => {
  'use strict';
  const canvas = document.querySelector('canvas'), {sin,cos,exp,min,max,PI,hypot}=Math;
  const TAU=2*PI, clamp=(n,lo,hi)=>min(hi,max(lo,Number.isFinite(n)?n:lo));
  const gl=canvas.getContext('webgl2',{alpha:true,antialias:true,depth:true,stencil:false,
    premultipliedAlpha:true,powerPreference:'low-power',preserveDrawingBuffer:false});
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const INITIAL_YAW=-.425, INITIAL_PITCH=-.215, INITIAL_ROLL=-.046;
  let yaw=INITIAL_YAW,pitch=INITIAL_PITCH,roll=INITIAL_ROLL,zoom=1,goalZoom=1,vx=0,vy=0;
  let playing=false,quality=0,light=1,level=0,energy=0,resetSerial=0,scaleAuto=1,capAuto=false;
  let oldTs=0,deadline=0,stepPrev=0,rafPrev=0,avg=16.67,samples=0,pinch=0,frames=0;
  let artRevision=0,artReady=false,artState='empty',pending=null,current=null,renderLost=false;
  const points=new Map();
  function fallbackCanvas(){
    const c=document.createElement('canvas'); c.width=c.height=512;
    const g=c.getContext('2d');
    const paper=g.createLinearGradient(0,0,500,512);paper.addColorStop(0,'#1b2436');paper.addColorStop(.58,'#273043');paper.addColorStop(1,'#141b2a');
    g.fillStyle=paper;g.fillRect(0,0,512,512);
    // A restrained original test-label graphic, never a fake album cover.
    g.save();g.translate(380,310);g.rotate(-.27);
    for(let i=0;i<8;i++){g.beginPath();g.ellipse(0,0,138+i*8,212+i*.4,0,0,TAU);g.strokeStyle=i===4?'#8eaee4':'rgba(148,173,212,.38)';g.lineWidth=i===4?3.2:1.6;g.stroke();}
    g.restore();
    g.fillStyle='#b8c6df';g.fillRect(60,151,35,3);
    g.font='600 11px Segoe UI, sans-serif';g.fillText('AUDIO   /   01',60,181);
    g.fillStyle='#e6eaf2';g.font='600 33px Segoe UI, sans-serif';g.fillText('STEREO',60,219);
    g.strokeStyle='rgba(183,203,235,.35)';g.beginPath();g.moveTo(63,349);g.lineTo(137,349);g.stroke();
    g.fillStyle='#a8b7ce';g.font='500 10px Segoe UI, sans-serif';g.fillText('КРУТОЙ PLAYER',63,369);
    return c;
  }
  const fallback=fallbackCanvas(); let artwork=fallback,upload,draw;
  function setArtwork(value){
    const src=typeof value==='string' && value!==''?value:null;
    if(src===current && pending) return pending;
    if(src===current && (src===null||artReady)) return Promise.resolve(artReady);
    current=src;const rev=++artRevision;artReady=false;artState=src?'loading':'empty';
    artwork=fallback; if(upload) upload(fallback,false);
    if(!src){pending=null;return Promise.resolve(false);}
    if(src.length>2200000 || !/^data:image\/(?:jpeg|png|webp);base64,/i.test(src)){
      artState='invalid';pending=null;return Promise.resolve(false);
    }
    const job=new Promise(resolve=>{
      const im=new Image();
      im.onload=()=>{
        if(rev!==artRevision){resolve(false);return;}
        try{
          const iw=im.naturalWidth,ih=im.naturalHeight,side=min(iw,ih);
          if(side<=0 || iw>8192||ih>8192)throw 0;
          const c=document.createElement('canvas'); c.width=c.height=min(768,side);
          const cx=c.getContext('2d',{alpha:false});
          cx.fillStyle='#20242c';cx.fillRect(0,0,c.width,c.height);
          cx.drawImage(im,(iw-side)/2,(ih-side)/2,side,side,0,0,c.width,c.height);
          artwork=c; if(upload)upload(c,true);artReady=true;artState='ready';resolve(true);
        }catch{artState='invalid';resolve(false);}
      };
      im.onerror=()=>{if(rev===artRevision)artState='invalid'; resolve(false);};im.src=src;
    });pending=job;job.finally(()=>{if(rev===artRevision)pending=null;});return job;
  }
  window.addEventListener('krutoy:artwork',({detail})=>{void setArtwork(detail?.url??detail?.src??null);});
  function resetView(){yaw=INITIAL_YAW;pitch=INITIAL_PITCH;roll=INITIAL_ROLL;goalZoom=1;vx=vy=0;}
  function distance(){const [a,b]=points.values();return a&&b?hypot(a.x-b.x,a.y-b.y):0;}
  canvas.onpointerdown=e=>{
    if(e.button!==0 && e.pointerType==='mouse')return;
    canvas.setPointerCapture(e.pointerId); points.set(e.pointerId,{x:e.clientX,y:e.clientY,t:e.timeStamp});
    vx=vy=0;pinch=distance();
  };
  canvas.onpointermove=e=>{
    const f=points.get(e.pointerId);if(!f)return;
    const dx=e.clientX-f.x,dy=e.clientY-f.y,dt=clamp((e.timeStamp-f.t)/1000,.008,.075);
    Object.assign(f,{x:e.clientX,y:e.clientY,t:e.timeStamp});
    if(points.size>1){const d=distance();if(pinch>1)goalZoom=clamp(goalZoom*d/pinch,.53,1.85);pinch=d;vx=vy=0;}
    else {
      const rate=3.36/max(250,min(innerWidth,innerHeight));
      yaw+=dx*rate;pitch=clamp(pitch-dy*rate,-1.47,1.47);
      vx=.45*vx+.55*clamp(dx*rate/dt,-4,4);vy=.45*vy+.55*clamp(-dy*rate/dt,-4,4);
    }
  };
  canvas.onpointercancel=canvas.onlostpointercapture=canvas.onpointerup=e=>{
    const point=points.get(e.pointerId);points.delete(e.pointerId);
    if(point && e.timeStamp-point.t>75)vx=vy=0;pinch=distance();
  };
  canvas.addEventListener('wheel',e=>{e.preventDefault();goalZoom=clamp(goalZoom*exp(-e.deltaY*(e.deltaMode ? .042 : .0011)),.53,1.85);},{passive:false});
  canvas.ondblclick=resetView;
  window.addEventListener('krutoy:frame',({detail:s})=>{
    if(!s)return;playing=Boolean(s.playing);level=playing?clamp(s.level,0,1):0;quality=clamp(s.quality,0,2);light=clamp(s.light,-24,24);
    if(Number.isFinite(s.reset)&&s.reset!==resetSerial){resetSerial=s.reset;resetView();}
  });
  const scene={
    get frames(){return frames;},get pose(){return [yaw,pitch,zoom,roll,energy];},
    get quality(){return [quality,scaleAuto,capAuto];},get backend(){return gl?'webgl2':'canvas2d';},
    get artRevision(){return artRevision;},get artReady(){return artReady;},get artState(){return artState;},setArtwork
  };
  window.kpDisc=window.disc=scene;
  if(gl){
    const vsrc=`#version 300 es
    layout(location=0) in vec3 point; layout(location=1) in vec3 normal; layout(location=2) in float kind;
    uniform mat3 basis;uniform vec2 fit;uniform float zoom,lift;
    out vec3 wp,n;out vec2 p;flat out int surface;
    void main(){surface=int(kind+.5);p=point.xy;n=basis*normal;
      if(surface==4){wp=vec3(point.x*.89,point.y*.057-1.026,-.30);}
      else{wp=basis*point;wp.y+=lift;}
      float w=4.4-wp.z;
      gl_Position=vec4(wp.xy*fit*3.48*zoom,.97*w-.7,w);
    }`;
    const fsrc=`#version 300 es
    precision highp float; in vec3 wp,n;in vec2 p;flat in int surface;
    uniform sampler2D label;uniform float light,energy;out vec4 outColor;
    const float tau=6.28318530718;
    vec3 palette(float h){return .56+.44*cos(tau*(h+vec3(.01,.34,.69)));}
    void main(){
      if(surface==4){float d=dot(p,p);float a=.24*exp(-4.3*d)*(1.-smoothstep(.72,1.,d));outColor=vec4(0.,0.,0.,a);return;}
      vec3 normal=normalize(n),eye=normalize(vec3(0.,0.,4.4)-wp),rfl=reflect(-eye,normal);
      vec3 key=normalize(vec3(-1.5+sin(light)*.85,2.1,2.6+cos(light)*.65));
      float nr=max(dot(normal,eye),0.); float nd=clamp(dot(normal,key),-.78,1.);
      float fr=pow(1.-nr,3.);
      float stripe=exp(-19.*abs(dot(rfl,normalize(vec3(.84,.24,.49)))-.43));
      float soft=exp(-5.*abs(dot(rfl,normalize(vec3(-.26,.91,.35)))-.31));
      float rad=length(p);vec2 axis=p/max(.003,rad);
      // Hide sub-pixel grooves before the Nyquist boundary, rather than producing moire during rotation.
      float clean=1.-smoothstep(.20,.49,fwidth(rad)*128.);
      float track=(.5+.5*cos(rad*tau*128.))*clean;
      float arc=dot(axis,normalize(vec2(cos(light*.68+.41),sin(light*.68+.41))));
      float phase=arc*.43+.34*rad+rfl.x*.21-rfl.y*.18;
      float spectrum=pow(clamp(1.-abs(arc-.15)*1.13,0.,1.),2.);
      vec3 foil=vec3(.27,.30,.34)+vec3(.32,.33,.34)*(.54+.3*nd+.66*stripe+.51*soft);
      foil+=spectrum*palette(phase)*(.31+.16*soft)+.035*track+.17*fr;
      vec3 edge=mix(vec3(.075,.09,.115),vec3(.72,.79,.86),clamp(.19+.5*nd+.4*stripe+.24*soft,0.,1.));
      vec3 col;
      if(surface==2 || surface==3){col=edge+(surface==2 ? .025 : 0.);}
      else if(surface==0){
        vec3 tex=texture(label,.5+.5*p/.973).rgb;
        float lam=clamp(.955+.086*nd+.018*energy,.86,1.08);
        float windowLight=pow(max(0.,dot(rfl,normalize(vec3(-.69,.13,.71)))),7.);
        vec3 print=tex*(lam-.028+.032*windowLight)+vec3(.025*stripe+.018*soft+.032*windowLight+.012*fr);
        float aa=fwidth(rad)*1.1;
        float ink=smoothstep(.225-aa,.225+aa,rad)*(1.-smoothstep(.963-aa,.963+aa,rad));
        col=mix(foil,print,ink);
        float ring=1.-smoothstep(.002+aa,.006+aa,abs(rad-.21));col=mix(col,edge,.57*ring);
      }else{
        col=foil;
        float lead=(1.-smoothstep(.0,.004+fwidth(rad),abs(rad-.29)))+(.7-.7*smoothstep(.0,.005+fwidth(rad),abs(rad-.927)));
        col*=1.-.22*lead;
      }
      if(rad<.188 && surface!=2){
        float rr=1.-smoothstep(.001,.006+fwidth(rad),abs(rad-.155));
        col=mix(vec3(.26,.29,.34)+.20*soft+.13*stripe,edge,.38*rr);
        // Slight translucency in moulded centre; the spindle hole itself has no geometry.
        float a=.69+.13*rr+.14*fr;outColor=vec4(clamp(col,0.,1.)*a,a);return;
      }
      outColor=vec4(clamp(col,0.,1.),1.);
    }`;
    const program=gl.createProgram();
    function attach(type,src){const s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s);
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));
      gl.attachShader(program,s);gl.deleteShader(s);}
    attach(gl.VERTEX_SHADER,vsrc);attach(gl.FRAGMENT_SHADER,fsrc);gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    const u=Object.fromEntries(['basis','fit','zoom','lift','light','energy','label'].map(k=>[k,gl.getUniformLocation(program,k)]));
    const N=152,verts=[],inds=[];
    function vertex(x,y,z,nx,ny,nz,k){verts.push(x,y,z,nx,ny,nz,k);return verts.length/7-1;}
    // Under-disc shadow. Only six lightweight vertices; the backdrop belongs to the host.
    for(const [x,y] of [[-1,-1],[1,-1],[1,1],[-1,1]])vertex(x,y,0,0,0,1,4);
    inds.push(0,1,2,0,2,3);
    function band(ra,za,na,nza,rb,zb,nb,nzb,k){
      const offset=verts.length/7;
      for(let i=0;i<=N;i++){const a=i*TAU/N,c=cos(a),s=sin(a);
        vertex(c*ra,s*ra,za,c*na,s*na,nza,k);vertex(c*rb,s*rb,zb,c*nb,s*nb,nzb,k);}
      for(let i=0;i<N;i++){const j=offset+2*i;inds.push(j,j+1,j+2,j+2,j+1,j+3);}
    }
    const h=.0125;
    band(.134,h,0,1,.993,h,0,1,0); // printed annulus
    band(.993,h,0,1,1,h-.005,1,.18,2); // rounded silver lip
    band(1,h-.005,1,0,1,-h+.005,1,0,2);
    band(1,-h+.005,1,-.18,.993,-h,0,-1,2);
    band(.993,-h,0,-1,.134,-h,0,-1,1);
    band(.134,-h,0,-1,.127,-h+.005,-1,-.18,3);
    band(.127,-h+.005,-1,0,.127,h-.005,-1,0,3);
    band(.127,h-.005,-1,.18,.134,h,0,1,3);
    const a=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,a);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(verts),gl.STATIC_DRAW);
    const ib=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ib);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(inds),gl.STATIC_DRAW);
    for(const [i,num,offset] of [[0,3,0],[1,3,12],[2,1,24]]){gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,num,gl.FLOAT,false,28,offset);}
    const textures=[gl.createTexture(),gl.createTexture()];let which=0;
    function put(image,kind){gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,textures[kind]);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);gl.generateMipmap(gl.TEXTURE_2D);}
    put(fallback,0);gl.uniform1i(u.label,0);upload=(img,actual)=>{which=actual?1:0;if(actual&&!renderLost)put(img,1);};
    gl.clearColor(0,0,0,0);
    // Premultiplied shader outputs. Replace (not blend) disc pixels including clear centre.
    gl.disable(gl.BLEND);gl.disable(gl.CULL_FACE);gl.enable(gl.DEPTH_TEST);
    const basis=new Float32Array(9);
    draw=(w,h)=>{
      if(renderLost)return;const cy=cos(yaw),sy=sin(yaw),cp=cos(pitch),sp=sin(pitch),cr=cos(roll),sr=sin(roll);
      basis.set([cy*cr+sy*sp*sr,cp*sr,-sy*cr+cy*sp*sr,-cy*sr+sy*sp*cr,cp*cr,sy*sr+cy*sp*cr,sy*cp,-sp,cy*cp]);
      gl.viewport(0,0,w,h);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix3fv(u.basis,false,basis);gl.uniform2f(u.fit,min(1,h/w),min(1,w/h));gl.uniform1f(u.zoom,zoom);gl.uniform1f(u.lift,energy*.008);
      gl.uniform1f(u.energy,energy);gl.uniform1f(u.light,light);gl.bindTexture(gl.TEXTURE_2D,textures[which]);
      gl.depthMask(false);gl.drawElements(gl.TRIANGLES,6,gl.UNSIGNED_SHORT,0);
      gl.depthMask(true);gl.drawElements(gl.TRIANGLES,inds.length-6,gl.UNSIGNED_SHORT,12);
    };
    canvas.addEventListener('webglcontextlost',()=>{renderLost=true;});
  }else{
    // Local fallback for machines without WebGL2; no download or WebGL retry loop.
    const ctx=canvas.getContext('2d');
    if(!ctx)throw Error('Disc renderer unavailable');
    draw=(w,h)=>{
      ctx.clearRect(0,0,w,h);const r=min(w,h)*.395*zoom;
      ctx.save();ctx.translate(w*.5,h*.5);const cy=cos(yaw),cp=cos(pitch);
      ctx.scale(max(.025,Math.abs(cy)),max(.08,Math.abs(cp)));ctx.rotate(-roll);
      ctx.beginPath();ctx.arc(0,0,r,0,TAU);ctx.arc(0,0,r*.128,0,TAU,true);ctx.clip('evenodd');
      const silver=ctx.createLinearGradient(-r,-r,r,r);silver.addColorStop(0,'#76818e');silver.addColorStop(.34,'#c7dce4');silver.addColorStop(.64,'#a4a4b8');silver.addColorStop(1,'#637784');
      ctx.fillStyle=silver;ctx.fillRect(-r,-r,r*2,r*2);
      if(cy*cp>0){ctx.beginPath();ctx.arc(0,0,r*.963,0,TAU);ctx.arc(0,0,r*.225,0,TAU,true);ctx.clip('evenodd');ctx.drawImage(artwork,-r*.973,-r*.973,r*1.946,r*1.946);}
      ctx.restore();
    };
  }
  function paint(fixedW,fixedH){
    const budget=quality===1?555000:quality===2?2180000:1340000*scaleAuto;
    const ratio=min(window.devicePixelRatio||1,Math.sqrt(budget/max(1,innerWidth*innerHeight)));
    const w=clamp(Math.round(fixedW||innerWidth*ratio),1,4096),h=clamp(Math.round(fixedH||innerHeight*ratio),1,4096);
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
    draw(w,h);frames++;
  }
  scene.renderAt=(time,w,h)=>{
    const prev=[yaw,pitch,roll,zoom,energy,light];yaw=INITIAL_YAW;pitch=INITIAL_PITCH;roll=INITIAL_ROLL-(Number(time)||0)*.10;zoom=1;energy=.2;light=1;
    paint(w,h);[yaw,pitch,roll,zoom,energy,light]=prev;
  };
  function loop(ms){
    requestAnimationFrame(loop);if(renderLost||document.hidden){rafPrev=0;deadline=0;return;}
    const hoverless=!points.size&&Math.abs(vx)+Math.abs(vy)+Math.abs(zoom-goalZoom)+energy<.015;
    const idle=!playing&&hoverless,rd=ms-rafPrev;rafPrev=ms;
    if(!idle&&!quality&&rd>0&&rd<120){avg=.93*avg+.07*rd;if(++samples===60){samples=0;
      if(avg>22){if(scaleAuto>.46)scaleAuto=max(.45,scaleAuto*.78);else capAuto=true;}
      else if(avg<18){if(capAuto)capAuto=false;else scaleAuto=min(1,scaleAuto+.09);}}}
    const step=1000/(idle?8:quality===1||(!quality&&capAuto)?30:60);
    if(step!==stepPrev||ms-deadline>step)deadline=ms;stepPrev=step;if(ms+1.25<deadline)return;deadline+=step;
    const dt=oldTs?min(.065,(ms-oldTs)/1000):1/60;oldTs=ms;
    if(!points.size){yaw+=vx*dt;pitch=clamp(pitch+vy*dt,-1.47,1.47);vx*=exp(-dt*5.2);vy*=exp(-dt*5.2);}
    if(playing&&!points.size&&!reduced)roll=(roll-dt*.108)%TAU;
    zoom+=(goalZoom-zoom)*(1-exp(-dt*13));energy+=(level-energy)*(1-exp(-dt*9));paint();
  }
  requestAnimationFrame(loop);
})();
// Backdrop stays inside this opaque native viewport; only validated local raster data arrives.
(() => {
  const backdrop=document.getElementById('cover-backdrop');
  window.addEventListener('krutoy:artwork',({detail})=>{
    const url=detail?.url;
    backdrop.style.backgroundImage=typeof url==='string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(url) ? `url("${url}")` : 'none';
  });
  window.addEventListener('krutoy:frame',({detail})=>document.body.classList.toggle('art-blur',Boolean(detail?.blur)));
})();
