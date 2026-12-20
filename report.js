import {icons} from './icons.js';

export const esc = value => String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const I = (name,size=20) => `<svg class="icon" aria-hidden="true" viewBox="0 0 24 24" width="${size}" height="${size}" stroke="currentColor" stroke-width="1.85" fill="none" stroke-linecap="round" stroke-linejoin="round">${icons[name].map(([tag,attrs])=>`<${tag} ${Object.entries(attrs).map(([k,v])=>`${k}="${esc(v)}"`).join(' ')}/>`).join('')}</svg>`;
export const fmt = n=>Number(n||0).toLocaleString('vi-VN');
export const degree = n=>Number.isFinite(n)?Math.round(n)+'°':'—';
export const date = n=>new Date(n).toLocaleDateString('vi-VN',{day:'2-digit',month:'2-digit',year:'numeric'});
export const time = n=>new Date(n).toLocaleTimeString('vi-VN',{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
export const duration = ms=>{const s=Math.max(0,Math.floor(ms/1000));return [Math.floor(s/3600),Math.floor(s/60)%60,s%60].map(n=>String(n).padStart(2,'0')).join(':')};
export const modes=['Menu','Đếm bước','Đứng / ngồi','Giám sát ngã'];
export const metrics=[
  ['steps','Bước chân','Footprints','bước','#00887b','#e1f7ef'],
  ['stands','Đứng lên','ArrowUpFromLine','lần','#3173dc','#e9f1ff'],
  ['sits','Ngồi xuống','Armchair','lần','#8254cb','#f2eaff'],
  ['falls','Nghi ngã','ShieldAlert','lần','#d9515d','#ffecee']
];
export function demoData(){
  const patients=[
    ['Nguyễn Minh An','KC-001','Trái',1968],['Lê Thu Hà','KC-002','Phải',1975],['Trần Anh Tú','KC-003','Trái',1983]
  ].map(([name,code,leg,birth],i)=>({id:'demo'+i,name,code,birth,leg,note:'Hồ sơ minh họa',created:Date.now()-31*86400000}));
  const sessions=[], alerts=[];
  const totals=[1720,2180,1840,2760,2420,3180,2640];
  for(const [i,p] of patients.entries()){
    for(let d=29;d>=0;d--){
      const end=new Date();end.setDate(end.getDate()-d);
      if(d)end.setHours(15,(29-d)%60,0,0);
      const n=end.getTime(), id=p.id+'-'+d;
      const steps=(d<7?totals[6-d]:1120+2*((d*673)%600))-i*170;
      const stands=Math.floor(steps/110), falls=(d===3&&i===0)||(d===0&&i===2)?1:0;
      const seconds=1100+Math.round(steps/2);
      sessions.push({id,pid:p.id,start:n-seconds*1000,end:n,steps,stands,sits:stands-1,falls,min:87+i*3,max:177-i*2,
        angles:Array.from({length:65},(_,j)=>[j*seconds*1000/64,Math.round(130-42*Math.sin(j*.55)),Math.round(45+39*Math.sin(j*.55)),7])});
      if(falls)alerts.push({id:'warn'+id,pid:p.id,session:id,at:n-370000,resolved:n-348000,knee:101,peakG:2.8});
    }
  }
  return {patients,sessions,alerts,activeId:patients[0].id};
}

export function chartData(sessions,metric,period){
  const today=new Date();today.setHours(0,0,0,0);
  const points=Array.from({length:period},(_,i)=>{
    const d=new Date(today);d.setDate(d.getDate()-period+1+i);
    return {key:date(d),label:d.getDate()+'/'+(d.getMonth()+1),value:0,count:0};
  });
  for(const s of sessions){const p=points.find(x=>x.key===date(s.start));if(p){p.value+=s[metric]||0;p.count++}}
  return points;
}
const curve = coords => coords.reduce((s,[x,y],i,arr)=>{
  if(!i)return `M${x},${y}`;
  const [a,b]=arr[i-1],m=(a+x)/2;
  return s+` C${m},${b} ${m},${y} ${x},${y}`;
},'');
export function lineChart(points,color,unit){
  const width=700,x0=62,x1=668,base=203,top=20;
  const max=Math.max(1,...points.map(p=>p.value));
  const step=Math.pow(10,Math.max(0,Math.floor(Math.log10(max/4))));
  const ceiling=Math.ceil(max/4/step)*step*4;
  const coords=points.map((p,i)=>[x0+(x1-x0)*i/(points.length-1),base-(base-top)*p.value/ceiling]);
  const line=curve(coords);
  const grid=Array.from({length:5},(_,i)=>`<path d="M${x0} ${base-i*(base-top)/4} H${x1}" stroke="#dae6e8" stroke-dasharray="4 5"/><text x="${x0-13}" y="${base+4-i*(base-top)/4}" text-anchor="end">${fmt(ceiling*i/4)}</text>`).join('');
  return `<svg class="chart" viewBox="0 0 ${width} 245" role="img" aria-label="${points.map(p=>p.label+' '+p.value+' '+unit).join(', ')}"><defs><linearGradient id="fill" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${color}" stop-opacity=".22"/><stop offset="1" stop-color="${color}" stop-opacity=".015"/></linearGradient></defs>
  ${grid}<path d="${line} V${base} H${x0}Z" fill="url(#fill)"/><path d="${line}" fill="none" stroke="${color}" stroke-width="3.7"/>
  ${coords.map(([x,y],i)=>`<g>${points.length<10||i%5===0||i===points.length-1?`<text x="${x}" y="232" text-anchor="middle">${points[i].label}</text>`:''}<circle cx="${x}" cy="${y}" r="${points.length<10?5:3}" fill="white" stroke="${color}" stroke-width="3"/><rect class="hit" data-idx="${i}" x="${x-300/(points.length-1)}" width="${600/(points.length-1)}" height="215" fill="transparent"><title>${points[i].key} · ${fmt(points[i].value)} ${unit}</title></rect></g>`).join('')}</svg>`;
}
export function mini(points,color){
  const max=Math.max(1,...points.map(v=>v)),min=Math.min(...points);
  const coords=points.map((v,i)=>[i*96/(points.length-1)+2,34-(v-min)*28/Math.max(1,max-min)]);
  const line=curve(coords);
  return `<svg class="mini" viewBox="0 0 100 43" aria-hidden="true"><path d="${line}V43H2Z" fill="${color}" fill-opacity=".08"/><path d="${line}" stroke-width="2.4" stroke-linecap="round" stroke="${color}" fill="none"/></svg>`;
}
export function liveChart(samples){
 const points=samples.slice(-90);
 if(points.length<2)return '';
 return `<svg viewBox="0 0 660 164" class="chart" role="img" aria-label="Góc gối trong 90 mẫu gần nhất">${[180,120,60,0].map((n,i)=>`<path d="M48 ${12+i*46}H655" stroke="#d6e6e7" stroke-dasharray="4 4"/><text x="1" y="${16+i*46}">${n}°</text>`).join('')}<polyline stroke="#00887b" stroke-width="3" stroke-linejoin="round" fill="none" points="${points.map((p,i)=>(48+607*i/(points.length-1))+','+(150-138*p[1]/180)).join(' ')}"/></svg>`;
}
export const initials=p=>p.name.trim().split(/\s+/).slice(-2).map(p=>p[0]).join('').toUpperCase();
export function gauge(){
 return `<div class="gauge"><svg viewBox="0 0 240 144"><defs><linearGradient id="range"><stop stop-color="#9ee4d2"/><stop offset="1" stop-color="#007e7b"/></linearGradient></defs><path d="M18 116 A102 102 0 0 1 222 116" pathLength="180" stroke="#e6efef" stroke-linecap="round" stroke-width="15" fill="none"/><path id="meter" pathLength="180" d="M18 116 A102 102 0 0 1 222 116" stroke="url(#range)" stroke-dasharray="0 180" stroke-linecap="round" stroke-width="15" fill="none"/><g fill="#71838c" font-size="11" text-anchor="middle"><text x="17" y="140">0°</text><text x="220" y="140">180°</text></g></svg><div><strong id="knee">—</strong><small>Góc trong</small></div></div>`;
}
