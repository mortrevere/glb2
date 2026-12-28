'use strict';

function gradient(ctx,from,to,stops){
  const g=ctx.createLinearGradient(...from,...to);
  for(const [offset,color] of stops)g.addColorStop(offset,color);
  return g;
}

// Perspective camera above the strip and to the right of its midpoint.
function camera(yaw,tilt,distance){
  const sx=Math.sin(yaw),cx=Math.cos(yaw),sy=Math.sin(tilt),cy=Math.cos(tilt);
  return (x,y,z)=>{
    const depth=x*sx+z*cx;
    const zoom=distance/(distance-depth*cy-y*sy);
    return [(x*cx-z*sx)*zoom,(depth*sy-y*cy)*zoom];
  };
}

function fit(project,bounds,w,h,heightFraction){
  const xs=bounds.map(p=>p[0]),ys=bounds.map(p=>p[1]);
  const left=Math.min(...xs),right=Math.max(...xs),top=Math.min(...ys),bottom=Math.max(...ys);
  const scale=Math.min(w*.90/(right-left),h*heightFraction/(bottom-top));
  const cx=w/2-(left+right)*scale/2,cy=h*.48-(top+bottom)*scale/2;
  function point(...args){
    const [x,y]=project(...args);
    return [cx+scale*x,cy+scale*y];
  }
  return {point,scale,shadowY:cy+bottom*scale,shadowWidth:(right-left)*scale};
}

// Split a recessed LED's contribution between openings when its light
// reaches a crossbar. Distances are fractions of the housing length.
function distributeLight(bays,count,pitch){
  function addSource(bay,index,weight){
    bay.sources.push({index,weight});
    bay.weight+=weight;
  }
  for(let i=0;i<count;i++){
    const position=(i+.5)*bays.length/count;
    const cell=Math.floor(position),offset=position-cell-.5;
    const neighbor=cell+Math.sign(offset);
    const spill=Math.max(0,.5-(.5-Math.abs(offset))*pitch/.035);
    if(spill>0&&bays[neighbor]){
      addSource(bays[neighbor],i,spill);
      addSource(bays[cell],i,1-spill);
    }else addSource(bays[cell],i,1);
  }
}

// Keep the projected hardware between frames. Only the light changes during playback.
class StripPreview3D {
  constructor(glow){
    this.base=document.createElement('canvas');
    this.glow=glow.getContext('2d');
    this.lamps=[];
    this.lens=new Path2D();
    this.lens.arc(0,0,.47,0,2*Math.PI);
    this.core=new Path2D();
    this.core.arc(0,0,.24,0,2*Math.PI);
  }

  draw(ctx,w,h,dpr,pixels,count,model,...settings){
    if(!w||!h)return;
    const key=[w,h,dpr,count,model,...settings].join(',');
    if(this.key!==key){
      this.base.width=Math.round(w*dpr);
      this.base.height=Math.round(h*dpr);
      const base=this.base.getContext('2d');
      base.scale(dpr,dpr);
      this.lamps=[];
      this.bays=[];
      if(model==='fixture')this.buildFixture(base,w,h,count,...settings);
      else this.buildCylinder(base,w,h,count,...settings);
      this.key=key;
    }

    ctx.save();
    ctx.resetTransform();
    ctx.drawImage(this.base,0,0);
    ctx.scale(dpr,dpr);
    if(model==='fixture')this.lightFixture(ctx,pixels);
    ctx.globalCompositeOperation='lighter';
    const light=this.light;
    light.fill(0);
    for(const lamp of this.lamps){
      const color=pixels[lamp.index];
      if(!color||color==='#000000')continue;
      const rgb=parseInt(color.slice(1),16);
      const red=rgb>>16,green=(rgb>>8)&255,blue=rgb&255;

      // Add only the glow samples covered by this lamp, including its reflection.
      const {offsets,weights}=lamp;
      for(let j=0;j<offsets.length;j++){
        const i=offsets[j],a=weights[j];
        light[i]+=a*red;
        light[i+1]+=a*green;
        light[i+2]+=a*blue;
        light[i+3]+=a;
      }

      if(!lamp.lens)continue;
      // Keep the lens and its white center at the full display resolution.
      ctx.globalAlpha=1;
      ctx.fillStyle=color;
      ctx.fill(lamp.lens);
      ctx.globalAlpha=Math.max(red,green,blue)/255;
      ctx.fillStyle='#fffcf4';
      ctx.fill(lamp.core);
    }
    ctx.restore();

    // The sums above are premultiplied. ImageData expects straight RGBA.
    const data=this.image.data;
    for(let i=0;i<data.length;i+=4){
      const alpha=Math.min(1,light[i+3]);
      data[i+3]=alpha*255;
      if(!alpha)continue;
      data[i]=light[i]/alpha;
      data[i+1]=light[i+1]/alpha;
      data[i+2]=light[i+2]/alpha;
    }
    this.glow.putImageData(this.image,0,0);
  }

