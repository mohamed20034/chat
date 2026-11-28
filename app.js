const $ = id => document.getElementById(id);
const CFG = 'openchat.supabase.config.v1', NAME = 'openchat.display-name.v1', ROOMS = 'openchat.private-rooms.v1';
let db, me, channel, room = 'public', keyText = null, locked = false, stream = null, muted = false;
const TURN_CREDENTIALS_ENDPOINT = 'https://chat-mohsenagar15-2099.vercel.app/api/turn-credentials';
let peers = new Map(), peerPromises = new Map(), seen = new Set(), voiceJoined = false, nick = (localStorage.getItem(NAME) || '').trim().slice(0,32), dmId = null, dmPeer = null, attRoom = false;
if (nick === 'Guest') nick = '';
let toastTimer;
let audioContext=null,audioUnlocked=false;
let previousVoiceUsers=new Set(),voicePresenceReady=false;
const voiceAnalyzers=new Map(),speakingUsers=new Set();let speakingRaf=0;
function unlockUiAudio(){const AudioCtx=window.AudioContext||window.webkitAudioContext;if(!AudioCtx)return;if(!audioContext)audioContext=new AudioCtx();if(audioContext.state==='suspended')audioContext.resume().then(()=>audioUnlocked=true).catch(()=>{});else audioUnlocked=true}
document.addEventListener('pointerdown',unlockUiAudio,{capture:true});
document.addEventListener('keydown',unlockUiAudio,{capture:true});
function playUiSound(kind){
  const AudioCtx=window.AudioContext||window.webkitAudioContext;if(!AudioCtx)return;
  if(!audioContext)audioContext=new AudioCtx();
  const play=()=>{if(audioContext.state!=='running')return;audioUnlocked=true;const sounds={message:[[740,0,.09],[980,.105,.11]],join:[[620,0,.12],[880,.12,.16]],leave:[[780,0,.12],[520,.12,.17]]};(sounds[kind]||sounds.message).forEach(([frequency,delay,duration])=>{const osc=audioContext.createOscillator(),gain=audioContext.createGain(),start=audioContext.currentTime+delay;osc.type='sine';osc.frequency.setValueAtTime(frequency,start);gain.gain.setValueAtTime(.0001,start);gain.gain.exponentialRampToValueAtTime(.12,start+.012);gain.gain.exponentialRampToValueAtTime(.0001,start+duration);osc.connect(gain);gain.connect(audioContext.destination);osc.start(start);osc.stop(start+duration+.02)})};
  if(audioContext.state==='running'){play();return}
  audioContext.resume().then(()=>{audioUnlocked=true;play()}).catch(()=>{});
}
function setVoiceConnection(state){const el=$('voiceConnectionState');if(!el)return;el.textContent=state==='connected'?'Connected':state==='connecting'?'Connecting':'Disconnected';el.className='voice-connection '+state}
function updateVoiceConnectionState(){if(!stream){setVoiceConnection('disconnected');return}setVoiceConnection(voiceJoined?'connected':'connecting')}
function toastMsg(s){ $('toast').textContent=s; $('toast').classList.add('show'); clearTimeout(toastTimer); toastTimer=setTimeout(()=>$('toast').classList.remove('show'),3000); }
function config(){try{const saved=JSON.parse(localStorage.getItem(CFG)||'{}');return {url:saved.url||'https://hsoedbmcnbpzednlsbpm.supabase.co',anonKey:saved.anonKey||'sb_publishable_0_J5tX9-lUXTXbVFTcUDgw_IFoaTJfw'}}catch{return {url:'https://hsoedbmcnbpzednlsbpm.supabase.co',anonKey:'sb_publishable_0_J5tX9-lUXTXbVFTcUDgw_IFoaTJfw'}}}
function cleanUrl(s){return String(s||'').trim().replace(/\/+$/,'')}
function updateProfile(){ $('myName').textContent=nick; $('myAvatar').textContent=nick[0].toUpperCase();if(me&&me.id)$('myAvatar').dataset.voiceUser=me.id; }
function bytes64(a){let b='';a.forEach(x=>b+=String.fromCharCode(x));return btoa(b).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')}
function from64(s){s=s.replace(/-/g,'+').replace(/_/g,'/');s+='='.repeat((4-s.length%4)%4);return Uint8Array.from(atob(s),c=>c.charCodeAt(0))}
function token(n){return bytes64(crypto.getRandomValues(new Uint8Array(n)))}
async function topic(id,k){return bytes64(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('openchat-topic-v1:'+id+':'+k))))}
async function cryptoKey(){const a=from64(keyText);if(a.length!==32)throw Error('Invalid room key');return crypto.subtle.importKey('raw',a,'AES-GCM',false,['encrypt','decrypt'])}
async function encrypt(s){const iv=crypto.getRandomValues(new Uint8Array(12)),k=await cryptoKey(),v=await crypto.subtle.encrypt({name:'AES-GCM',iv},k,new TextEncoder().encode(s));return 'enc:v1:'+bytes64(iv)+'.'+bytes64(new Uint8Array(v))}
async function decrypt(s){try{const p=s.slice(7).split('.'),k=await cryptoKey();return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:from64(p[0])},k,from64(p[1])))}catch{return '🔒 Cannot decrypt — open the full private invite link.'}}
function savedRooms(){try{return JSON.parse(localStorage.getItem(ROOMS)||'[]')}catch{return []}}
function remember(id,k){let a=savedRooms().filter(x=>x.id!==id);a.unshift({id,key:k,label:'Private room '+(a.length+1)});localStorage.setItem(ROOMS,JSON.stringify(a.slice(0,12)));renderRooms()}
function renderRooms(){const host=$('privateEmpty');host.replaceChildren();const rooms=savedRooms();if(!rooms.length){host.textContent='Your invite-only rooms will appear here.';return}rooms.forEach((r,i)=>{const b=document.createElement('button');b.className='space-item private-nav-item'+(locked&&r.id===room?' active':'');const icon=document.createElement('span');icon.className='space-icon';icon.textContent='◆';const cp=document.createElement('span');cp.className='space-copy';const title=document.createElement('b');title.textContent=r.label||'Private room '+(i+1);const small=document.createElement('small');small.textContent='Invite-only';cp.append(title,small);b.append(icon,cp);b.onclick=()=>enterRoom(r.id,r.key,true);host.append(b)})}
function inviteLink(id,k){const u=new URL(location.href);u.search='?room='+encodeURIComponent(id);u.hash='key='+encodeURIComponent(k);return u.href}
function parseInvite(s){try{const u=new URL(s,location.origin),id=u.searchParams.get('room'),k=new URLSearchParams(u.hash.slice(1)).get('key');if(!id||!k||!/^[A-Za-z0-9_-]{20,80}$/.test(id)||!/^[A-Za-z0-9_-]{40,60}$/.test(k))return null;return {id,k}}catch{return null}}
function roomUI(){ $('roomTitle').textContent=attRoom?'ATT':(dmId?'Private chat · '+dmPeer.name:(locked?'Private room':'Public lounge'));$('roomSubtitle').textContent=attRoom?'Password-protected members-only room':(dmId?'Only you and '+dmPeer.name+' can see these messages':(locked?'Invite-only · encrypted messages':'A place for open conversations'));$('roomHash').textContent=attRoom?'A':(dmId?'✉':(locked?'◆':'#'));$('inviteBtn').hidden=!locked;$('messageInput').placeholder=attRoom?'Message ATT…':(dmId?'Message '+dmPeer.name+' privately…':(locked?'Message this private room…':'Message the public lounge…'));$('secureNote').textContent=attRoom?'ATT private room · authorized members only':(dmId?'Private conversation · visible only to both participants':(locked?'Invite-only encrypted room':'Public conversation'));$('publicRoomBtn').classList.toggle('active',!locked&&!dmId&&!attRoom);$('attRoomBtn').classList.toggle('active',attRoom)}
async function enterRoom(id,k,isPrivate){
  dmId=null;dmPeer=null;attRoom=false;await leaveVoice(false);if(channel){try{await db.removeChannel(channel)}catch(e){console.warn(e)}channel=null}
  room=id;keyText=k;locked=isPrivate;seen.clear();previousVoiceUsers=new Set();voicePresenceReady=false;$('messageList').replaceChildren();$('welcomeBlock').hidden=false;$('voicePeople').replaceChildren();$('onlineCount').textContent='Connecting…';roomUI();
  const topicName=isPrivate?'room:private:'+await topic(id,k):(id==='att'?'room:att':'room:public');
  channel=db.channel(topicName,{config:{broadcast:{self:false},presence:{key:me.id}}})
    .on('postgres_changes',{event:'INSERT',schema:'public',table:'chat_messages',filter:'room_id=eq.'+id},p=>{if(p.new.sender_id!==me?.id)playUiSound('message');add(p.new)})
    .on('presence',{event:'sync'},presence).on('presence',{event:'join'},presence).on('presence',{event:'leave'},presence)
    .on('broadcast',{event:'rtc-signal'},({payload})=>signal(payload));
  channel.subscribe(async status=>{if(status==='SUBSCRIBED'){await channel.track({user_id:me.id,name:nick,voice:false});$('voiceStatus').textContent='Join the room to talk live';await historyLoad();presence()}else if(status==='CHANNEL_ERROR'||status==='TIMED_OUT'){toastMsg('Realtime connection failed. Check Supabase settings.')}});
  if(isPrivate){remember(id,k);const u=new URL(location.href);u.search='?room='+encodeURIComponent(id);u.hash='key='+encodeURIComponent(k);history.replaceState({},'',u)}
  else{const u=new URL(location.href);u.searchParams.delete('room');u.hash='';history.replaceState({},'',u)}
}
async function historyLoad(){const query=dmId?db.from('dm_messages').select('*').eq('conversation_id',dmId):db.from('chat_messages').select('*').eq('room_id',room);const {data,error}=await query.order('created_at',{ascending:true}).limit(100);if(error){console.error(error);toastMsg('Could not load messages. Run supabase/schema.sql.');return}for(const m of data||[])await add(m);scrollDown()}
function scrollDown(){requestAnimationFrame(()=>$('messageArea').scrollTop=$('messageArea').scrollHeight)}
async function add(m){if(!m||seen.has(m.id))return;seen.add(m.id);const body=locked?await decrypt(m.body):m.body;const row=document.createElement('article');row.className='message'+(m.sender_id===me.id?' own':'');const av=document.createElement('div');av.className='message-avatar';av.textContent=(m.sender_name||'?')[0].toUpperCase();const c=document.createElement('div');c.className='message-content';const meta=document.createElement('div');meta.className='message-meta';const name=document.createElement('b');name.textContent=m.sender_name||'Guest';const time=document.createElement('time');const d=new Date(m.created_at||Date.now());time.dateTime=d.toISOString();time.textContent=d.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});const text=document.createElement('div');text.className='message-text';let media=null;try{const parsed=JSON.parse(body);if(parsed&&parsed.openChatMedia===1)media=parsed}catch{}if(media){try{const {data,error}=await db.storage.from('chat-media').createSignedUrl(media.path,3600);if(error)throw error;let blobUrl;if(media.encrypted){const res=await fetch(data.signedUrl);if(!res.ok)throw Error('Download failed');const cipher=await res.arrayBuffer();const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:from64(media.iv)},await cryptoKey(),cipher);blobUrl=URL.createObjectURL(new Blob([plain],{type:media.mime}))}else blobUrl=data.signedUrl;if(media.mime.startsWith('video/')){const v=document.createElement('video');v.src=blobUrl;v.controls=true;v.playsInline=true;v.preload='metadata';v.className='chat-media video-media';text.append(v)}else{const img=document.createElement('img');img.src=blobUrl;img.alt=media.name||'Shared image';img.loading='lazy';img.className='chat-media image-media';img.onclick=()=>window.open(blobUrl,'_blank','noopener');text.append(img)}const cap=document.createElement('div');cap.className='media-caption';cap.textContent=media.name||'Attachment';text.append(cap)}catch(err){console.error(err);text.textContent='Attachment unavailable: '+(err.message||'could not load media')}}else text.textContent=body;meta.append(name,time);c.append(meta,text);row.append(av,c);$('messageList').append(row);$('welcomeBlock').hidden=true;scrollDown()}
async function sendMessage(e){e.preventDefault();const input=$('messageInput'),plain=input.value.trim();if(!plain)return;if(!channel)return toastMsg('Chat is connecting. Try again.');input.disabled=true;try{const body=locked?await encrypt(plain):plain;const payload=dmId?{conversation_id:dmId,sender_id:me.id,sender_name:nick,body}:{room_id:room,sender_id:me.id,sender_name:nick,body};const {data,error}=await db.from(dmId?'dm_messages':'chat_messages').insert(payload).select().single();if(error)throw error;await add(data);input.value='';input.style.height='auto'}catch(err){console.error(err);toastMsg('Could not send: '+(err.message||'connection error'))}finally{input.disabled=false;input.focus()}}
async function sendMedia(file){if(!file)return;const allowed=['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','video/quicktime'].includes(file.type);if(!allowed)return toastMsg('Choose an image, GIF, MP4, WebM or MOV file.');const limit=file.type.startsWith('video/')?25*1024*1024:12*1024*1024;if(file.size>limit)return toastMsg(file.type.startsWith('video/')?'Video limit is 25 MB.':'Image/GIF limit is 12 MB.');if(!channel)return toastMsg('Chat is connecting. Try again.');$('attachBtn').disabled=true;toastMsg('Uploading attachment…');try{const ext=(file.name.split('.').pop()||'bin').replace(/[^a-z0-9]/gi,'').toLowerCase()||'bin';const id=token(16);let path,uploadBlob=file,iv=null,encrypted=false;if(dmId)path='dm/'+dmId+'/'+id+'.'+ext;else if(attRoom)path='room/att/'+id+'.'+ext;else if(locked){path='room/'+room+'/'+id+'.'+ext;const nonce=crypto.getRandomValues(new Uint8Array(12));const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce},await cryptoKey(),await file.arrayBuffer());uploadBlob=new Blob([cipher],{type:'application/octet-stream'});iv=bytes64(nonce);encrypted=true}else path='public/'+id+'.'+ext;const {error:upErr}=await db.storage.from('chat-media').upload(path,uploadBlob,{contentType:encrypted?'application/octet-stream':file.type,upsert:false});if(upErr)throw upErr;const body=JSON.stringify({openChatMedia:1,path,mime:file.type,name:file.name,size:file.size,encrypted,iv});const payload=dmId?{conversation_id:dmId,sender_id:me.id,sender_name:nick,body}:{room_id:room,sender_id:me.id,sender_name:nick,body:locked?await encrypt(body):body};const {data,error}=await db.from(dmId?'dm_messages':'chat_messages').insert(payload).select().single();if(error)throw error;await add(data);toastMsg('Attachment sent.')}catch(err){console.error(err);toastMsg('Could not send attachment: '+(err.message||'upload failed'))}finally{$('attachBtn').disabled=false;$('mediaInput').value=''}}
function presence(){
  if(!channel)return;
  const list=Object.values(channel.presenceState()).flat(),users=new Map();
  list.forEach(x=>{if(x.user_id)users.set(x.user_id,x)});
  $('onlineCount').textContent=users.size+' online';
  const talking=[...users.values()].filter(x=>x.voice),current=new Set(talking.map(x=>x.user_id));
  if(voicePresenceReady){for(const id of current)if(!previousVoiceUsers.has(id)&&id!==me?.id)playUiSound('join');for(const id of previousVoiceUsers)if(!current.has(id)&&id!==me?.id)playUiSound('leave')}else voicePresenceReady=true;
  previousVoiceUsers=current;
  $('voicePeople').replaceChildren();
  talking.slice(0,5).forEach(x=>{const b=document.createElement('span');b.className='mini-avatar';b.dataset.voiceUser=x.user_id;b.title=x.name||'Guest';b.textContent=(x.name||'?')[0].toUpperCase();b.classList.toggle('speaking',speakingUsers.has(x.user_id));$('voicePeople').append(b)});
  $('voiceStatus').textContent=stream?talking.length+' people in voice':(talking.length?talking.length+' in voice · join to talk':'Join the room to talk live');
  updateVoiceConnectionState();if(stream)setTimeout(syncPeers,100);
}
async function openDM(peer){const pair=[me.id,peer.user_id].sort();let {data,error}=await db.from('dm_conversations').insert({user1:pair[0],user2:pair[1]}).select().single();if(error?.code==='23505'){const q=await db.from('dm_conversations').select('id').eq('user1',pair[0]).eq('user2',pair[1]).single();data=q.data;error=q.error}if(error||!data)throw error||Error('Could not open private chat');await leaveVoice(false);if(channel){await db.removeChannel(channel);channel=null}dmId=data.id;dmPeer=peer;room='dm:'+data.id;keyText=null;locked=false;seen.clear();$('messageList').replaceChildren();$('welcomeBlock').hidden=false;roomUI();channel=db.channel('dm:'+data.id).on('postgres_changes',{event:'INSERT',schema:'public',table:'dm_messages',filter:'conversation_id=eq.'+data.id},p=>{if(p.new.sender_id!==me?.id)playUiSound('message');add(p.new)}).subscribe(async status=>{if(status==='SUBSCRIBED'){await historyLoad();$('onlineCount').textContent='Private chat';}else if(status==='CHANNEL_ERROR'||status==='TIMED_OUT')toastMsg('Private chat connection failed.')});$('peopleModal').close()}
function showPeople(){const host=$('peopleList');host.replaceChildren();const users=new Map();flatten().forEach(x=>{if(x.user_id&&x.user_id!==me.id)users.set(x.user_id,x)});if(!users.size){host.textContent='No other people are online in the public lounge yet. Ask someone to open the chat.';return}users.forEach(x=>{const b=document.createElement('button');b.type='button';b.className='person-row';const n=document.createElement('b');n.textContent=x.name||'Guest';const sub=document.createElement('small');sub.textContent='Online · Start private chat';b.append(n,sub);b.onclick=()=>openDM(x).catch(e=>toastMsg('Could not open private chat: '+e.message));host.append(b)})}
async function openATT(){const {data,error}=await db.rpc('has_att_access');if(error){toastMsg('ATT access check failed. Run the updated Supabase SQL.');return}if(data===true){await enterATTRoom();return}$('attPassword').value='';$('attPasswordError').textContent='';$('attPasswordModal').showModal();$('attPassword').focus()}
async function enterATTRoom(){dmId=null;dmPeer=null;attRoom=true;await leaveVoice(false);if(channel){try{await db.removeChannel(channel)}catch(e){console.warn(e)}channel=null}room='att';keyText=null;locked=false;seen.clear();previousVoiceUsers=new Set();voicePresenceReady=false;$('messageList').replaceChildren();$('welcomeBlock').hidden=true;$('voicePeople').replaceChildren();$('onlineCount').textContent='Connecting…';roomUI();channel=db.channel('room:att',{config:{broadcast:{self:false},presence:{key:me.id}}}).on('postgres_changes',{event:'INSERT',schema:'public',table:'chat_messages',filter:'room_id=eq.att'},p=>{if(p.new.sender_id!==me?.id)playUiSound('message');add(p.new)}).on('presence',{event:'sync'},presence).on('presence',{event:'join'},presence).on('presence',{event:'leave'},presence).on('broadcast',{event:'rtc-signal'},({payload})=>signal(payload));channel.subscribe(async status=>{if(status==='SUBSCRIBED'){await channel.track({user_id:me.id,name:nick,voice:false});$('voiceStatus').textContent='Join the room to talk live';await historyLoad();presence()}else if(status==='CHANNEL_ERROR'||status==='TIMED_OUT')toastMsg('ATT connection failed. Check membership and SQL policies.')});const u=new URL(location.href);u.search='';u.hash='';history.replaceState({},'',u)}
async function submitATTPassword(e){e.preventDefault();const b=$('attPasswordSubmit');b.disabled=true;$('attPasswordError').textContent='Checking password…';try{const {data,error}=await db.rpc('join_att_room',{p_password:$('attPassword').value});if(error)throw error;if(data!==true){$('attPasswordError').textContent='Incorrect password. Try again.';return}$('attPasswordModal').close();await enterATTRoom()}catch(err){console.error('ATT password verification failed:',err);const detail=err?.message||err?.details||err?.hint||'Unknown Supabase error';$('attPasswordError').textContent='Verification error: '+detail;$('attPasswordError').title=detail}finally{b.disabled=false}}
async function createRoom(){const id=token(18),k=token(32);await enterRoom(id,k,true);try{await navigator.clipboard.writeText(inviteLink(id,k));toastMsg('Private invite copied. Share it only with trusted people.')}catch{toastMsg('Private room created. Tap Invite to copy its link.')}}
async function copyInvite(){if(!locked)return;try{await navigator.clipboard.writeText(inviteLink(room,keyText));toastMsg('Private invite link copied.')}catch{toastMsg('Clipboard unavailable. Copy the full address-bar link.')}}
async function joinFromInput(e){e.preventDefault();const parsed=parseInvite($('inviteInput').value);if(!parsed){$('joinError').textContent='Paste the complete invite link, including #key=…';return}$('joinError').textContent='';$('joinModal').close();$('inviteInput').value='';await enterRoom(parsed.id,parsed.k,true)}
function flatten(){return channel?Object.values(channel.presenceState()).flat():[]}

