(()=>{
 'use strict';
 const sw=navigator.serviceWorker,scope='/chentong-portfolio/',controller=sw.controller;
 if(!controller)return;
 let secret=null,deadline=0,held=false;
 window.addEventListener('pageswap',e=>{
  if(!e.viewTransition)return;
  e.viewTransition.ready.catch(error=>{if(error.name!=='AbortError')throw error});
  const to=e.activation?.entry?.url;
  if(to?.startsWith(location.origin+scope+'?lock=1')||to===location.origin+scope)e.viewTransition.skipTransition();
 });
 window.addEventListener('pagehide',e=>{
  if(e.persisted){
   secret=null;held=true;clearTimeout(deadline);
   document.documentElement.style.visibility='hidden';
  }
 });
 function exit(){
  secret=null;clearTimeout(deadline);
  const style=document.createElement('style');
  style.textContent='@view-transition{navigation:none}html{visibility:hidden!important}';
  document.head.appendChild(style);
  void document.documentElement.offsetHeight;
  location.replace(scope);
 }
 function attach(){
  const ch=new MessageChannel();
  ch.port1.onmessage=e=>{
   const d=e.data;ch.port1.close();
   if(!d?.ok){exit();return}
   if(held){document.documentElement.style.removeProperty('visibility');held=false}
   secret={kek:d.kek,until:d.until};clearTimeout(deadline);
   deadline=setTimeout(exit,Math.max(0,d.until-Date.now()));
  };
  sw.controller?.postMessage({op:'attach'},[ch.port2]);
 }
 sw.addEventListener('message',e=>{
  if(e.source!==sw.controller||e.origin!==location.origin)return;
  if(e.data?.op==='resume')e.ports[0]?.postMessage(secret&&secret.until>Date.now()?secret:null);
  if(e.data?.op==='revoke')exit();
 });
 window.addEventListener('pageshow',e=>{if(e.persisted)attach()});
 window.addEventListener('keydown',e=>{
  if(e.altKey&&e.shiftKey&&e.code==='KeyL'){e.preventDefault();location.replace(scope+'?lock=1')}
 },true);
 attach();
})();
