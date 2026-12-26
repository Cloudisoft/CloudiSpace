import { useEffect, useRef } from 'react';
import clsx from 'clsx';

const VERTEX = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
/** Sunrise over the edge of a planet, seen from orbit. x runs from 0 to the
 * aspect ratio and y from 0 to 1. */
const FRAGMENT = `
precision highp float;
uniform vec2 size; uniform float time, sun, sunX, horizon, radius;
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
/* Soft dots, at most one in each square of the grid. */
float dots(vec2 p,float share){vec2 i=floor(p);if(hash(i+7.)>share)return 0.;
  vec2 o=.25+.5*vec2(hash(i+13.),hash(i+29.));float b=hash(i+51.);
  return exp(-dot(p-i-o,p-i-o)*260.)*(.25+b*b*1.2)*(.7+.3*sin(time*(.6+b)+b*80.));}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<6;i++){v+=a*noise(p);p=mat2(1.6,1.2,-1.2,1.6)*p;a*=.5;}return v;}
void main(){
  vec2 uv=gl_FragCoord.xy/size.y; float aspect=size.x/size.y;
  vec2 center=vec2(aspect*.5,horizon-radius);
  float a0=asin(clamp((sunX-.5)*aspect/radius,-1.,1.));
  vec2 dir=vec2(sin(a0),cos(a0));
  vec2 star=center+dir*(radius+sun);
  vec2 q=uv-center; float r=length(q), d=r-radius;
  float along=distance(q/r*radius,dir*radius);
  float day=smoothstep(-.12,.1,sun);

  vec3 night=vec3(.020,.012,.055), purple=vec3(.27,.12,.62), ember=vec3(1.,.34,.09), gold=vec3(1.,.70,.28), white=vec3(1.,.95,.86);
  float near=exp(-along*1.9), close=exp(-along*5.5);
  vec3 col;
  if(d>0.){
    col=mix(night,vec3(.060,.035,.150),exp(-d*2.2));
    col+=vec3(.86,.86,1.)*(dots(uv*30.,.22)+dots(uv*70.+3.,.14)*.6)*smoothstep(.03,.4,d)*(1.-near*.8*day);
    col+=purple*exp(-d*8.)*(.3+.7*near)*(1.-close*.75*day)*(.35+.65*day);
    col+=ember*exp(-d*11.)*near*day*1.05;
    col+=gold*exp(-d*34.)*(1.3*close+.35*near)*day;
  } else {
    float z=sqrt(max(radius*radius-r*r,0.));
    vec2 ground=vec2(q.x*2.6+time*.006,z*3.4);
    float warp=fbm(ground*1.3+4.), cloud=smoothstep(.42,.86,fbm(ground*vec2(1.5,2.4)+warp*1.4));
    float depth=-d, graze=exp(-depth*7.);
    float relief=clamp((cloud-smoothstep(.42,.86,fbm(ground*vec2(1.5,2.4)+warp*1.4+dir*.05-vec2(0,.06))))*2.4+.55,0.,1.4);
    col=vec3(.018,.012,.048)+vec3(.10,.055,.24)*cloud*(.35+graze);
    col+=mix(purple,ember,near*graze)*cloud*relief*graze*(.35+1.9*near)*day;
    col+=gold*cloud*relief*exp(-depth*20.)*close*1.7*day;
    float town=smoothstep(.55,.85,fbm(ground*2.1+9.))*(dots(uv*60.,.8)+dots(uv*95.+5.,.7)*.7)*2.2;
    col+=vec3(1.,.66,.3)*town*(1.-cloud)*smoothstep(.05,.3,depth)*.55*(1.-close*day);
  }
  float rim=exp(-abs(d)*(d>0.?150.:330.));
  col+=mix(purple*1.3,mix(gold,white,close),near)*rim*(.22+1.5*near*day);
  float away=distance(uv,star), seen=smoothstep(-.02,.012,d+.006);
  col+=white*smoothstep(.030,.012,away)*seen*3.*day;
  col+=(white*exp(-away*30.)*1.5+gold*exp(-away*11.)*1.1+ember*exp(-away*4.2)*.42)*day;
  /* The glare that a lens stretches along the horizon. */
  col+=gold*exp(-abs(uv.y-star.y)*120.)*exp(-abs(uv.x-star.x)*2.6)*.5*day;
  col=1.-exp(-col*1.35);
  col+=(hash(gl_FragCoord.xy+time)-.5)/200.;
  gl_FragColor=vec4(col,1.);
}`;