function watchSpeaking(id,mediaStream){
  stopWatchingSpeaking(id);
  if(!audioContext||!mediaStream||!mediaStream.getAudioTracks().length)return;
  try{
    const analyser=audioContext.createAnalyser();analyser.fftSize=512;analyser.smoothingTimeConstant=.72;
    const source=audioContext.createMediaStreamSource(mediaStream);source.connect(analyser);
    voiceAnalyzers.set(id,{analyser:analyser,source:source,data:new Uint8Array(analyser.fftSize),level:0,aboveSince:0,belowSince:0,active:false});
    if(!speakingRaf)monitorSpeaking();
  }catch(err){console.warn('Voice activity detection unavailable:',err);}
}
function stopWatchingSpeaking(id){
  const item=voiceAnalyzers.get(id);
  if(item){try{item.source.disconnect();item.analyser.disconnect();}catch(err){}voiceAnalyzers.delete(id);}
  if(speakingUsers.delete(id))refreshSpeakingIndicators();
}
function refreshSpeakingIndicators(){
  document.querySelectorAll('[data-voice-user]').forEach(el=>el.classList.toggle('speaking',speakingUsers.has(el.dataset.voiceUser)));
}
function monitorSpeaking(){
  let changed=false;
  const now=performance.now();
  for(const [id,item] of voiceAnalyzers){
    item.analyser.getByteTimeDomainData(item.data);
    let sum=0;
    for(const value of item.data){const sample=(value-128)/128;sum+=sample*sample;}
    const rms=Math.sqrt(sum/item.data.length);
    item.level=item.level*.78+rms*.22;
    if(!item.active){
      if(item.level>.028){
        if(!item.aboveSince)item.aboveSince=now;
        if(now-item.aboveSince>=120){
          item.active=true;item.belowSince=0;changed=true;speakingUsers.add(id);
        }
      }else item.aboveSince=0;
    }else{
      if(item.level<.016){
        if(!item.belowSince)item.belowSince=now;
        if(now-item.belowSince>=320){
          item.active=false;item.aboveSince=0;changed=true;speakingUsers.delete(id);
        }
      }else item.belowSince=0;
    }
  }
  if(changed)refreshSpeakingIndicators();
  if(voiceAnalyzers.size)speakingRaf=requestAnimationFrame(monitorSpeaking);
  else speakingRaf=0;
}

