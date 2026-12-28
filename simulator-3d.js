'use strict';

// The cylinder is one unit long along X. At angle zero the strip faces +Z.
// Keep the projected hardware between frames. Only the light changes during playback.
class CylinderPreview {
  constructor(glow){
    this.base=document.createElement('canvas');
    this.glow=glow.getContext('2d');
    this.lamps=[];
    this.lens=new Path2D();
    this.lens.arc(0,0,.47,0,2*Math.PI);
    this.core=new Path2D();
    this.core.arc(0,0,.24,0,2*Math.PI);
  }

  draw(ctx,w,h,dpr,pixels,count,diameter,angle,rotation){
    if(!w||!h)return;
    const key=[w,h,dpr,count,diameter,angle,rotation].join(',');
    if(this.key!==key){
      this.build(w,h,dpr,count,diameter,angle,rotation);
      this.key=key;
    }

    ctx.save();
    ctx.resetTransform();
    ctx.drawImage(this.base,0,0);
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

  // Store the glow on a coarse grid with up to 256 samples per cylinder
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
      const {x,y,size,face,floorY,spill}=lamp;
      const radius=size*4.5;
      offsets.length=weights.length=0;
      ellipse(x*sx,y*sy,radius*sx,radius*sy,.4+.55*face,halo);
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

  build(w,h,dpr,count,diameter,angle,rotation){
    const {sin,cos,PI}=Math, rad=PI/180, turn=2*PI;
    const r=diameter/200, yaw=22*rad, elevation=9*rad, distance=3;
    // Perspective camera above the strip and to the right of its midpoint.
    function project(x,t,radius=r){
      const y=radius*sin(t), z=radius*cos(t);
      const depth=x*sin(yaw)+z*cos(yaw);
      const zoom=distance/(distance-depth*cos(elevation)-y*sin(elevation));
      return [(x*cos(yaw)-z*sin(yaw))*zoom,(depth*sin(elevation)-y*cos(elevation))*zoom];
    }
    const bounds=[];
    for(const end of [-.5,.5]){
      for(let i=0;i<96;i++)bounds.push(project(end,i*turn/96));
    }
    const xs=bounds.map(p=>p[0]),ys=bounds.map(p=>p[1]);
    const left=Math.min(...xs),right=Math.max(...xs),top=Math.min(...ys),bottom=Math.max(...ys);
    const scale=Math.min(w*.90/(right-left),h*.80/(bottom-top));
    const cx=w/2-(left+right)*scale/2,cy=h*.48-(top+bottom)*scale/2;
    function point(...args){
      const [x,y]=project(...args);
      return [cx+scale*x,cy+scale*y];
    }

    this.base.width=Math.round(w*dpr);
    this.base.height=Math.round(h*dpr);
    const ctx=this.base.getContext('2d');
    ctx.scale(dpr,dpr);
    const gradient=(from,to,stops)=>{
      const g=ctx.createLinearGradient(...from,...to);
      for(const [offset,color] of stops)g.addColorStop(offset,color);
      return g;
    };
    const surface=(path,fill)=>{
      ctx.fillStyle=fill;
      ctx.fill(path);
    };
    const shadowY=cy+bottom*scale;
    ctx.save();
    ctx.translate(w/2,shadowY);
    ctx.scale((right-left)*scale*.55,r*scale*.36);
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
    const metal=gradient(upper,lower,[
      [0,'#252b37'],[.11,'#505968'],[.21,'#636d79'],[.32,'#454e5c'],
      [.54,'#2c3441'],[.83,'#121721'],[1,'#252d39']
    ]);
    const rim=gradient(upper,lower,[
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
    cap(1,gradient(capTop,capBottom,[[0,'#c2cad5'],[.6,'#616d7d'],[1,'#343c49']]));
    cap(.975,gradient(capTop,capBottom,[[0,'#394250'],[.8,'#151c25'],[1,'#474e5c']]));
    cap(.88,'#0b0f17');
    cap(.85,gradient(capTop,capBottom,[[0,'#151c25'],[1,'#353f4d']]));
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
    surface(tape,gradient(upper,lower,[[0,'#212936'],[.2,'#384352'],[.6,'#141a26'],[1,'#0c1018']]));
    ctx.lineWidth=.7;
    ctx.strokeStyle='#b8a68966';
    ctx.stroke(trace);

    this.lamps=[];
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
      const matrix=ctx.getTransform();
      const lens=new Path2D(),core=new Path2D();
      lens.addPath(this.lens,matrix);
      core.addPath(this.core,matrix);
      this.lamps.push({x,y,size,face,index:i,lens,core,floorY,spill});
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