function compile(gl: WebGLRenderingContext): WebGLProgram | null {
  const program = gl.createProgram();
  if (!program) return null;
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null;
}

interface DawnProps {
  /** How far the sun is up, from 0 (just below the horizon) to 1. */
  sun: number;
  sunX?: number;
  /** Height of the horizon, as a part of the picture. */
  horizon?: number;
  /** Size of the planet, in picture heights. */
  radius?: number;
  /** Keep the clouds drifting after the sun has risen. */
  drift?: boolean;
  className?: string;
}

/** Decoration only, so it is hidden from screen readers. Without WebGL the
 * gradient behind it stays, and with reduced motion it is a still picture. */
export function Dawn({ sun, sunX = 0.5, horizon = 0.4, radius = 2.4, drift = false, className }: DawnProps): JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null);
  const height = useRef(-0.13);

  useEffect(() => {
    const element = canvas.current!;
    const gl = element.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power' });
    const program = gl && compile(gl);
    if (!gl || !program) {
      element.style.display = 'none';
      return;
    }
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'p');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    const at = (name: string) => gl.getUniformLocation(program, name);
    const uniforms = { size: at('size'), time: at('time'), sun: at('sun'), sunX: at('sunX'), horizon: at('horizon'), radius: at('radius') };

    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const target = -0.012 + Math.min(Math.max(sun, 0), 1) * 0.26;
    const from = height.current;
    let visible = true;
    let frame = 0;
    let last = 0;
    let elapsed = still ? 1e6 : 0;

    const draw = () => {
      // Capped: the picture is soft, and the full resolution of a large
      // screen would keep a laptop's graphics chip busy for nothing.
      const scale = Math.min(window.devicePixelRatio || 1, 1600 / Math.max(element.clientWidth, 1), 1.5);
      const width = Math.max(1, Math.round(element.clientWidth * scale));
      const high = Math.max(1, Math.round(element.clientHeight * scale));
      if (element.width !== width || element.height !== high) {
        element.width = width;
        element.height = high;
      }
      const t = Math.min(elapsed / 2600, 1);
      height.current = from + (target - from) * (1 - (1 - t) ** 3);
      gl.viewport(0, 0, width, high);
      gl.uniform2f(uniforms.size, width, high);
      gl.uniform1f(uniforms.time, still ? 40 : 40 + elapsed / 1000);
      gl.uniform1f(uniforms.sun, height.current);
      gl.uniform1f(uniforms.sunX, sunX);
      gl.uniform1f(uniforms.horizon, horizon);
      gl.uniform1f(uniforms.radius, radius);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const tick = (now: number) => {
      frame = 0;
      if (!visible || document.hidden) return;
      if (now - last >= 32) {
        elapsed += Math.min(now - (last || now), 64);
        last = now;
        draw();
      }
      if (drift || elapsed < 2600) frame = requestAnimationFrame(tick);
    };
    const start = () => {
      if (still) return draw();
      last = 0;
      if (!frame) frame = requestAnimationFrame(tick);
    };
    const resize = new ResizeObserver(() => draw());
    const seen = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      if (visible) start();
    });
    resize.observe(element);
    seen.observe(element);
    document.addEventListener('visibilitychange', start);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      seen.disconnect();
      document.removeEventListener('visibilitychange', start);
    };
  }, [sun, sunX, horizon, radius, drift]);

  return (
    <div aria-hidden="true" className={clsx('dawn-still absolute inset-0 overflow-hidden', className)}>
      <canvas ref={canvas} className="block h-full w-full" />
    </div>
  );
}
