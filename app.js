import {createDevice} from './device.js?v=2';
import {register,login} from './vault.js';
import {esc as e,I,fmt,date,time,duration,degree,modes,metrics,demoData,chartData,mini,lineChart,liveChart,initials,gauge} from './report.js';

const $=s=>document.querySelector(s), modal=$('#modal'), now=()=>Date.now();
const blank=()=>({patients:[],sessions:[],alerts:[],activeId:null});
const pages={home:['LayoutDashboard','Tổng quan'],patients:['Users','Bệnh nhân'],history:['History','Lịch sử'],alerts:['Bell','Cảnh báo']};
const demo=demoData();
let account=null, data=blank(), page='home', metric=0, period=7, device, seen=false;
let live=null, conn={status:'idle',type:'',message:''}, recording=null, base, trace=[], activeAlert=null, displayAlert=null, updated=0, lastPoint=0, lastSave=0, notifyTimer;
let warning='', chartPoints=[], search='', historyLimit=30, busy=false, source='';
const isDemo=()=>!account&&!seen;
const db=()=>isDemo()?demo:data;
const patient=()=>db().patients.find(p=>p.id===db().activeId);
const recent=()=>db().sessions.filter(s=>s.pid===db().activeId).sort((a,b)=>b.start-a.start);
const fresh=()=>conn.status==='connected'&&live&&now()-updated<4300;
const valid=()=>fresh()&&live.sensors&&live.ready;
const localId=()=>crypto.randomUUID();
const btn=(act,label,icon,style='btn',extra='')=>`<button type="button" class="${style}" data-act="${act}" ${extra}>${icon?I(icon,18):''}${label}</button>`;
const flag=(s,cls='')=>`<span class="chip ${cls}">${s}</span>`;
const empty=(ico,txt,sub,action='')=>`<div class="empty">${I(ico,31)}<h3>${txt}</h3><p>${sub}</p>${action}</div>`;
const sampleTag=()=>isDemo()?flag('Dữ liệu mẫu','sand'):'';
const addButton=()=>btn('new','Thêm bệnh nhân','UserRoundPlus','btn solid');
const avatar=p=>`<span class="avatar">${e(initials(p))}</span>`;
function say(text){
 clearTimeout(notifyTimer);$('#toast').textContent=text;$('#toast').className='up';
 notifyTimer=setTimeout(()=>$('#toast').className='',4800);
}
function open(title,body,kind=''){
 modal.className=kind;modal.innerHTML=`<div class="dialogHead"><h2 id="modalTitle">${title}</h2>${btn('close','','X','square','aria-label="Đóng"')}</div>${body}`;
 if(!modal.open)modal.showModal();
 modal.scrollTop=0;
 const input=modal.querySelector('input:not([type=hidden])');if(input)input.focus();
}
function nav(){
 $('#nav').innerHTML=Object.entries(pages).map(([key,[icon,name]])=>`<a href="#${key}" ${key===page?'aria-current="page"':''}>${I(icon,18)}${name}${key==='alerts'&&displayAlert?'<i></i>':''}</a>`).join('');
 $('#identity').innerHTML=account?btn('account',avatar(account)+`<span>${e(account.name)}</span>`+I('ChevronDown',16),'','account'):
 btn('login','Đăng nhập','','link login')+btn('register','Đăng ký','','btn solid small');
}
function go(key){
 if(!Object.hasOwn(pages,key))key='home';
 if(location.hash!=='#'+key) history.pushState({},'','#'+key);
 page=key;search='';historyLimit=30;modal.close();render();window.scrollTo(0,0);
}
function save(){
 if(!account)return Promise.resolve(true);
 const a=account;
 return a.save(data).then(()=>{if(a===account&&warning){warning='';renderWarning()}return true},err=>{
  if(a===account){warning=err.message||'Không lưu được. Hãy xuất báo cáo trước khi đóng trang.';renderWarning();say(warning)}
  return false;
 });
}
function renderWarning(){const area=$('#warning');if(area)area.textContent=warning}
function pick(){
 const p=patient();
 return `<div class="pick">${sampleTag()}${p?`<button class="patientBtn" data-act="pick">${avatar(p)}<span>${e(p.name)}</span>${I('ChevronDown',16)}</button>`:account?addButton():flag('Khách · Không lưu hồ sơ')}</div>`;
}
function top(){
 const linked=fresh();
 return `<section class="hero">
 <div class="heroImage"></div>
 <div class="heroBody"><div class="eyebrow">${I('Activity',19)} PHỤC HỒI CHỨC NĂNG</div>
 <h1>Theo dõi <span>vận động</span></h1>
 <p>Ghi nhận bước chân, tư thế và góc khớp gối. <br>Nhận cảnh báo ngay khi thiết bị phát hiện nghi ngã.</p>
 <div class="actions">${btn('connect',linked?'Thiết bị đã kết nối':'Kết nối thiết bị',linked?'Signal':'Cable','btn solid')}${btn('help','Hướng dẫn','CircleHelp','btn secondary')}</div></div>
 <button class="float" data-act="connect"><span class="floatIcon">${I(linked?'Activity':'Radio',24)}</span><span><b>ESP32-C3</b><small><i class="dot ${linked?'online':''}"></i>${linked?(conn.type==='ble'?'Bluetooth':'USB'):conn.status==='connecting'?'Đang kết nối':conn.status==='stale'?'Mất tín hiệu':'Chưa kết nối'}</small></span>${I('ChevronRight',16)}</button></section>`;
}
function connectionBar(){
 if(!seen&&!account)return '';
 const text=conn.message||(account?'Kết nối thiết bị để bắt đầu phiên tập.':'Chưa kết nối');
 const identity=account?(patient()?recording?btn('stop','Kết thúc phiên','CircleStop','btn red'):btn('start','Bắt đầu phiên','Play','btn solid','id="startBtn"'):addButton()):btn('login','Đăng nhập để lưu','LockKeyhole','btn solid');
 return `<section class="panel feed"><div><b id="feedState">${e(text)}</b><div class="muted" id="feedInfo"></div></div><div class="actions"><span class="duration" id="elapsed"></span>${identity}</div></section>`;
}
function home(){
 const r=recent(),p=patient();
 const today=r.filter(s=>date(s.start)===date(now()));
 const cards=metrics.map(([key,title,icon,unit,c,bg],i)=>{
   const count=today.reduce((n,s)=>n+s[key],0);
   const points=chartData(r,key,7).map(p=>p.value);
   const show=count||today.length||key==='falls'&&account;
   return `<button class="panel metric" style="--clr:${c};--bg:${bg}" data-act="metric" data-id="${i}" title="Xem biểu đồ ${title.toLowerCase()}">
   <div class="row start"><span class="soft">${I(icon,21)}</span><b>${title}</b></div><div class="measure"><strong id="v${key}">${show?fmt(count):'—'}</strong>${unit}</div>
   ${r.length?mini(points,c):''}<small id="sub${key}">${key==='falls'?(count?'Cần xem lại':'Chưa ghi nhận'):today.length?'Trong hôm nay':'Chưa có phiên tập'}</small></button>`;
 }).join('');
 return top()+`<div class="titleRow"><h2 id="dailyTitle">${recording?'Phiên đang ghi':seen&&live?'Chỉ số thiết bị':'Tổng quan hôm nay'}</h2>${pick()}</div>${connectionBar()}
 <div class="metrics">${cards}</div>
 <div class="duo"><section class="panel activity">
 <div class="row"><h2>Tiến trình vận động</h2><select id="period" aria-label="Khoảng thời gian">${[7,30].map(v=>`<option value="${v}" ${v===period?'selected':''}>${v} ngày qua</option>`).join('')}</select></div>
 <div class="legend">${metrics.map(([key,title,icon,u,c],i)=>`<button data-act="metric" data-id="${i}" style="--clr:${c}" class="${i===metric?'chosen':''}"><i></i>${title}</button>`).join('')}</div>
 <div id="graph" class="graph"></div></section>
 <section class="panel joint"><div class="row"><h2>Góc khớp gối</h2><span id="jointBadge">${isDemo()?flag('Mẫu'):flag('Chờ đo')}</span></div>${gauge()}
 <div class="angles"><div>Đùi<b id="thigh">—</b></div><div>Cẳng chân<b id="calf">—</b></div><div>Độ gập<b id="flex">—</b></div></div>
 </section></div>
 ${seen?`<section class="panel movement"><div class="row"><h2>Biến thiên góc gối</h2><span id="streamTime" class="muted"></span></div><div id="stream"></div></section>`:''}
 <section class="panel block"><div class="row"><h2>Phiên tập gần đây</h2>${btn('history','Xem tất cả '+I('ArrowRight',16),'','link')}</div>${sessionTable(r.slice(0,4))}</section>`;
}
function drawGraph(){
 if(!$('#graph'))return;
 const rows=recent();
 const [key,, ,unit,c]=metrics[metric];
 chartPoints=chartData(rows,key,period);
 $('#graph').innerHTML=chartPoints.some(p=>p.count)?lineChart(chartPoints,c,unit)+'<output id="tip" hidden></output>':
 empty('ChartSpline','Chưa có số liệu trong kỳ',account?'Các phiên đã ghi của bệnh nhân sẽ xuất hiện tại đây.':'Đăng nhập và ghi một phiên để xem tiến trình.');
 document.querySelectorAll('.legend button').forEach((b,i)=>b.classList.toggle('chosen',i===metric));
}
function sessionTable(list){
 if(!list.length)return empty('ClipboardList','Chưa có phiên tập','Chọn bệnh nhân, kết nối ESP32 và bấm Bắt đầu phiên.');
 return `<div class="tableWrap"><table><thead><tr><th>Thời điểm</th><th>Thời lượng</th><th>Bước chân</th><th>Đứng / ngồi</th><th>Góc gối</th><th>Nghi ngã</th><th></th></tr></thead><tbody>${list.map(s=>`<tr><td><button class="link" data-act="detail" data-id="${s.id}">${date(s.start)} · ${time(s.start).slice(0,5)}</button></td><td>${duration(s.end-s.start)}</td><td>${fmt(s.steps)}</td><td>${s.stands} / ${s.sits}</td><td>${degree(s.min)} – ${degree(s.max)}</td><td>${s.falls?flag(s.falls+' lần','bad'):flag('Không','good')}</td><td>${btn('detail','','ChevronRight','square',`data-id="${s.id}" aria-label="Xem phiên"`)}</td></tr>`).join('')}</tbody></table></div>`;
}
function patientList(picker=false){
 const list=db().patients.filter(p=>(p.name+' '+p.code).toLowerCase().includes(search.toLowerCase()));
 if(!list.length)return empty('Users',search?'Không tìm thấy bệnh nhân':'Thêm hồ sơ đầu tiên',search?'Thử tên hoặc mã khác.':'Dùng bí danh hoặc mã để bảo vệ thông tin cá nhân.',search?'':addButton());
 return list.map(p=>{
  const ss=db().sessions.filter(s=>s.pid===p.id),l=ss.at(-1);
  return `<div class="patientRow">${avatar(p)}<div class="grow"><button class="pname" data-act="select" data-id="${p.id}">${e(p.name)}</button><p>${e(p.code)} · ${p.birth?e(p.birth)+' · ':''}Chân ${e(p.leg.toLowerCase())}</p></div>
  ${picker?'':`<div class="pcount">${ss.length} phiên<small>${l?date(l.end):'Chưa tập'}</small></div>`}
  <div class="actions">${btn('select',p.id===db().activeId?'Đang chọn':'Theo dõi',p.id===db().activeId?'Check':'ArrowUpRight','btn small '+(p.id===db().activeId?'pale':'outline'),`data-id="${p.id}"`)}
  ${account&&!picker?btn('edit','','Pencil','square',`data-id="${p.id}" aria-label="Sửa hồ sơ"`):''}</div></div>`;
 }).join('');
}
function patients(){
 return `<div class="titleRow"><h1>Hồ sơ bệnh nhân</h1><div class="actions">${sampleTag()}${addButton()}</div></div>
 <section class="panel block"><div class="row"><label class="search">${I('Search')}<input id="search" placeholder="Tìm tên hoặc mã bệnh nhân" value="${e(search)}"></label>${flag(db().patients.length+' hồ sơ')}</div><div id="people">${patientList()}</div></section>`;
}
function other(){
 const sessions=recent(), alerts=db().alerts.filter(a=>a.pid===db().activeId).sort((a,b)=>b.at-a.at);
 return `<div class="titleRow"><h1>${page==='history'?'Lịch sử tập luyện':'Cảnh báo nghi ngã'}</h1>${pick()}</div>`+
 (page==='history'?`<section class="panel block"><div class="row"><h2>${sessions.length} phiên tập</h2>${sessions.length?btn('export','Xuất CSV','Download','btn outline small'):''}</div>${sessionTable(sessions.slice(0,historyLimit))}${sessions.length>historyLimit?btn('more','Xem thêm','ChevronDown','btn outline'):''}</section>`:
 `<section class="panel block"><div class="row"><h2>Sự kiện đã ghi</h2>${flag(alerts.length+' sự kiện')}</div>${alerts.length?alerts.map(a=>`<div class="alertItem">${I('TriangleAlert',26)}<div class="grow"><b>Nghi ngã · ${date(a.at)} · ${time(a.at)}</b><p>Góc gối ${degree(a.knee)} · Đỉnh gia tốc ${Number(a.peakG).toFixed(1)} g</p></div>${a.resolved?flag('Đã xác nhận '+time(a.resolved),'good'):flag('Chưa ghi nhận xác nhận','bad')}</div>`).join(''):empty('ShieldCheck','Chưa có cảnh báo đã lưu','Trang ghi sự kiện vào hồ sơ trong phiên tập. Chế độ thử không được tính là nghi ngã.')}</section>
 <section class="note">${I('Info')}<span>Khi nhận cảnh báo, hãy kiểm tra người đeo. Thả hết nút rồi giữ một nút trên bo trong 2 giây để xác nhận. KineCare không tự gọi cứu hộ.</span></section>`);
}
function render(){
 nav();$('#main').innerHTML='<div id="warning" role="alert"></div>'+(page==='home'?home():page==='patients'?patients():other());
 renderWarning();drawGraph();update();
}
function put(id,value){const n=document.getElementById(id);if(n&&n.textContent!==String(value))n.textContent=value}
function update(){
 if(page!=='home')return;
 const online=fresh(),good=valid();
 let m=live;
 if(isDemo())m={knee:124,thigh:63,calf:7,ready:true,sensors:true};
 const angle=good||isDemo()?m.knee:null;
 put('knee',degree(angle));put('thigh',degree(angle==null?null:m.thigh));put('calf',degree(angle==null?null:m.calf));put('flex',degree(angle==null?null:180-angle));
 if($('#meter'))$('#meter').setAttribute('stroke-dasharray',(angle??0)+' 180');
 let msg=online?(!live.sensors?'Lỗi cảm biến':!live.ready?'Chờ hiệu chuẩn':live.seated?'Đang ngồi':live.standing?'Đang đứng':'Đang đo'):'Chờ kết nối';
 if(!isDemo()&&$('#jointBadge')&&$('#jointBadge').textContent!==msg)$('#jointBadge').innerHTML=flag(msg,good?'good':'');
 if($('#startBtn'))$('#startBtn').disabled=!good||!!displayAlert;
 if(recording)put('elapsed',duration(now()-recording.start));
 if(online){
   put('feedState',(conn.type==='usb'?'USB':'Bluetooth')+' · '+modes[live.mode]+' · '+msg);
   put('feedInfo',!live.sensors?'Kiểm tra hai cảm biến trên bo.':!live.ready?'Chọn chế độ trên bo, đứng thẳng và giữ yên 2 giây. '+live.progress+'%':recording?'Đang lưu cho '+patient().name:account?'Bấm Bắt đầu phiên để lưu riêng cho bệnh nhân.':'Xem trực tiếp, chưa lưu vào hồ sơ.');
 }else{put('feedState',conn.message||'Chưa kết nối thiết bị');put('feedInfo',recording?'Phiên tạm dừng ghi mẫu. Kết nối lại hoặc kết thúc phiên.':'')}
 if(seen&&live){
   put('dailyTitle',recording?'Phiên đang ghi':online?'Chỉ số thiết bị':'Lần đọc cuối');
   for(const [key] of metrics){
    const n=recording?recording[key]:key==='falls'?live.notice?1:0:live[key];
    put('v'+key,fmt(n));
    put('sub'+key,!online?'Đã ngắt tín hiệu':key==='falls'?(live.notice?'Cần kiểm tra':live.demo?'Đang thử cảnh báo':!good?'Chưa giám sát':'Đang giám sát'):recording?'Từ đầu phiên':'Bộ đếm trên bo');
   }
 }
 if($('#stream')){
   put('streamTime',updated?'Mẫu cuối '+time(updated):'');
   const list=trace.slice(-90);$('#stream').innerHTML=list.length>1?liveChart(list):'<p class="muted">Chờ dữ liệu sau hiệu chuẩn…</p>';
 }
}
function alertUI(){
 const a=displayAlert;
 $('#alarm').className=a?'visible':'';
 $('#alarm').innerHTML=a?`<div class="wrap alarmRow">${I('BellRing',32)}<div><b>${a.test?'MÔ PHỎNG · THỬ CẢNH BÁO':'CẢNH BÁO · NGHI NGÃ'}</b><p>${a.lost?'Mất kết nối, chưa nhận được xác nhận. ':''}${a.test?'':'Kiểm tra người đeo ngay. '}Giữ một nút trên bo 2 giây để xác nhận.</p></div><strong>${time(a.at)}</strong></div>`:'';
 nav();
}
function receive(s){
 const first=!seen;seen=true;live=s;updated=now();
 if(first){if(modal.open&&modal.className==='connection')modal.close();render()}
 const ok=s.sensors&&s.ready;
 if(ok&&updated-lastPoint>=200){trace.push([updated,s.knee,s.thigh,s.calf]);if(trace.length>90)trace.shift();lastPoint=updated}
 if(recording){
  for(const key of ['steps','stands','sits']){
   if(base&&s.sensors)recording[key]+=Math.max(0,s[key]-base[key]);
  }
  if(s.sensors)base=s;
  recording.end=updated;
  if(ok){
   recording.min=recording.min==null?s.knee:Math.min(s.knee,recording.min);
   recording.max=recording.max==null?s.knee:Math.max(s.knee,recording.max);
   const t=updated-recording.start;
   if(!recording.angles.length||t-recording.angles.at(-1)[0]>=recording.interval){
    recording.angles.push([t,s.knee,s.thigh,s.calf]);
    if(recording.angles.length>900){recording.angles=recording.angles.filter((_,i)=>i%2===0);recording.interval*=2}
   }
  }
  if(updated-lastSave>5000){lastSave=updated;save()}
 }
 const real=s.notice||s.alarm;
 if(real||s.demo){
  if(!displayAlert||displayAlert.test===real){
   displayAlert={at:updated,test:!real,lost:false};
   if(real&&recording){
    activeAlert={id:localId(),pid:recording.pid,session:recording.id,at:updated,knee:ok?s.knee:null,peakG:s.peakG};
    data.alerts.push(activeAlert);recording.falls++;save();
   }
   if(modal.open)modal.close();alertUI();if(page==='alerts')render();
  }else if(displayAlert.lost){displayAlert.lost=false;alertUI()}
 }else if(displayAlert){
  if(activeAlert&&!displayAlert.lost){activeAlert.resolved=updated;save()}
  activeAlert=null;displayAlert=null;alertUI();if(page==='alerts')render();
 }
 update();
}
function state(s){
 conn=s;
 if(s.status!=='connected'){
  base=null;
  if(displayAlert){displayAlert.lost=true;activeAlert=null;alertUI()}
 }
 if(s.status==='connected'){trace=[];if(modal.className==='connection')modal.close()}
 if(modal.open&&modal.className==='connection')put('connectionState',s.message);
 if(['stale','error','unsupported'].includes(s.status))say(s.message);
 render();
}
function createLink(){device=createDevice({onState:state,onSample:receive});device.autoConnect()}
function connect(){
 const linked=conn.status==='connected'||conn.status==='stale';
 open('Kết nối thiết bị',`<p class="intro">Dùng ESP32-C3 có KineCare với hai cảm biến trên cùng một chân. Chỉ mở một tab nhận dữ liệu.</p>
 <button class="option" data-act="usb">${I('Usb',27)}<span><b>Cáp USB</b><small>Chọn USB Serial Device của ESP32. Đóng Serial Monitor trước khi kết nối.</small></span>${I('ChevronRight')}</button>
 <button class="option" data-act="ble">${I('Bluetooth',27)}<span><b>Bluetooth</b><small>Vào chế độ 3, nhấn nút 3 thêm một lần. Chọn ChanThongMinh và nhập mã 6 số trên OLED khi được hỏi.</small></span>${I('ChevronRight')}</button>
 <p class="muted">Nếu Windows ngắt khi ghép đôi, mở Cài đặt → Bluetooth và thiết bị → Thêm thiết bị. Ghép ChanThongMinh bằng mã trên OLED rồi quay lại chọn Bluetooth tại đây.</p>
 <div class="note" id="connectionState" aria-live="polite">${e(conn.message||'Dùng Chrome hoặc Edge. USB sẽ tự nối lại khi trang còn mở và cổng đã được cấp quyền.')}</div>
 ${linked||conn.status==='connecting'?btn('disconnect','Ngắt kết nối','Unplug','btn outline wide'):''}`,'connection');
}
function auth(signup){
 open(signup?'Tạo tài khoản':'Đăng nhập',`<form id="auth" data-kind="${signup?'new':'login'}">
 <p class="intro">Tài khoản và hồ sơ được mã hóa trên trình duyệt này. Không đồng bộ sang máy khác. Nếu quên mật khẩu hoặc xóa dữ liệu trang, bạn có thể mất hồ sơ.</p>
 ${signup?'<label>Họ và tên<input required name="name" autocomplete="name" minlength="2" maxlength="80" placeholder="Tên người theo dõi"></label>':''}
 <label>Email<input type="email" required name="email" placeholder="ban@example.com" autocomplete="email" maxlength="190"></label>
 <label>Mật khẩu<div class="password"><input type="password" required minlength="8" maxlength="256" name="password" placeholder="Ít nhất 8 ký tự" autocomplete="${signup?'new-password':'current-password'}">${btn('eye','','Eye','square','aria-label="Hiện hoặc ẩn mật khẩu"')}</div></label>
 ${signup?'<label>Nhập lại mật khẩu<input required type="password" name="confirm" autocomplete="new-password"></label>':''}
 <p class="formError" role="alert"></p><button class="btn solid wide" type="submit">${signup?'Đăng ký':'Đăng nhập'}${I('ArrowRight',18)}</button>
 <div class="center">${signup?'Đã có tài khoản?':'Chưa có tài khoản?'} ${btn(signup?'login':'register',signup?'Đăng nhập':'Đăng ký','','link')}</div></form>`);
}
function editPatient(id){
 if(!account)return auth(true);
 const p=data.patients.find(x=>x.id===id)||{};
 open(p.id?'Sửa hồ sơ':'Thêm bệnh nhân',`<form id="patient" data-id="${p.id||''}">
 <p class="intro">Dùng mã hoặc bí danh. Chỉ lưu thông tin cần thiết khi đã được bệnh nhân đồng ý.</p>
 <label>Tên hiển thị<input name="name" required maxlength="64" value="${e(p.name)}" placeholder="Ví dụ Minh An"></label>
 <div class="formRow"><label>Mã bệnh nhân<input name="code" required maxlength="24" value="${e(p.code||'KC-'+String(1+Math.max(0,...data.patients.map(p=>Number(p.code.match(/^KC-(\d+)$/)?.[1]||0)))).padStart(3,'0'))}"></label>
 <label>Bên theo dõi<select name="leg"><option>Trái</option><option ${p.leg==='Phải'?'selected':''}>Phải</option></select></label></div>
 <label>Năm sinh (tùy chọn)<input name="birth" type="number" min="1900" max="${new Date().getFullYear()}" value="${e(p.birth)}"></label>
 <label>Ghi chú (tùy chọn)<textarea name="note" maxlength="400" rows="2">${e(p.note)}</textarea></label>
 <p class="formError" role="alert"></p><div class="row">${p.id?btn('remove','Xóa hồ sơ','Trash2','link danger',`data-id="${p.id}"`):''}<button class="btn solid grow" type="submit">${I('Check')} Lưu hồ sơ</button></div></form>`);
}
function help(){
 open('Hướng dẫn sử dụng',`<div class="instructions">
 <h3>1. Chuẩn bị cảm biến</h3><p>Đeo hai MPU cùng chiều trên đùi và cẳng chân. Thả hết nút lúc cấp nguồn. Nếu dùng USB, bảo đảm đường pin được cách ly an toàn.</p>
 <h3>2. Chọn chế độ trên bo</h3><p>Nút 1 đếm bước ước tính, nút 2 đếm đứng lên và ngồi xuống, nút 3 theo dõi ngã. Đứng thẳng yên khoảng 2 giây khi hiệu chuẩn. Góc trong gối khi thẳng là 180°, khi gập vuông là 90°.</p>
 <h3>3. Kết nối và ghi phiên</h3><p>Chọn USB hoặc Bluetooth. Khi nhận được tín hiệu, số liệu mẫu biến mất. Đăng ký hoặc đăng nhập, thêm bệnh nhân rồi bấm Bắt đầu phiên. Kết thúc phiên trước khi đổi bệnh nhân. Hồ sơ chỉ lưu trong trình duyệt này.</p>
 <h3>4. Thử cảnh báo an toàn</h3><p>Giữ đồng thời 2 + 3 trên bo trong 1,5 giây để thử. Khi có báo động, kiểm tra người đeo, thả hết nút rồi giữ một nút trong 2 giây. Đừng thử bằng cách tự ngã.</p>
 <p class="note">Giữ trang mở và thiết bị kết nối. Kết quả là ước tính của nguyên mẫu, có thể bỏ sót hoặc báo nhầm. Thiết bị không gọi cấp cứu.</p></div>${btn('connect','Kết nối thiết bị','Cable','btn solid wide')}`);
}
function sessionDetail(id){
 const s=recent().find(s=>s.id===id);if(!s)return;
 open('Chi tiết phiên tập',`<p class="intro">${e(patient().name)} · ${date(s.start)} · ${time(s.start)} ${sampleTag()}</p>
 <div class="details">${[['Thời lượng',duration(s.end-s.start)],['Góc gối',degree(s.min)+' – '+degree(s.max)],...metrics.map(([key,title])=>[title,fmt(s[key])])].map(([a,b])=>`<div><small>${a}</small><strong>${b}</strong></div>`).join('')}</div>
 <h3>Góc gối theo thứ tự mẫu</h3>${liveChart(s.angles)||'<p>Chưa đủ mẫu để vẽ biểu đồ.</p>'}
 <p class="muted">${Math.min(90,s.angles.length)} mẫu cuối · ${s.angles.length} mẫu đã lưu</p>${btn('export','Xuất số đo CSV','Download','btn outline wide',`data-id="${id}"`)}`);
}
function exportCsv(id){
 const rows=recent().filter(s=>!id||s.id===id);
 if(!rows.length)return;
 const values=id?[['Thời gian (ms)','Góc gối','Đùi','Cẳng chân'],...rows[0].angles]:
 [['Ngày','Giờ','Thời lượng','Bước ước tính','Đứng','Ngồi','Gối nhỏ nhất','Gối lớn nhất','Nghi ngã'],...rows.map(s=>[date(s.start),time(s.start),duration(s.end-s.start),s.steps,s.stands,s.sits,s.min,s.max,s.falls])];
 const a=document.createElement('a');
 a.href=URL.createObjectURL(new Blob(['\uFEFF'+values.map(r=>r.join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
 a.download='KineCare-'+(isDemo()?'mau-':'')+now()+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
}
function startSession(){
 if(!account||!patient()||recording||!valid()||displayAlert)return say('Chọn hồ sơ và chờ thiết bị hiệu chuẩn xong.');
 const t=now();
 recording={id:localId(),pid:patient().id,start:t,end:t,steps:0,stands:0,sits:0,falls:0,min:live.knee,max:live.knee,angles:[[0,live.knee,live.thigh,live.calf]],interval:500};
 base={...live};data.sessions.push(recording);lastSave=t;save();render();say('Bắt đầu ghi cho '+patient().name);
}
async function stopSession(){
 if(!recording)return;
 const id=recording.id;
 recording=null;base=null;activeAlert=null;
 await save();render();sessionDetail(id);
}
document.addEventListener('submit',async ev=>{
 ev.preventDefault();const f=ev.target;if(busy)return;
 const v=Object.fromEntries(new FormData(f));const send=f.querySelector('[type=submit]');
 busy=true;send.disabled=true;
 try{
  if(f.id==='auth'){
    if(f.dataset.kind==='new'&&v.password!==v.confirm)throw Error('Hai mật khẩu chưa trùng nhau.');
    const a=f.dataset.kind==='new'?await register(v.name,v.email,v.password):await login(v.email,v.password);
    account=a;data=account.data;warning='';if(!data.patients.some(p=>p.id===data.activeId))data.activeId=data.patients[0]?.id||null;
    go('home');say('Xin chào, '+account.name);if(!data.patients.length)editPatient();
  }else if(f.id==='patient'){
    if(!account||recording)throw Error('Hãy kết thúc phiên hiện tại trước.');
    const id=f.dataset.id||localId();const old=data.patients.find(p=>p.id===id);
    for(const k of ['name','code','note'])v[k]=v[k].trim();
    if(!v.name||!v.code)throw Error('Cần có tên hiển thị và mã bệnh nhân.');
    if(data.patients.some(p=>p.id!==id&&p.code.toLowerCase()===v.code.toLowerCase()))throw Error('Mã bệnh nhân đã tồn tại.');
    if(old)Object.assign(old,v);else data.patients.push({...v,id,created:now()});
    data.activeId=id;trace=[];
    if(await save()){go('home');say('Đã lưu hồ sơ '+v.name)}
  }
 }catch(ex){f.querySelector('.formError').textContent=ex.message}
 finally{busy=false;send.disabled=false}
});
document.addEventListener('click',async ev=>{
 const b=ev.target.closest('[data-act]');if(!b||busy)return;
 const {act,id}=b.dataset;
 if(['new','edit','select','remove','erase','logout'].includes(act)&&recording){say('Hãy kết thúc phiên đang ghi trước.');return}
 switch(act){
 case 'close':modal.close();break;
 case 'login':case 'register':auth(act==='register');break;
 case 'eye':{const v=b.previousElementSibling;v.type=v.type==='text'?'password':'text';break}
 case 'account':open('Tài khoản trên máy này',`<p>${e(account.name)}<br>${e(account.email)}</p><div class="note">Hồ sơ được lưu mã hóa trong trình duyệt này. Vui lòng đăng xuất khi dùng xong máy chung.</div>${btn('logout','Đăng xuất','LogOut','btn outline wide')}`);break;
 case 'logout':{
   if(warning&&!confirm('Có dữ liệu chưa lưu. Bạn vẫn muốn đăng xuất?'))return;
   await device.destroy();await account.close();account=null;data=blank();live=null;recording=null;seen=false;warning='';trace=[];updated=0;displayAlert=null;activeAlert=null;
   conn={status:'idle',type:'',message:''};alertUI();go('home');createLink();break}
 case 'new':editPatient();break;
 case 'edit':editPatient(id);break;
 case 'remove':open('Xóa hồ sơ?',`<p>Thao tác này sẽ xóa toàn bộ phiên và cảnh báo của ${e(data.patients.find(p=>p.id===id).name)} trên trình duyệt này.</p><div class="actions">${btn('close','Hủy','','btn outline')}${btn('erase','Xóa vĩnh viễn','Trash2','btn red',`data-id="${id}"`)}</div>`);break;
 case 'erase':
   data.patients=data.patients.filter(p=>p.id!==id);data.sessions=data.sessions.filter(s=>s.pid!==id);data.alerts=data.alerts.filter(a=>a.pid!==id);
   if(data.activeId===id)data.activeId=data.patients[0]?.id||null;
   await save();go('patients');break;
 case 'pick':if(recording)return say('Kết thúc phiên trước khi đổi người đeo.');search='';open('Chọn bệnh nhân',patientList(true)+addButton());break;
 case 'select':db().activeId=id;trace=[];if(account)await save();go('home');break;
 case 'help':help();break;
 case 'connect':connect();break;
 case 'usb':await device.connectUSB();break;
 case 'ble':await device.connectBLE();break;
 case 'disconnect':await device.disconnect();modal.close();break;
 case 'metric':metric=Number(id);drawGraph();if(b.classList.contains('metric'))$('.activity').scrollIntoView({behavior:'smooth',block:'nearest'});break;
 case 'start':startSession();break;
 case 'stop':await stopSession();break;
 case 'history':go('history');break;
 case 'more':historyLimit+=30;render();break;
 case 'detail':sessionDetail(id);break;
 case 'export':exportCsv(id);break;
 }
});
document.addEventListener('input',ev=>{if(ev.target.id==='search'){search=ev.target.value;$('#people').innerHTML=patientList()}});
document.addEventListener('change',ev=>{if(ev.target.id==='period'){period=+ev.target.value;drawGraph()}});
document.addEventListener('pointermove',ev=>{
 const out=$('#tip');if(!out)return;
 const idx=ev.target.dataset?.idx;const p=chartPoints[idx];
 out.hidden=!p;if(!p)return;
 out.textContent=`${p.key} · ${fmt(p.value)} ${metrics[metric][3]}`;
 const rect=$('#graph').getBoundingClientRect();out.style.left=Math.max(0,Math.min(rect.width-out.offsetWidth,ev.clientX-rect.left-out.offsetWidth/2))+'px';
});
window.addEventListener('hashchange',()=>go(location.hash.slice(1)));
window.addEventListener('beforeunload',ev=>{if(recording||warning){ev.preventDefault();ev.returnValue=''}});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&recording)save()});
setInterval(()=>{if(seen)update()},1000);
page=Object.hasOwn(pages,location.hash.slice(1))?location.hash.slice(1):'home';
render();
createLink();