  // Store the glow on a coarse grid with up to 256 samples per model
  // length. Its resolution stays independent of the display pixel ratio.
  cacheGlow(w,h,scale,reflection){
    const density=Math.min(1,256/scale);
    const canvas=this.glow.canvas;
    const width=canvas.width=Math.ceil(w*density);
    const height=canvas.height=Math.ceil(h*density);
    this.image=this.glow.createImageData(width,height);
    this.light=new Float32Array(this.image.data.length);

    // Sample the original radial gradients only when the geometry changes.
    // Store just the affected RGBA offsets and their contributions per lamp.
    const sx=width/w,sy=height/h;
    function halo(d){
      if(d<.18)return 1-(1-.47)*d/.18;
      if(d<.46)return .47-(.47-.16)*(d-.18)/.28;
      return .16*(1-d)/.54;
    }
    const pool=d=>1-d;
    const offsets=[],weights=[];
    function ellipse(cx,cy,rx,ry,opacity,profile){
      const left=Math.max(0,Math.floor(cx-rx)),right=Math.min(width,cx+rx);
      const top=Math.max(0,Math.floor(cy-ry)),bottom=Math.min(height,cy+ry);
      for(let row=top;row<bottom;row++){
        const dy=(row+.5-cy)/ry;
        for(let col=left;col<right;col++){
          const dx=(col+.5-cx)/rx;
          const d=Math.sqrt(dx*dx+dy*dy);
          if(d>=1)continue;
          offsets.push(4*(row*width+col));
          weights.push(opacity*profile(d));
        }
      }
    }
    for(const lamp of this.lamps){
      const {x,y,radius,intensity,floorY,spill}=lamp;
      offsets.length=weights.length=0;
      ellipse(x*sx,y*sy,radius*sx,radius*sy,intensity,halo);
      if(spill>0)ellipse(x*sx,floorY*sy,reflection*sx,reflection*.46*sy,spill,pool);
      lamp.offsets=new Uint32Array(offsets);
      lamp.weights=new Float32Array(weights);
    }
  }

  hitTest(x,y){
    let best=Infinity,index=-1;
    for(const lamp of this.lamps){
      const d=Math.hypot(x-lamp.x,y-lamp.y);
      if(d<best&&d<Math.max(4,lamp.size*.65)){
        best=d;
        index=lamp.index;
      }
    }
    return index;
  }

  // Light from the bottom of the tray scatters into adjacent openings.
  // Keep the shadows on the blades and add the brightest light on the
  // recessed floor, clipped by the grille above it.
  lightFixture(ctx,pixels){
    for(const bay of this.bays){
      let r=0,g=0,b=0;
      for(const {index,weight} of bay.sources){
        const rgb=parseInt(pixels[index]?.slice(1),16);
        r+=(rgb>>16)*weight;
        g+=((rgb>>8)&255)*weight;
        b+=(rgb&255)*weight;
      }
      const peak=Math.max(r,g,b);
      if(!peak)continue;
      const power=(peak/(255*Math.max(1,bay.weight)))**.4;
      const color=`rgb(${255*r/peak},${255*g/peak},${255*b/peak})`;
      ctx.save();
      ctx.globalCompositeOperation='multiply';
      ctx.globalAlpha=.38*power;
      ctx.fillStyle=color;
      ctx.fill(bay.trim);
      ctx.clip(bay.path);
      ctx.globalAlpha=.82*power;
      ctx.fill(bay.path);
      ctx.globalCompositeOperation='lighter';
      ctx.globalAlpha=.075*power;
      ctx.fill(bay.path);
      ctx.globalCompositeOperation='screen';
      ctx.globalAlpha=.86*power;
      const pool=ctx.createLinearGradient(...bay.back,...bay.front);
      pool.addColorStop(0,'transparent');
      pool.addColorStop(.5,color);
      pool.addColorStop(1,'transparent');
      ctx.fillStyle=pool;
      ctx.fill(bay.floor);
      ctx.restore();
    }
  }