async function joinVoice(){
  if(stream||!channel)return;
  if(!navigator.mediaDevices?.getUserMedia)return toastMsg('Microphone requires HTTPS and a supported browser.');
  unlockUiAudio();$('joinVoiceBtn').disabled=true;setVoiceConnection('connecting');
  try{stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});muted=false;$('joinVoiceBtn').hidden=true;$('muteBtn').hidden=false;$('leaveVoiceBtn').hidden=false;$('muteBtn').textContent='Mute mic';await channel.track({user_id:me.id,name:nick,voice:true});voiceJoined=true;watchSpeaking(me.id,stream);playUiSound('join');setVoiceConnection('connected');presence();await syncPeers()}
  catch(e){console.error(e);voiceJoined=false;if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;toastMsg(e.name==='NotAllowedError'?'Allow microphone access in your browser.':'Could not start microphone: '+e.message);$('joinVoiceBtn').hidden=false;setVoiceConnection('disconnected')}
  finally{$('joinVoiceBtn').disabled=false}
}
async function getVoiceIceServers(){const {data:{session},error}=await db.auth.getSession();if(error)throw error;if(!session?.access_token)throw Error('Chat session expired. Refresh the page and try again.');const response=await fetch(TURN_CREDENTIALS_ENDPOINT,{method:'POST',headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},body:JSON.stringify({})});const data=await response.json().catch(()=>({}));if(!response.ok||!Array.isArray(data.iceServers)||!data.iceServers.length)throw Error(data.error||'Could not obtain TURN relay credentials.');return data.iceServers}
async function makePeer(id){if(peerPromises.has(id))return peerPromises.get(id);const existing=peers.get(id);if(existing?.pc)return existing.pc;if(!existing)peers.set(id,{pc:null,q:[]});const task=(async()=>{try{const iceServers=await getVoiceIceServers();if(!stream)throw Error('Microphone is no longer active.');const queued=peers.get(id)?.q||[];const pc=new RTCPeerConnection({iceServers});const entry={pc,q:queued,restarting:false};peers.set(id,entry);stream.getTracks().forEach(t=>pc.addTrack(t,stream));pc.onicecandidate=e=>{if(e.candidate)sendSignal(id,{type:'candidate',candidate:e.candidate})};pc.ontrack=e=>{let a=$('remote-'+id);if(!a){a=document.createElement('audio');a.id='remote-'+id;a.autoplay=true;a.playsInline=true;a.hidden=true;document.body.append(a)}a.srcObject=e.streams[0];watchSpeaking(id,e.streams[0]);a.play().catch(()=>toastMsg('Tap once to allow audio playback.'))};pc.oniceconnectionstatechange=()=>{if(['failed','disconnected'].includes(pc.iceConnectionState)&&!entry.restarting){entry.restarting=true;setTimeout(async()=>{if(peers.get(id)!==entry||!stream)return;try{const fresh=await getVoiceIceServers();pc.setConfiguration({...pc.getConfiguration(),iceServers:fresh});pc.restartIce()}catch(err){console.warn('ICE restart failed:',err);toastMsg('Voice relay reconnect failed. Check TURN service settings.')}finally{entry.restarting=false}},pc.iceConnectionState==='disconnected'?5000:0)}};pc.onconnectionstatechange=()=>{if(pc.connectionState==='closed')removePeer(id);updateVoiceConnectionState()};const iceStateHandler=pc.oniceconnectionstatechange;pc.oniceconnectionstatechange=()=>{iceStateHandler?.();updateVoiceConnectionState()};updateVoiceConnectionState();return pc}catch(err){if(!peers.get(id)?.pc)peers.delete(id);throw err}})();peerPromises.set(id,task);try{return await task}finally{peerPromises.delete(id)}}
function removePeer(id){const p=peers.get(id);if(p){p.pc?.close();peers.delete(id)}stopWatchingSpeaking(id);$('remote-'+id)?.remove();updateVoiceConnectionState()}
async function syncPeers(){if(!stream||!channel)return;const members=flatten().filter(x=>x.voice&&x.user_id&&x.user_id!==me.id),ids=new Set(members.map(x=>x.user_id));for(const id of [...peers.keys()])if(!ids.has(id))removePeer(id);for(const x of members){const id=x.user_id;if(me.id.localeCompare(id)<0&&!peers.get(id)?.pc&&!peerPromises.has(id)){try{const pc=await makePeer(id);const o=await pc.createOffer();await pc.setLocalDescription(o);await sendSignal(id,{type:'offer',description:pc.localDescription})}catch(e){console.error(e);toastMsg('Could not create voice connection: '+(e.message||'TURN setup failed'));removePeer(id)}}}}
async function sendSignal(to,s){if(channel)await channel.send({type:'broadcast',event:'rtc-signal',payload:{from:me.id,to,signal:s}})}
async function signal(payload){if(!payload||payload.to!==me?.id||!stream||!payload.from)return;const id=payload.from,s=payload.signal;try{let p=peers.get(id);if(s.type==='offer'){const pc=await makePeer(id);p=peers.get(id);await pc.setRemoteDescription(new RTCSessionDescription(s.description));for(const c of p.q.splice(0))await pc.addIceCandidate(new RTCIceCandidate(c));const a=await pc.createAnswer();await pc.setLocalDescription(a);await sendSignal(id,{type:'answer',description:pc.localDescription})}else if(s.type==='answer'&&p?.pc){await p.pc.setRemoteDescription(new RTCSessionDescription(s.description));for(const c of p.q.splice(0))await p.pc.addIceCandidate(new RTCIceCandidate(c))}else if(s.type==='candidate'){if(!p){peers.set(id,{pc:null,q:[s.candidate]})}else if(!p.pc?.remoteDescription)p.q.push(s.candidate);else await p.pc.addIceCandidate(new RTCIceCandidate(s.candidate))}}catch(e){console.error(e);toastMsg('Voice link failed: '+(e.message||'check TURN relay settings'))}}
async function leaveVoice(show=true){
  const wasInVoice=!!stream;voiceJoined=false;
  for(const id of [...peers.keys()])removePeer(id);
  for(const id of [...voiceAnalyzers.keys()])stopWatchingSpeaking(id);
  if(stream){stream.getTracks().forEach(t=>t.stop());stream=null}
  muted=false;$('joinVoiceBtn').hidden=false;$('muteBtn').hidden=true;$('leaveVoiceBtn').hidden=true;
  if(channel&&me)try{await channel.track({user_id:me.id,name:nick,voice:false})}catch{}
  if(wasInVoice)playUiSound('leave');
  if(show)toastMsg('You left voice.');
  $('voiceStatus').textContent='Join the room to talk live';setVoiceConnection('disconnected');
}
function mute(){if(!stream)return;muted=!muted;stream.getAudioTracks().forEach(t=>t.enabled=!muted);$('muteBtn').textContent=muted?'Unmute':'Mute mic';toastMsg(muted?'Microphone muted.':'Microphone unmuted.')}
async function rename(){const n=prompt('Choose a display name (up to 32 characters):',nick);if(n===null)return;const v=n.trim().replace(/[<>]/g,'').slice(0,32);if(!v)return toastMsg('Name cannot be empty.');nick=v;localStorage.setItem(NAME,nick);updateProfile();if(channel)await channel.track({user_id:me.id,name:nick,voice:!!stream});}
function settingsOpen(){const c=config();$('settingsUrl').value=c.url||'';$('settingsKey').value=c.anonKey||'';$('settingsError').textContent='';$('settingsModal').showModal()}
function saveSettings(e){e.preventDefault();const url=cleanUrl($('settingsUrl').value),anonKey=$('settingsKey').value.trim();if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)||anonKey.length<20){$('settingsError').textContent='Enter a valid Supabase project URL and public anon key.';return}localStorage.setItem(CFG,JSON.stringify({url,anonKey}));location.reload()}
async function startApp(){ $('setupScreen').hidden=true;$('appShell').hidden=false;updateProfile();renderRooms();const p=new URLSearchParams(location.search),id=p.get('room'),k=new URLSearchParams(location.hash.slice(1)).get('key');if(id&&k)await enterRoom(id,k,true);else if(id)$('joinModal').showModal();else await enterRoom('public',null,false)}
async function boot(c){$('setupError').textContent='';try{const url=cleanUrl(c.url),anonKey=String(c.anonKey||'').trim();if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)||anonKey.length<20)throw Error('Enter a valid Supabase URL and public anon / publishable key.');const {createClient}=await import('https://esm.sh/@supabase/supabase-js@2');db=createClient(url,anonKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});const {data:{session},error}=await db.auth.getSession();if(error)throw error;if(!session){const {error:e}=await db.auth.signInAnonymously();if(e)throw e}const {data,error:uerr}=await db.auth.getUser();if(uerr||!data.user)throw uerr||Error('Anonymous sign-in did not return a user.');me=data.user;localStorage.setItem(CFG,JSON.stringify({url,anonKey}));if(!nick){$('setupScreen').hidden=true;$('nameInput').value='';$('nameModal').showModal();$('nameForm').onsubmit=e=>{e.preventDefault();const v=$('nameInput').value.trim().replace(/[<>]/g,'').slice(0,32);if(!v){$('nameError').textContent='Enter a name to continue.';return}nick=v;localStorage.setItem(NAME,nick);$('nameModal').close();startApp()};return}await startApp()}catch(e){console.error(e);$('setupScreen').hidden=false;$('appShell').hidden=true;let m=e.message||String(e);if(/anonymous.*disabled|anonymous provider/i.test(m))m='Enable Anonymous Sign-Ins in Supabase → Authentication → Sign In / Providers.';else if(/failed to fetch|load failed/i.test(m))m='Cannot reach Supabase. Check the URL, network and browser extensions.';else if(/invalid api key|jwt/i.test(m))m='Invalid key. Use the public anon / publishable key, never service_role.';$('setupError').textContent=m}}
$('saveConfigBtn').onclick=()=>boot({url:$('supabaseUrl').value,anonKey:$('supabaseKey').value});
$('supabaseKey').onkeydown=e=>{if(e.key==='Enter')boot({url:$('supabaseUrl').value,anonKey:$('supabaseKey').value})};
$('messageForm').onsubmit=sendMessage;$('attachBtn').onclick=()=>$('mediaInput').click();$('mediaInput').onchange=e=>{const file=e.target.files?.[0];if(file)sendMedia(file)};
$('messageInput').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();$('messageForm').requestSubmit()}};
$('messageInput').oninput=e=>{e.target.style.height='auto';e.target.style.height=Math.min(e.target.scrollHeight,130)+'px'};
$('peopleBtn').onclick=()=>{$('peopleModal').showModal();showPeople()};$('publicRoomBtn').onclick=()=>enterRoom('public',null,false);$('attRoomBtn').onclick=openATT;$('attPasswordForm').onsubmit=submitATTPassword;$('createRoomBtn').onclick=createRoom;$('inviteBtn').onclick=copyInvite;
$('joinVoiceBtn').onclick=joinVoice;$('muteBtn').onclick=mute;$('leaveVoiceBtn').onclick=()=>leaveVoice(true);$('editNameBtn').onclick=rename;$('settingsBtn').onclick=settingsOpen;$('saveSettingsBtn').onclick=saveSettings;$('joinForm').onsubmit=joinFromInput;
const c=config();if(c.url&&c.anonKey)boot(c);else{$('setupScreen').hidden=false;$('appShell').hidden=true;}