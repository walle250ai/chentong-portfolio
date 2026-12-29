'use strict';
(()=>{
window.addEventListener('pagereveal',e=>{
 if(!e.viewTransition)return;
 e.viewTransition.ready.catch(error=>{if(error.name!=='AbortError')throw error});
 e.viewTransition.skipTransition();
});
const root='/chentong-portfolio/',base=new URL(root,location.origin).href,sw=base+'guard.js',el=id=>document.getElementById(id),input=el('code'),submit=el('submit'),peek=el('peek'),form=el('unlock');
if(window.top!==window){form.remove();return}
const status=(t,bad=false)=>{el('status').textContent=t;el('status').classList.toggle('bad',bad)};
const show=v=>{input.type=v?'text':'password';peek.setAttribute('aria-pressed',String(v));peek.setAttribute('aria-label',v?'隐藏口令':'显示口令')};
peek.onclick=()=>{show(input.type==='password');input.focus()};
const timeout=(ms,f)=>new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('timeout')),ms);f(x=>{clearTimeout(t);resolve(x)})});
async function install(){
 await navigator.serviceWorker.register(sw,{scope:root,updateViaCache:'none'});
 const reg=await navigator.serviceWorker.ready;
 if(reg.scope!==base||reg.active?.scriptURL!==sw)throw Error('scope');
 if(navigator.serviceWorker.controller?.scriptURL!==sw)await timeout(15000,done=>navigator.serviceWorker.addEventListener('controllerchange',done,{once:true}));
 if(navigator.serviceWorker.controller?.scriptURL!==sw)throw Error('controller');
 return navigator.serviceWorker.controller;
}
const cmd=(worker,message)=>timeout(40000,done=>{const c=new MessageChannel();c.port1.onmessage=e=>{c.port1.close();done(e.data)};worker.postMessage(message,[c.port2])});
if(!isSecureContext||!navigator.serviceWorker||!window.crypto?.subtle||!window.DecompressionStream){
 status('请使用新版 Chrome、Edge 或 Safari 打开此网址。',true);submit.disabled=true;return;
}
let ready=install();ready.catch(()=>{status('解锁组件未就绪，请在系统浏览器中刷新重试。',true)});
if(new URL(location.href).searchParams.get('lock')==='1'){
 ready.then(w=>cmd(w,{op:'lock'})).then(()=>{history.replaceState(null,'',root);status('已锁定，请重新输入口令。')}).catch(()=>status('请关闭所有博客标签页。',true));
}
form.onsubmit=async e=>{
 e.preventDefault();if(submit.disabled)return;
 let pass=input.value.trim();if(!pass){input.focus();return}
 show(false);input.value='';submit.disabled=true;input.disabled=true;submit.textContent='正在解锁…';status('正在本机验证口令');
 try{
  const worker=await ready;
  const res=await cmd(worker,{op:'open',pass});pass='';
  if(res.ok){status('验证通过，正在进入…');const u=new URL(location.href);
   if(u.pathname===root||u.pathname===root+'index.html'||u.pathname===root+'404.html')u.pathname=root+'concepts/d.html';
   u.searchParams.delete('lock');if(u.href===location.href)location.reload();else location.replace(u.href);return}
  status(res.wrong?'口令不正确，请重新输入。':'暂时无法加载加密资料，请刷新后重试。',true);
 }catch{status('暂时无法解锁，请检查网络并使用系统浏览器重试。',true);ready=install();ready.catch(()=>{})}
 finally{pass=''}
 submit.disabled=false;input.disabled=false;submit.textContent='进入博客';input.focus();
};
})();