  // X runs along the housing, Z across it. The white trim sits at Y = 0.
  buildFixture(ctx,w,h,count,bays,view,elevation){
    const yaw=view*Math.PI/180,tilt=elevation*Math.PI/180;
    const project=camera(yaw,tilt,2.2);
    const bounds=[];
    for(const x of [-.5,.5])for(const z of [-.1,.1]){
      bounds.push(project(x,0,z),project(x,-.048,z));
    }
    const {point,scale}=fit(project,bounds,w,h,.88);
    function polygon(...vertices){
      const path=new Path2D();
      for(const vertex of vertices)path.lineTo(...point(...vertex));
      path.closePath();
      return path;
    }
    function panel(a,b,back,front,y=0){
      return polygon([a,y,back],[b,y,back],[b,y,front],[a,y,front]);
    }
    function paint(path,fill){
      ctx.fillStyle=fill;
      ctx.fill(path);
    }

    // Folded sheet-metal tray and the overhanging lip.
    ctx.save();
    ctx.shadowColor='#000b';
    ctx.shadowBlur=scale*.032*ctx.getTransform().a;
    paint(panel(-.48,.48,-.08,.08,-.045),'#555e6a');
    ctx.restore();
    paint(polygon([-.49,0,.09],[.49,0,.09],[.48,-.045,.08],[-.48,-.045,.08]),
      gradient(ctx,point(-.49,0,.09),point(.49,0,.09),[[0,'#67707c'],[.7,'#adb5c0'],[1,'#858d98']]));
    paint(polygon([.49,0,-.09],[.49,0,.09],[.48,-.045,.08],[.48,-.045,-.08]),
      gradient(ctx,point(.49,0,-.09),point(.49,0,.09),[[0,'#d7dde4'],[1,'#a4abb6']]));
    // Spring clips along the near side.
    for(const x of [-.3,.3]){
      paint(polygon([x-.018,0,.091],[x+.018,0,.091],[x+.016,-.029,.087],[x-.016,-.029,.087]),
        gradient(ctx,point(x-.018,0,.091),point(x+.018,0,.091),
          [[0,'#616875'],[.15,'#bac2cb'],[.9,'#929da9'],[1,'#646e7b']]));
      ctx.beginPath();
      ctx.moveTo(...point(x-.012,-.018,.09));
      ctx.lineTo(...point(x-.04,-.04,.105));
      ctx.lineTo(...point(x+.04,-.04,.105));
      ctx.lineTo(...point(x+.012,-.018,.09));
      ctx.lineWidth=scale*.0018;
      ctx.strokeStyle='#d3d9e1';
      ctx.stroke();
    }
    paint(polygon([-.5,0,.1],[.5,0,.1],[.5,-.005,.1],[-.5,-.005,.1]),'#adb4be');
    paint(polygon([.5,0,-.1],[.5,0,.1],[.5,-.005,.1],[.5,-.005,-.1]),'#c5cbd2');
    paint(panel(-.5,.5,-.1,.1),gradient(ctx,point(-.5,0,-.1),point(.5,0,.1),
      [[0,'#f9fcff'],[.38,'#dce2e9'],[.74,'#ffffff'],[1,'#e5e9ef']]));

    const length=.966,pitch=length/bays;
    for(let bay=0;bay<bays;bay++){
      const a=-length/2+bay*pitch+.002,b=a+pitch-.004,mid=(a+b)/2;
      const path=panel(a,b,-.086,.086);
      // Clip the sloped reflector and the vertical face of each blade to its opening.
      ctx.save();
      ctx.clip(path);
      paint(path,gradient(ctx,point(mid,0,-.086),point(mid,0,.086),[
        [0,'#747f90'],[.1,'#ced4dd'],[.31,'#939daa'],[.5,'#505966'],
        [.67,'#838e9c'],[.84,'#bdc5d0'],[1,'#818b99']
      ]));
      paint(polygon([a,0,-.086],[b,0,-.086],[b,-.03,-.05],[a,-.03,-.05]),
        gradient(ctx,point(mid,0,-.086),point(mid,-.03,-.05),[[0,'#e9edf2'],[1,'#7a8594']]));
      // The floor is 3% of the fixture length below the grille. Its
      // projection is cut off by the nearer crossbar at oblique angles.
      const floor=panel(a,b,-.05,.05,-.03);
      const back=point(mid,-.03,-.05),front=point(mid,-.03,.05);
      paint(floor,gradient(ctx,back,front,[
        [0,'#616973'],[.22,'#8e949c'],[.5,'#b4bac2'],[.78,'#8e949c'],[1,'#616973']
      ]));
      paint(polygon([a,0,-.086],[a,-.03,-.05],[a,-.03,.05],[a,0,.086]),
        gradient(ctx,point(a,0,-.086),point(a,0,.086),
          [[0,'#a9b0ba'],[.36,'#eff2f6'],[.8,'#d8dee5'],[1,'#9aa4b1']]));
      ctx.restore();
      const trim=new Path2D();
      if(bay>0)trim.addPath(panel(a-.002,a,-.086,.086));
      if(bay<bays-1)trim.addPath(panel(b,b+.002,-.086,.086));
      this.bays.push({path,back,front,floor,trim,sources:[],weight:0});
    }

    distributeLight(this.bays,count,pitch);
    // Hover targets and the glow follow where light exits the grille.
    for(let i=0;i<count;i++){
      const [x,y]=point(length*((i+.5)/count-.5),0,0);
      this.lamps.push({index:i,x,y,size:scale*.028,
        radius:scale*.088,intensity:Math.min(.65,7/count)});
    }
    this.cacheGlow(w,h,scale);
  }

