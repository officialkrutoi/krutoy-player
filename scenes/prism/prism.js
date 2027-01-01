// Standalone WebGL2 scene. The player supplies an optional, read-only transport signal.
(() => {
  'use strict';
  const canvas = document.querySelector('canvas');
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: true, depth: true, powerPreference: 'low-power' });
  if (!gl) throw Error('WebGL 2 unavailable');
  const vs = `#version 300 es
    layout(location=0) in vec3 vertex;
    layout(location=1) in vec3 normal;
    layout(location=2) in vec2 st;
    uniform mat3 basis;
    uniform vec3 center;
    uniform float scale, zoom, aspect;
    out vec3 world, N, localPos;
    out vec2 uv;
    void main() {
      localPos = vertex;
      world = basis * vertex * scale + center;
      N = basis * normal;
      uv = st;
      float w = 6.0 - world.z;
      vec2 fit = vec2(min(1.,1./aspect), min(1.,aspect));
      gl_Position = vec4(world.xy * fit * zoom * 3.18, 1.02*w - .8, w);
    }`;
  const fs = `#version 300 es
    precision highp float;
    in vec3 world, N, localPos;
    in vec2 uv;
    uniform float t, level, light;
    uniform int surface;
    uniform sampler2D grain;
    out vec4 color;
    float spec(vec3 dir, vec3 norm, vec3 view, float gloss) {
      return pow(max(0.,dot(norm,normalize(dir+view))),gloss);
    }
    void main() {
      vec3 n=normalize(N), eye=normalize(vec3(0.,0.,6.)-world);
      vec3 lamp=normalize(vec3(3.*cos(light), 2.6, 3.*sin(light)+1.4) - world);
      vec3 fill=normalize(vec3(-2.,.4,-1.8));
      float diffuse=max(0.,dot(n,lamp)), reflected=max(0.,dot(n,fill));
      float rim=pow(1.-max(0.,dot(n,eye)),3.);
      vec3 r=reflect(-eye,n);
      vec3 p=localPos;
      float fleck=texture(grain,uv*vec2(2.,4.)).r;
      float vein=sin(14.*p.y+4.*sin(4.*p.x+p.z+t*.31)+2.*cos(5.*p.z+t*.24)+t*.65);
      vec3 c;
      if(surface==0) {
        // Deep translucent-looking cut glass with moving caustic veins.
        float edge=min(min(uv.x,uv.y),1.-uv.x-uv.y);
        float bevel=1.-smoothstep(.0,.012+fwidth(edge),edge);
        float wave=pow(.5+.5*vein,9.) * (.35+.65*fleck);
        vec3 base=mix(vec3(.016,.047,.22),vec3(.035,.68,.67),
                      smoothstep(-1.,1.,.53*p.y+.45*r.x+.32*vein));
        c=base*(.29+diffuse*.92+reflected*.72+fleck*.12);
        c+=vec3(.09,.84,.93)*(wave*(.2+.65*level)+rim*.47+bevel*.38);
        c+=vec3(.61,.91,1.)*spec(lamp,n,eye,45.)*1.6;
        c+=vec3(.56,.34,1.)*pow(max(0.,r.y),5.)*.74;
        c+=vec3(.06,.19,.3)*level*(1.-abs(n.y));
        c=c/(1.+.39*c);
      } else if(surface==1) {
        // Brushed copper, with two broad studio strip reflections.
        float strip=smoothstep(.79,.96,abs(sin(r.x*4.+r.z*1.7)));
        c=vec3(.93,.43,.145)*(.15+.45*diffuse+.42*reflected+.12*fleck+.54*strip);
        c+=vec3(1.,.83,.56)*(spec(lamp,n,eye,72.)*1.85+rim*.36);
      } else {
        // Matte porcelain.
        c=vec3(.68,.76,.89)*(.16+.71*diffuse+.26*reflected);
        c+=vec3(.11,.22,.28)*(rim+level*.24)+.15*spec(lamp,n,eye,8.);
      }
      color=vec4(pow(max(vec3(0.),c),vec3(.5)),1.);
    }`;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER,vs], [gl.FRAGMENT_SHADER,fs]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const names = ['t','level','light','zoom','aspect','basis','center','scale','surface'];
  const u = Object.fromEntries(names.map(k => [k, gl.getUniformLocation(program,k)]));
  const noise = new Uint8Array(128*128);
  let seed = 1729;
  for (let i=0; i<noise.length; i++) {
    seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
    noise[i] = seed >>> 24;
  }
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,128,128,0,gl.RED,gl.UNSIGNED_BYTE,noise);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
  const {sin,cos,PI} = Math;
  const vertices = [];
  function face(a,b,c) {
    const [x,y,z] = b.map((v,i)=>v-a[i]), [X,Y,Z]=c.map((v,i)=>v-a[i]);
    let n=[y*Z-z*Y,z*X-x*Z,x*Y-y*X];
    if (n.reduce((sum,v,i)=>sum+v*a[i],0)<0) { n=n.map(v=>-v); [b,c]=[c,b]; }
    vertices.push(...a,...n,0,0,...b,...n,1,0,...c,...n,0,1);
  }
  function gem(sides, rings) {
    const start=vertices.length/8;
    const ring=(j,i)=>{
      const [y,r,turn]=rings[j], a=(i+turn)*2*PI/sides;
      return [cos(a)*r,y,sin(a)*r];
    };
    for(let i=0;i<sides;i++) for(let j=1;j<rings.length;j++){
      const a=ring(j-1,i),b=ring(j-1,i+1),c=ring(j,i),d=ring(j,i+1);
      if(rings[j-1][1])face(a,b,c);
      if(rings[j][1])face(b,c,d);
    }
    return [start,vertices.length/8-start];
  }
  const crystal=gem(7,[[1.24,0,0],[.59,.77,.15],[.19,.86,.54],[-.44,.76,.2],[-1.28,0,0]]);
  const metal=gem(4,[[.72,0,0],[.72,.87,0],[.6,1,0],[-.6,1,0],[-.72,.87,0],[-.72,0,0]]);
  const stone=gem(5,[[1,0,0],[.44,.89,0],[-.44,.89,.5],[-1,0,0]]);
  const buffer=gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(vertices),gl.STATIC_DRAW);
  for(let i=0;i<3;i++){
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i,i===2?2:3,gl.FLOAT,false,32,i*12);
  }
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);
  function draw(mesh,material,x,y,z,size,yaw,pitch) {
    const a=cos(yaw), b=sin(yaw), c=cos(pitch), d=sin(pitch);
    gl.uniformMatrix3fv(u.basis,false,[a,0,-b,b*d,c,a*d,b*c,-d,a*c]);
    gl.uniform3f(u.center,x,y,z);
    gl.uniform1f(u.scale,size);
    gl.uniform1i(u.surface,material);
    gl.drawArrays(gl.TRIANGLES,mesh[0],mesh[1]);
  }
  let target=1, zoom=1, yaw=.52, pitch=.2, spin=0, tilt=0;
  let clock=0, energy=0, input=0, light=1, quality=0, reset=0;
  let adaptive=1, last=0, due=0, previousStep=0, avg=16.7, count=0, pinch=0, animate=true;
  let previousCallback=0, limitAuto=false;
  const fingers=new Map();
  const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
  function resetView(){ target=1; yaw=.52; pitch=.2; spin=tilt=0; }
  function distance(){
    const [a,b]=fingers.values();
    return b ? Math.hypot(a.x-b.x,a.y-b.y) : 0;
  }
  canvas.onpointerdown=e=>{
    canvas.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    spin=tilt=0; pinch=distance();
  };
  canvas.onpointermove=e=>{
    const f=fingers.get(e.pointerId);
    if(!f)return;
    const dx=e.clientX-f.x, dy=e.clientY-f.y;
    f.x=e.clientX; f.y=e.clientY;
    if(fingers.size>1){
      const size=distance();
      if(pinch)target=clamp(target*size/pinch,.55,2.4);
      pinch=size;
    } else {
      yaw+=dx*.009; pitch=clamp(pitch+dy*.009,-1.45,1.45);
      spin=clamp(dx*.45,-3,3); tilt=clamp(dy*.45,-3,3);
    }
  };
  canvas.onlostpointercapture=canvas.onpointerup=canvas.onpointercancel=e=>fingers.delete(e.pointerId);
  canvas.addEventListener('wheel',e=>{
    e.preventDefault(); target=clamp(target*Math.exp(-e.deltaY*(e.deltaMode ? .04 : .001)),.55,2.4);
  },{passive:false});
  canvas.ondblclick=resetView;
  window.addEventListener('krutoy:frame',({detail:s})=>{
    input=s.playing?s.level:0;
    animate=s.playing;
    quality=s.quality; light=s.light;
    if(reset!==s.reset){reset=s.reset;resetView();}
  });
  const scene={get pose(){return [yaw,pitch,zoom,clock,energy];},get quality(){return [quality,adaptive,limitAuto];}, frames:0};
  window.prism=scene;
  function paint(fixedWidth, fixedHeight){
    const maxPixels=quality===1?550000:quality===2?2250000:1250000*adaptive;
    const ratio=Math.min(devicePixelRatio,Math.sqrt(maxPixels/Math.max(1,innerWidth*innerHeight)));
    const width=fixedWidth||Math.max(1,Math.round(innerWidth*ratio)),height=fixedHeight||Math.max(1,Math.round(innerHeight*ratio));
    if(canvas.width!==width||canvas.height!==height){
      canvas.width=width; canvas.height=height;
      gl.viewport(0,0,width,height);
    }
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    gl.uniform1f(u.aspect,width/height);
    gl.uniform1f(u.zoom,zoom);
    gl.uniform1f(u.t,clock);
    gl.uniform1f(u.level,energy);
    gl.uniform1f(u.light,light);
    draw(crystal,0,0,.045*sin(clock*.9),0,1+energy*.068,yaw,pitch);
    for(let i=0;i<9;i++){
      const angle=i*2.39996+clock*.12+yaw*.36;
      const radius=1.48+.18*sin(i*8.);
      const z=sin(angle*2+i)*.76;
      draw(i%3?metal:stone,i%3?1:2,cos(angle)*radius,
        sin(angle)*(1.23+.14*cos(i))+.06*sin(clock+i),z,
        (.079+.086*(1+sin(i*4.85))*.5)*(1+.17*energy),clock*.27+i+yaw,pitch+i*.85);
    }
    scene.frames++;
  }
  // A fixed camera and time for material regression tests from either entry point.
  scene.renderAt=(time,width,height)=>{
    const saved=[clock,yaw,pitch,zoom,energy,light];
    clock=time; yaw=.52; pitch=.2; zoom=1; energy=.32; light=1;
    paint(width,height);
    [clock,yaw,pitch,zoom,energy,light]=saved;
  };
  function frame(ms) {
    requestAnimationFrame(frame);
    const elapsed=ms-last;
    const resting=!animate&&!fingers.size&&Math.abs(spin)+Math.abs(tilt)+Math.abs(zoom-target)+energy<.015;
    if(document.hidden){previousCallback=due=0;return;}
    // Track rAF cadence independently of the presentation cap. Reduce pixels first.
    const delta=ms-previousCallback;
    previousCallback=ms;
    if(!resting && !quality && delta>0 && delta<120) {
      avg=.92*avg+.08*delta;
      if(++count>=60) {
        count=0;
        if(avg>22) {
          if(adaptive>.45) adaptive=Math.max(.44,adaptive*.76);
          else limitAuto=true;
        } else if(avg<18) {
          if(limitAuto) limitAuto=false;
          else adaptive=Math.min(1,adaptive+.08);
        }
      }
    }
    const step=1000/(resting?10:(quality===1||(!quality&&limitAuto))?30:60);
    if(step!==previousStep||ms-due>step)due=ms;
    previousStep=step;
    if(ms+1.25<due)return;
    due+=step;
    const dt=Math.min(.07,elapsed/1000); last=ms;
    energy+=(input-energy)*(1-Math.exp(-dt*9));
    if(!fingers.size){
      yaw+=dt*(spin+(animate ? .185 : .035));
      pitch=clamp(pitch+tilt*dt,-1.45,1.45);
      spin*=Math.exp(-dt*3.35); tilt*=Math.exp(-dt*3.35);
    }
    zoom+=(target-zoom)*(1-Math.exp(-dt*13));
    clock+=dt*(animate?1:.18);
    paint();
  }
  requestAnimationFrame(frame);
})();