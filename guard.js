'use strict';
const BASE=self.registration.scope, URL0=new URL(BASE), encoder=new TextEncoder();
const inScope=url=>url&&url.startsWith(BASE);
const now=()=>Date.now(),MAX=4*60*60*1000;
let active=null,restoring=null,epoch=0,revoked=false;
const openClients=async()=> (await self.clients.matchAll({type:'window'})).filter(c=>inScope(c.url));
const parts=new Map();
const asBytes=text=>encoder.encode(text);
const guards=new Set(['gate.js','guard.js','session.js','vault.bin','404.html']);
const headers={'Cache-Control':'private, no-store, max-age=0','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'};
const deny=(status=401)=>new Response(null,{status,headers});
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
async function buffer(path,cache='default'){
 const resp=await fetch(new URL(path,BASE),{mode:'same-origin',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache});
 if(!resp.ok)throw Error('resource');
 return new Uint8Array(await resp.arrayBuffer());
}
function unseal(key,src,tag){
 return crypto.subtle.decrypt({name:'AES-GCM',iv:src.subarray(0,12),additionalData:asBytes(tag),tagLength:128},key,src.subarray(12));
}
async function createSession(kek,until,raw){
 const blob=raw||await buffer('vault.bin','no-store');
 const gz=await unseal(kek,blob.subarray(16),'ct-portfolio-v1');
 const payload=await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
 const key=await crypto.subtle.importKey('raw',Uint8Array.from(atob(payload.data),v=>v.charCodeAt(0)),{name:'AES-GCM'},false,['decrypt']);
 return {kek,key,until,files:payload.files,ids:new Set()};
}
async function signIn(password,source){
 const current=epoch;
 const blob=await buffer('vault.bin','no-store');
 const base=await crypto.subtle.importKey('raw',asBytes(password),'PBKDF2',false,['deriveKey']);
 const kek=await crypto.subtle.deriveKey({name:'PBKDF2',salt:blob.slice(0,16),iterations:600000,hash:'SHA-256'},base,{name:'AES-GCM',length:256},false,['decrypt']);
 const session=await createSession(kek,now()+MAX,blob);
 if(current!==epoch)return {ok:false};
 session.ids.add(source.id);
 if(active)for(const id of active.ids)session.ids.add(id);
 active=session;revoked=false;
 return {ok:true};
}
function askClient(c){
 return new Promise(done=>{
  const ch=new MessageChannel(), finish=v=>{clearTimeout(timer);ch.port1.close();done(v)};
  const timer=setTimeout(()=>finish(null),650);
  ch.port1.onmessage=e=>finish(e.data);
  try{c.postMessage({op:'resume'},[ch.port2])}catch{finish(null)}
 });
}
async function restore(){
 const gen=epoch;
 const tabs=await openClients();
 if(!tabs.length)return null;
 const responses=await Promise.all(tabs.map(askClient));
 const candidates=responses.filter(o=>o?.until>now()&&o.kek instanceof CryptoKey);
 if(!candidates.length||gen!==epoch)return null;
 const {kek,until}=candidates[0];
 const next=await createSession(kek,Math.min(until,now()+MAX));
 responses.forEach((v,i)=>{if(v?.until>now()&&v.kek)next.ids.add(tabs[i].id)});
 if(gen!==epoch)return null;
 if(!active)active=next;return active;
}
async function authorization(){
 if(active?.until>now())return active;
 if(active)await lockAll();
 if(revoked)return null;
 if(!restoring)restoring=restore().catch(()=>null).finally(()=>{restoring=null});
 return restoring;
}
async function lockAll(){
 epoch++;active=null;revoked=true;parts.clear();
 const tabs=await openClients();
 await Promise.all(tabs.map(async client=>{
  const file=new URL(client.url).pathname;
  if(file.endsWith('/')||file.endsWith('.html'))client.postMessage({op:'revoke'});
  else if(client.frameType==='top-level')await client.navigate(BASE+'404.html').catch(()=>{});
 }));
}
self.addEventListener('message',event=>{
 const client=event.source,port=event.ports[0];
 if(!inScope(client?.url)||client.type!=='window'||event.origin!==URL0.origin)return;
 const reply=m=>{if(port)port.postMessage(m)};
 const job=async()=>{
  const v=event.data||{};
  if(v.op==='lock'){await lockAll();reply({ok:true});return}
  if(v.op==='open'&&typeof v.pass==='string'&&v.pass.length<=128){
   try{reply(await signIn(v.pass,client))}catch(e){reply({ok:false,wrong:e.name==='OperationError'})}
   return;
  }
  if(v.op==='attach'){
   const auth=await authorization();
   if(auth?.ids.has(client.id))reply({ok:true,kek:auth.kek,until:auth.until});
   else reply({ok:false});
  }
 };
 event.waitUntil(job().catch(()=>reply({ok:false})));
});
async function asset(session,id){
 if(session!==active||session.until<=now())throw Error('locked');
 const url='vault/'+id.slice(0,2)+'/'+id+'.bin';
 if(!parts.has(id)){
  const job=(async()=>{
   for(let i=0;i<3;i++){
    try{
     const encoded=await buffer(url,i?'reload':'default');
     const data=await unseal(session.key,encoded,id);
     if(session!==active)throw Error('locked');
     return new Uint8Array(data);
    }catch(err){if(i===2||session!==active)throw err;await new Promise(r=>setTimeout(r,350*(i+1)))}
   }
  })();
  parts.set(id,job);
  job.finally(()=>{if(parts.get(id)===job)parts.delete(id)}).catch(()=>{});
 }
 return parts.get(id);
}
function streamFile(session,ids,chunk,start,end,compressed){
 let n=Math.floor(start/chunk);
 const body=new ReadableStream({
  async pull(c){
   if(n>=ids.length||n*chunk>end){c.close();return}
   const offset=n*chunk;
   const raw=await asset(session,ids[n++]);
   const data=raw.subarray(Math.max(0,start-offset),Math.min(raw.length,end+1-offset));
   if(data.length)c.enqueue(data);
   if(n>=ids.length||n*chunk>end)c.close();
  }
 });
 return compressed?body.pipeThrough(new DecompressionStream('gzip')):body;
}
async function serve(event,session,entry){
 const req=event.request,[type,size,gz,chunk,ids]=entry,h={...headers,'Content-Type':type};
 let start=0,end=size-1,status=200;
 const isHTML=type.startsWith('text/html');
 if(!gz&&!isHTML){
  h['Accept-Ranges']='bytes';
  const range=req.headers.get('Range');
  if(range){
   const m=/^bytes=(\d*)-(\d*)$/.exec(range);
   if(!m||(!m[1]&&!m[2]))return deny(416);
   start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]));
   end=m[2]&&m[1]?Math.min(size-1,Number(m[2])):size-1;
   if(start>end||start>=size)return new Response(null,{status:416,headers:{...headers,'Content-Range':'bytes */'+size}});
   h['Content-Range']='bytes '+start+'-'+end+'/'+size;status=206;
  }
 }
 if(!isHTML)h['Content-Length']=String(end-start+1);
 if(req.method==='HEAD')return new Response(null,{status,headers:h});
 let body=streamFile(session,ids,chunk,start,gz?Number.MAX_SAFE_INTEGER:end,gz);
 if(isHTML){
  const html=await new Response(body).text();
  const tag='<script src="'+URL0.pathname+'session.js"><'+'/script>';
  const pat=/<head(?:\s[^>]*)?>/i.test(html)?/<head(?:\s[^>]*)?>/i:/^\s*(?:<!doctype html>)?/i;
  body=html.replace(pat,t=>t+tag);
  if(event.resultingClientId)session.ids.add(event.resultingClientId);
 }
 return new Response(body,{status,headers:h});
}
async function gate(){
 const r=await fetch(BASE+'index.html',{credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store'});
 if(!r.ok)return deny(503);
 return new Response(r.body,{headers:{...headers,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"frame-ancestors 'none'"}});
}
async function intercept(event,url,path){
 const req=event.request,nav=req.mode==='navigate';
 if(nav&&url.searchParams.get('lock')==='1'){return gate()}
 const session=await authorization();
 if(!session)return nav?gate():deny();
 if(nav){
  const tabs=await openClients();
  if(!tabs.some(c=>session.ids.has(c.id))&&!session.ids.has(event.clientId)&&!session.ids.has(event.replacesClientId)){
   active=null;return gate();
  }
 }else if(event.clientId&&!session.ids.has(event.clientId)){
  const caller=await self.clients.get(event.clientId);
  if(!inScope(caller?.url))return deny();
 }
 if(!path||path.endsWith('/'))path+='index.html';
 if(!Object.hasOwn(session.files,path))return deny(404);
 return serve(event,session,session.files[path]);
}
self.addEventListener('fetch',event=>{
 const req=event.request,u=new URL(req.url);
 if(!inScope(u.href)){
  if(['127.0.0.1','[::1]','localhost'].includes(u.hostname)&&URL0.origin!==u.origin)event.respondWith(deny(403));
  return;
 }
 if(!['GET','HEAD'].includes(req.method)){event.respondWith(deny(405));return}
 let path;try{path=decodeURIComponent(u.pathname.slice(URL0.pathname.length))}catch{event.respondWith(deny(400));return}
 if(guards.has(path)||path.startsWith('vault/'))return;
 event.respondWith(intercept(event,u,path).catch(()=>deny(503)));
});
