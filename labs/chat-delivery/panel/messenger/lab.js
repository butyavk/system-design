const $ = id => document.getElementById(id);
const ru = document.documentElement.lang === 'ru';
const t = (a,b) => ru ? a : b;
const strings = {
  title:['Как доходит сообщение','How a message travels'],
  back:['← Четыре опыта с доставкой','← Four delivery experiments'],
  story:['Объяснение','Story'], analysis:['Разбор','Live analysis'], engineering:['Инженерный','Engineering'],
  send:['Отправить','Send'],retry:['Повторить отправку','Retry send'],
  scaleTitle:['Как распределяется нагрузка','Where the load goes'],
  scaleHelp:['Сравните девять сообщений в один чат и в три чата. Один чат всегда попадает на один шард, чтобы сохранить порядок. Число шлюзов меняет маршрут, число шардов — место записи.','Compare nine messages to one chat with nine across three chats. A chat stays on one shard to preserve order. Gateways affect routing, shards affect storage.'],
  gw:['Шлюзы','Gateways'],parts:['Шарды','Shards'],apply:['Применить и начать заново','Apply and restart'],
  hot:['9 в один чат','9 to one chat'],mixed:['9 в три чата','9 across three chats'],
  logTitle:['Журнал событий','Event log'],reset:['Сбросить','Reset'],
  boundary:['Четыре WebSocket-соединения в одной вкладке. Шлюзы и маршрутизатор работают в одном процессе. Шарды — отдельные базы SQLite в памяти. Обновление страницы удалит переписку.','Four real WebSockets in one tab. Gateways and the router run in one process. Each shard is an in-memory SQLite database. Reloading clears the conversation.'],
  voice:['Озвучить шаг','Read step aloud']
};
for(const [id,pair] of Object.entries(strings)) $(id).textContent=t(...pair);
$('back').href='/?lang='+document.documentElement.lang;
$('other').href='?lang='+t('en','ru');
$('other').textContent=t('English','Русский');
$('body').value=t('Встречаемся в шесть?','Meet at six?');
const chats={direct:t('Алиса → Борис','Alice → Boris'),group:t('Группа · Алиса, Борис, Вера','Group · Alice, Boris, Vera'),pair:t('Алиса → Вера','Alice → Vera')};
const names={alice:t('Алиса','Alice'),phone:t('Телефон','Phone'),laptop:t('Ноутбук','Laptop'),vera:t('Вера','Vera')};
const receivers=['phone','laptop','vera'];
const label=d=>d==='vera'?names.vera:t('Борис · ','Boris · ')+names[d];
for(const [key,value] of Object.entries(chats)) $('chat').add(new Option(value,key));
for(const [id,a,b] of [['body','Текст сообщения','Message text'],['chat','Чат','Conversation'],['messages','Выберите сообщение','Select a message'],['position','Шаг доставки','Delivery step']]){
  $(id).setAttribute('aria-label',t(a,b));
}
const uid=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
const sockets={}, cards={}, pending=new Map(), messages=new Map();
const requestedMode=new URLSearchParams(location.search).get('mode');
let online=[], nodes={}, counts=[], routes=0, room, current, device='phone';
let mode=['story','engineering'].includes(requestedMode)?requestedMode:'analysis';
let step=0, timer, history=[], guide=0, activeGW=2, activeShards=2;
const open=d=>sockets[d]?.readyState===WebSocket.OPEN;
const emit=(d,p)=>{if(open(d)) sockets[d].send(JSON.stringify(p))};
const key=p=>p.chat+'/'+p.seq;
const say=text=>{$('warn').textContent=text};
const gateway=d=>t('Шлюз ','GW ')+(nodes[d]??'…');
const status={
  offline:t('Офлайн · ждёт входа','Offline · pending'),route:t('В пути','In transit'),sync:t('Догоняет историю','Catching up'),
  delivered:t('Доставлено','Delivered'),read:t('Прочитано','Read'),duplicate:t('Повтор · без новой записи','Duplicate · same record')
};
function connect(d){
  if(open(d)||sockets[d]?.readyState===WebSocket.CONNECTING)return;
  const ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/ws/'+room+'/'+d+'?gateways='+activeGW+'&shards='+activeShards);
  sockets[d]=ws;
  ws.onmessage=e=>{
    if(sockets[d]!==ws)return;
    const p=JSON.parse(e.data);
    if(p.kind==='message'){
      emit(d,{kind:'delivered',chat:p.chat,seq:p.seq});
    }else receive(p);
  };
  ws.onclose=()=>{
    if(sockets[d]!==ws)return;
    delete sockets[d];
    if(d==='alice'){
      online=[];
      say(t('Соединение Алисы закрыто. Сбросьте стенд для нового опыта.','Alice disconnected. Reset to start again.'));
    }
    draw();
  };
}
function receive(p){
  if(p.kind==='presence'){
    nodes=p.nodes; online=p.online;
    draw();return;
  }
  if(p.kind==='limit'){
    say(t('В опыте уже 100 сообщений. Сбросьте стенд.','100 messages reached. Reset the lab.'));
    pending.clear();draw();return;
  }
  const id=key(p);
  if(p.kind==='stored'){
    const sent=pending.get(p.cid);
    if(sent)pending.delete(sent.cid);
    current={...p,sent,events:[{kind:'send'},p],state:{}};
    counts=p.counts;
    messages.set(id,current);
    $('messages').add(new Option(chats[p.chat]+' · #'+p.seq+' · '+p.body,id));
    $('messages').value=id;
    if(!p.members.includes(device))device=p.members[0];
    stop();
    say('');
  }else{
    const m=messages.get(id);
    if(!m)return;
    if(p.device)m.state[p.device]=p.kind;
    if(p.routes!==undefined)routes=p.routes;
    m.events.push(p);
    if(p.kind==='duplicate')say(t('Повтор принят. Сервер вернул прежний номер #','Same client ID. Server returned the existing #')+p.seq+t(' без второй записи.',' without a new write.'));
  }
  const entry=document.createElement('li');
  entry.textContent=chats[p.chat]+' #'+p.seq+' · '+p.kind+(p.device?' · '+label(p.device):'');
  $('log').prepend(entry);
  if($('log').children.length>80)$('log').lastChild.remove();
  draw();
  // Slow down the trace for a single send. Actual receipts remain live below it.
  if(p.kind==='sync'&&p.device===device&&current===messages.get(id)&&!paused){
    stop();step=history.length-1;play();
  }
  if(p.kind==='stored'&&mode!=='engineering'){
    step=0;play();
  }
}
function publish(chat,body){
  if(!open('alice')||!body.trim())return;
  const packet={kind:'send',chat,body:body.trim(),cid:uid()};
  pending.set(packet.cid,packet);
  emit('alice',packet);
}
$('composer').onsubmit=e=>{e.preventDefault();publish($('chat').value,$('body').value)};
$('retry').onclick=()=>{if(current?.sent)emit('alice',current.sent)};
$('messages').onchange=()=>{
  current=messages.get($('messages').value);
  device=current.members.includes(device)?device:current.members[0];
  stop();say('');draw();
};
function toggle(d){
  if(open(d))sockets[d].close();
  else connect(d);
}
function read(d){
  if(current?.state[d]==='delivered') emit(d,{kind:'read',chat:current.chat,seq:current.seq});
}
for(const d of receivers){
  const card=document.createElement('div');
  card.className='device';
  card.innerHTML='<button></button><p></p><div class="row"><button></button><button></button></div>';
  const [pick,flip,seen]=card.querySelectorAll('button');
  pick.id='pick-'+d; flip.id='toggle-'+d; seen.id='read-'+d;
  pick.textContent=label(d);seen.textContent=t('Прочитать','Read');
  pick.onclick=()=>{device=d;stop();draw()};
  flip.onclick=()=>toggle(d);seen.onclick=()=>read(d);
  $('devices').append(card);
  cards[d]={card,pick,flip,seen};
}
function updateDevices(){
  for(const d of receivers){
    const {card,pick,flip,seen}=cards[d], on=online.includes(d), state=current?.state[d];
    const member=current?.members.includes(d);
    const result=current&&!member?t('вне чата','outside chat'):status[state];
    card.classList.toggle('selected',d===device);
    pick.setAttribute('aria-pressed',device===d);
    pick.disabled=!!current&&!member;
    flip.textContent=on?t('Отключить','Disconnect'):t('Подключить','Connect');
    for(const button of [flip,seen])button.setAttribute('aria-label',button.textContent+' · '+label(d));
    flip.disabled=!open('alice')||!!sockets[d]!==on;
    seen.disabled=!on||state!=='delivered';
    const connection=state==='offline'?null:on?t('в сети','online'):t('офлайн','offline');
    card.querySelector('p').textContent=[gateway(d),connection,result].filter(Boolean).join(' · ');
  }
}
const edges=[['sender','origin'],['origin','store'],['origin','target'],['target','recipient'],['store','target']];
function arrows(active,bad){
  const svg=$('arrows'),box=svg.getBoundingClientRect();
  const color=bad?'#ffd08b':'#68e7d0';
  function line([a,b],on){
    const r=$(a).getBoundingClientRect(),s=$(b).getBoundingClientRect();
    const x=r.x+r.width/2-box.x,y=r.y+r.height/2-box.y;
    const dx=s.x+s.width/2-box.x-x,dy=s.y+s.height/2-box.y-y;
    const f=rect=>0.5/Math.max(Math.abs(dx)/rect.width,Math.abs(dy)/rect.height);
    const path='M'+(x+f(r)*dx)+' '+(y+f(r)*dy)+'L'+(x+(1-f(s))*dx)+' '+(y+(1-f(s))*dy);
    const dot=on&&timer&&!matchMedia('(prefers-reduced-motion:reduce)').matches;
    return '<path d="'+path+'" stroke="'+(on?color:'#557794')+'" stroke-width="'+(on?3:1.5)+'" '+(on?'marker-end="url(#head)"':'stroke-dasharray="4 4"')+'/>'+
      (dot?'<circle r="4" fill="'+color+'"><animateMotion dur=".95s" repeatCount="indefinite" path="'+path+'"/></circle>':'');
  }
  svg.innerHTML='<defs><marker id="head" markerWidth="4" markerHeight="4" refX="4" refY="2" orient="auto"><path fill="'+color+'" d="M0 0L4 2L0 4Z"/></marker></defs>'+
    edges.map(pair=>line(pair,false)).join('')+active.map(pair=>line(pair,true)).join('');
}
function scene(){
  const {kind}=history[step]||{kind:'intro'};
  $('legend').title=timer?t('Замедленный повтор','Slow replay'):'';
  const local=nodes[device]===nodes.alice;
  const destination=label(device);
  const descriptions={
    intro:t('Отправьте сообщение. Выберите устройство ниже, чтобы проследить его путь.','Send a message, then select a device below to follow its path.'),
    send:t('Алиса отправила сообщение по WebSocket на свой шлюз. Подтверждения пока нет.','Alice sent a message over WebSocket to her gateway. No acknowledgement yet.'),
    stored:t('Шард сохранил одну запись и присвоил номер внутри чата. Доставка ещё не подтверждена.','One record committed with a sequence number for this chat. Delivery is still unconfirmed.'),
    route:local?t('Получатель на том же шлюзе. Сообщение отправляется через его WebSocket.','Same gateway. The message goes through the recipient’s WebSocket.'):t('Маршрутизатор нашёл другой шлюз по устройству и передал ему сообщение для доставки.','The directory located the device on another gateway and routed the message there.'),
    offline:t('Устройство отключено. Живого соединения нет. Запись ждёт в истории чата.','No active socket for this device. The message waits in chat history.'),
    sync:t('После подключения шлюз прочитал из истории сообщения без подтверждения этого устройства.','On reconnect the gateway fetched messages this device had not acknowledged.'),
    delivered:t('Устройство подтвердило получение. Открывал ли человек чат, пока неизвестно.','The device acknowledged delivery. We do not yet know whether the person opened the chat.'),
    read:t('Пользователь открыл сообщение. Отдельное подтверждение прочтения вернулось Алисе.','The user opened the message. A separate read receipt returned to Alice.'),
    duplicate:t('Алиса повторила отправку с тем же ключом. Сервер вернул старый номер без новой записи.','Alice reused the client ID. The server returned the previous sequence without another write.')
  };
  const flow={
    intro:[],send:[edges[0]],stored:[edges[1]],route:[edges[2],edges[3]],offline:[edges[2]],
    sync:[edges[4],edges[3]],duplicate:[edges[0],edges[1]],
    delivered:[['recipient','target'],['target','origin'],['origin','sender']],
    read:[['recipient','target'],['target','origin'],['origin','sender']]
  }[kind];
  const until=history.slice(0,step+1);
  const state=until.filter(e=>e.device===device).at(-1)?.kind;
  function node(id,name,sub,off=false){
    const el=$(id);
    el.firstChild.textContent=name;
    el.lastChild.textContent=sub;
    el.className='node'+(flow.some(([a,b])=>a===id||b===id)?' active':'')+(off?' off':'');
  }
  node('sender',names.alice,kind==='read'||kind==='delivered'?status[kind]:'WebSocket');
  node('origin',gateway('alice'),t('Отправитель','Sender'));
  node('store',current&&step>0?t('Шард ','Shard ')+current.shard:'SQLite',current&&step>0?t('Запись #','Stored #')+current.seq:t('История','History'));
  node('target',state==='offline'?t('Нет связи','No route'):gateway(device),state==='offline'?t('Офлайн','Offline'):local?t('Тот же узел','Same node'):t('Другой узел','Remote node'),state==='offline');
  node('recipient',names[device],status[state]||t('Ожидание','Waiting'),state==='offline');
  $('legend').textContent=current?destination+' · #'+current.seq+(timer?t(' · повтор',' · replay'):''):t('По одному сокету на устройство','One socket per device');
  $('event').textContent=descriptions[kind];
  $('position').max=Math.max(0,history.length-1);
  $('position').value=step;
  $('position').setAttribute('aria-valuetext',descriptions[kind]);
  $('position').disabled=!current;
  $('step').textContent=current?(step+1)+' / '+history.length:'—';
  $('replay').disabled=!current;
  $('replay').textContent=timer?t('Ⅱ Пауза','Ⅱ Pause'):step>0&&step===history.length-1?t('↻ Весь путь','↻ Replay'):t('▶ Пуск','▶ Play');
  arrows(flow,state==='offline');
}
let paused=false;
function stop(){
  paused=false;
  clearInterval(timer);timer=null;
}
function play(){
  stop();
  timer=setInterval(()=>{
    step=Math.min(step+1,history.length-1);
    if(step===history.length-1)stop();
    scene();
  },1750);
  scene();
}
$('replay').onclick=()=>{
  if(timer){stop();paused=true;scene();return}
  if(step===history.length-1)step=0;
  play();
};
$('position').oninput=()=>{stop();paused=true;step=+$('position').value;scene()};
function distribution(){
  $('load').replaceChildren();
  counts.forEach((n,i)=>{
    const row=document.createElement('div'),meter=document.createElement('meter');
    meter.max=Math.max(...counts,1);meter.value=n;
    row.append(t('Шард ','Shard ')+(i+1),meter,String(n));
    $('load').append(row);
  });
  $('distribution').textContent=Object.keys(chats).map((k,i)=>chats[k]+' → S'+(1+i%activeShards)).join(' · ');
}
for(const [id,mixed] of [['hot',false],['mixed',true]])$(id).onclick=()=>{
  for(let i=0;i<9;i++)publish(Object.keys(chats)[mixed?i%3:0],t('Сообщение ','Message ')+(i+1));
};
const steps=[
  [t('Почему два устройства получают одно сообщение?','Why do two devices get one message?'),t('Отключите телефон Бориса. Ноутбук останется в сети.','Disconnect Boris’s phone. His laptop stays online.'),t('Отключить телефон','Disconnect phone')],
  [t('Что произойдёт в группе?','What happens in a group?'),t('Отправьте сообщение Борису и Вере. Сравните статусы трёх устройств.','Send to Boris and Vera. Compare the three device receipts.'),t('Отправить группе','Send to group')],
  [t('Телефон пропустил доставку','The phone missed the push'),t('Сервер хранит запись, пока телефон отключён. Подключите его и посмотрите, откуда придёт сообщение.','The server has the record. Reconnect the phone to see where the message comes from.'),t('Подключить телефон','Reconnect phone')],
  [t('Доставлено. А прочитано?','Delivered. Is it read?'),t('Откройте сообщение на телефоне. Сравните подтверждения телефона и ноутбука.','Open the message on the phone. Compare receipts on both devices.'),t('Прочитать на телефоне','Read on phone')],
  [t('Появится ли дубль?','Will there be a duplicate?'),t('Повторите запрос с тем же ключом. Проверьте номер записи и счётчик сообщений.','Retry with the same client ID. Check the sequence number and record count.'),t('Повторить запрос','Retry request')],
  [t('Одна запись, три подтверждения доставки','One record, three delivery receipts'),t('В инженерном режиме сравните один горячий чат с тремя разными чатами.','Open Engineering and compare one hot chat with three different chats.'),t('К распределению нагрузки','Explore sharding')]
];
function lesson(){
  const [title,text,button]=steps[guide];
  $('question').textContent=(guide+1)+' / '+steps.length+' · '+title;
  $('hint').textContent=text;
  $('action').textContent=button;
  $('action').disabled=!open('alice') || [
    online.length!==4,online.includes('phone')||online.length!==3,
    current?.state.phone!=='offline'||current?.state.laptop!=='delivered'||current?.state.vera!=='delivered',
    current?.state.phone!=='delivered',current?.state.phone!=='read',current?.events.at(-1).kind!=='duplicate'
  ][guide];
}
$('action').onclick=()=>{
  window.speechSynthesis?.cancel();
  device='phone';
  if(guide===5){setMode('engineering');$('scale').scrollIntoView({block:'start'});return}
  stop();
  const stage=guide++;
  if(stage===0||stage===2)toggle('phone');
  if(stage===1)publish('group',t('Встречаемся в шесть?','Meet at six?'));
  if(stage===3)read('phone');
  if(stage===4)$('retry').click();
  draw();
};
$('voice').hidden=!window.speechSynthesis;
$('voice').onclick=()=>{
  speechSynthesis.cancel();
  const phrase=new SpeechSynthesisUtterance(steps[guide].slice(0,2).join('. '));
  phrase.lang=t('ru-RU','en-US');
  phrase.onerror=e=>{if(!['canceled','interrupted'].includes(e.error))say(t('Голос недоступен. Текст шага остаётся на экране.','Voice unavailable. The step is available as text.'))};
  speechSynthesis.speak(phrase);
};
function draw(follow=true){
  $('selects').hidden=mode==='story'||!current;
  history=current?current.events.filter(p=>!p.device||p.device===device):[];
  if(follow&&!timer&&!paused)step=Math.max(0,history.length-1);
  step=Math.max(0,Math.min(step,history.length-1));
  $('connected').textContent='WebSocket · '+online.length+' / 4';
  $('count').textContent=t('Записей · ','Records · ')+messages.size;
  $('forward').textContent=t('Между шлюзами · ','Cross-gateway sends · ')+routes;
  $('send').disabled=$('mixed').disabled=$('hot').disabled=!open('alice')||Object.keys(sockets).length!==online.length;
  $('retry').disabled=!current||!open('alice');
  $('messages').disabled=!current;
  updateDevices();lesson();distribution();scene();
}
function setMode(next){
  window.speechSynthesis?.cancel();
  mode=next;
  for(const m of ['story','analysis','engineering'])$(m).setAttribute('aria-pressed',m===mode);
  $('lesson').hidden=mode!=='story';
  $('composer').hidden=mode==='story';
  $('scale').hidden=mode!=='engineering';
  for(const {card} of Object.values(cards)) card.lastChild.hidden=mode==='story';
  if(mode==='story'){
    guide=0;device='phone';
    for(const d of receivers)if(!open(d))connect(d);
  }
  stop();draw();
}
function reset(){
  for(const [d,ws] of Object.entries(sockets)){delete sockets[d];ws.close()}
  $('log').replaceChildren();$('messages').replaceChildren();
  messages.clear();pending.clear();
  counts=Array(activeShards).fill(0);nodes={};online=[];routes=0;current=null;device='phone';
  room=uid();say('');
  for(const d of Object.keys(names))connect(d);
  setMode(mode);
}
for(const id of ['story','analysis','engineering']) $(id).onclick=()=>{if(id!==mode)setMode(id)};
$('reset').onclick=()=>{if(!current||confirm(t('Очистить историю этого опыта?','Clear this session history?')))reset()};
$('apply').onclick=()=>{
  if(current&&!confirm(t('Начать с пустой историей и новыми настройками?','Start with an empty history and the new settings?')))return;
  activeGW=+$('gateways').value;
  activeShards=+$('shards').value;
  reset();
};
window.addEventListener('resize',scene);
reset();