  // The cylinder is one unit long along X. At angle zero the strip faces +Z.
  buildCylinder(ctx,w,h,count,diameter,angle,rotation){
    const {sin,cos,PI}=Math, rad=PI/180, turn=2*PI;
    const r=diameter/200, yaw=22*rad, elevation=9*rad, distance=3;
    const xyz=camera(yaw,elevation,distance);
    const project=(x,t,radius=r)=>xyz(x,radius*sin(t),radius*cos(t));
    const bounds=[];
    for(const end of [-.5,.5]){
      for(let i=0;i<96;i++)bounds.push(project(end,i*turn/96));
    }
    const {point,scale,shadowY,shadowWidth}=fit(project,bounds,w,h,.8);
    const surface=(path,fill)=>{
      ctx.fillStyle=fill;
      ctx.fill(path);
    };
    ctx.save();
    ctx.translate(w/2,shadowY);
    ctx.scale(shadowWidth*.55,r*scale*.36);
    const shadow=ctx.createRadialGradient(0,0,0,0,0,1);
    shadow.addColorStop(0,'#000000ad');
    shadow.addColorStop(1,'#00000000');
    ctx.fillStyle=shadow;
    ctx.fillRect(-1,-1,2,2);
    ctx.restore();

    // The tangents from the camera to the circular cross section limit visibility.
    const cameraY=distance*sin(elevation),cameraZ=distance*cos(elevation)*cos(yaw);
    const front=Math.atan2(cameraY,cameraZ);
    const span=Math.acos(r/Math.hypot(cameraY,cameraZ));
    const high=front+span,low=front-span;
    const upper=point(0,high),lower=point(0,low);
    function band(start,end,fill){
      const path=new Path2D();
      for(let i=0;i<=80;i++)path.lineTo(...point(start,low+2*span*i/80));
      for(let i=80;i>=0;i--)path.lineTo(...point(end,low+2*span*i/80));
      surface(path,fill);
    }
    const metal=gradient(ctx,upper,lower,[
      [0,'#252b37'],[.11,'#505968'],[.21,'#636d79'],[.32,'#454e5c'],
      [.54,'#2c3441'],[.83,'#121721'],[1,'#252d39']
    ]);
    const rim=gradient(ctx,upper,lower,[
      [0,'#424b59'],[.18,'#939ba6'],[.37,'#505a66'],[.8,'#202632'],[1,'#414a56']
    ]);
    band(-.5,.5,metal);
    for(const end of [-.5,.5]){
      const inward=end<0?1:-1;
      band(end,end+inward*.016,'#101620');
      band(end,end+inward*.013,rim);
    }

    // Recessed right end plate and beveled lip.
    function cap(fraction,fill){
      const path=new Path2D();
      for(let i=0;i<=128;i++)path.lineTo(...point(.5,turn*i/128,r*fraction));
      surface(path,fill);
    }
    const capTop=point(.5,high),capBottom=point(.5,low);
    cap(1,gradient(ctx,capTop,capBottom,[[0,'#c2cad5'],[.6,'#616d7d'],[1,'#343c49']]));
    cap(.975,gradient(ctx,capTop,capBottom,[[0,'#394250'],[.8,'#151c25'],[1,'#474e5c']]));
    cap(.88,'#0b0f17');
    cap(.85,gradient(ctx,capTop,capBottom,[[0,'#151c25'],[1,'#353f4d']]));
    for(let i=0;i<4;i++){
      const [x,y]=point(.5,rotation*rad+PI/4+i*PI/2,r*.74);
      ctx.beginPath();
      ctx.ellipse(x,y,scale*r*.014,scale*r*.032,.08,0,turn);
      ctx.fillStyle='#0a0e14';
      ctx.fill();
      ctx.strokeStyle='#ffffff33';
      ctx.lineWidth=.8;
      ctx.stroke();
    }

    // Unroll the cylinder to a plane. The tape is a straight line at the
    // selected angle from the circumference, so its pitch is 2πr tan(angle).
    const a=angle*rad, length=.936, arc=length/(r*Math.tan(a));
    const spacing=length/(count*sin(a));
    const width=Math.min(.021,Math.max(.009,spacing*.8),turn*r*sin(a)*.75);
    const chip=Math.min(width*.65,spacing*.54);
    const start=rotation*rad;
    const center=t=>length*((t-start)/arc-.5);
    function offset(t,d,along=0){
      return point(center(t)+d*cos(a)+along*sin(a),t+(along*cos(a)-d*sin(a))/r);
    }
    // Draw only the front portion of each turn, including partial turns at the ends.
    const tape=new Path2D(),trace=new Path2D();
    for(let mid=front+turn*Math.ceil((start-high)/turn);mid-span<start+arc;mid+=turn){
      const from=Math.max(start,mid-span),to=Math.min(start+arc,mid+span);
      const steps=Math.max(1,Math.ceil((to-from)*32));
      tape.moveTo(...offset(from,-width/2));
      trace.moveTo(...offset(from,-width*.4));
      for(let i=0;i<=steps;i++){
        const t=from+(to-from)*i/steps;
        tape.lineTo(...offset(t,-width/2));
        trace.lineTo(...offset(t,-width*.4));
      }
      for(let i=steps;i>=0;i--)tape.lineTo(...offset(from+(to-from)*i/steps,width/2));
      tape.closePath();
    }
    ctx.lineWidth=1.5;
    ctx.strokeStyle='#00000066';
    ctx.stroke(tape);
    surface(tape,gradient(ctx,upper,lower,[[0,'#212936'],[.2,'#384352'],[.6,'#141a26'],[1,'#0c1018']]));
    ctx.lineWidth=.7;
    ctx.strokeStyle='#b8a68966';
    ctx.stroke(trace);

    const reflection=r*scale*.72;
    for(let i=0;i<count;i++){
      const t=start+arc*(i+.5)/count;
      const face=cos(t-front);
      if(face<=cos(span))continue;
      const [x,y]=offset(t,0);
      const [u,v]=offset(t,chip);
      const [s,b]=offset(t,0,chip);
      const transform=[u-x,v-y,s-x,b-y,x,y];
      const size=Math.hypot(u-x,v-y);
      const floorY=point(center(t),low)[1]+reflection*.22;
      const spill=Math.max(0,-sin(t-front))**3*Math.min(.055,.4*size/reflection);
      ctx.save();
      ctx.transform(...transform);
      const matrix=new DOMMatrix(transform);
      const lens=new Path2D(),core=new Path2D();
      lens.addPath(this.lens,matrix);
      core.addPath(this.core,matrix);
      this.lamps.push({x,y,size,index:i,lens,core,floorY,spill,radius:size*4.5,intensity:.4+.55*face});
      ctx.fillStyle='#070a10';
      ctx.fillRect(-.57,-.54,1.14,1.14);
      ctx.fillStyle='#89909b';
      ctx.fillRect(-.5,-.5,1,1);
      ctx.fillStyle='#424954';
      ctx.beginPath();
      ctx.arc(0,0,.4,0,turn);
      ctx.fill();
      ctx.restore();
    }
    this.cacheGlow(w,h,scale,reflection);
  }
}
