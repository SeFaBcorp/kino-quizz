/* KinoQuiz Firebase layer. The web apiKey below is public by design; security comes from firestore.rules + server. */
window.KQ_CFG_BUILD='28';
window.KQ_CONFIG={apiKey:"AIzaSyDLXZCEc69FZf4k0S1G-eARPdFTM6v-IZA",authDomain:"kino-quizz.firebaseapp.com",projectId:"kino-quizz",storageBucket:"kino-quizz.firebasestorage.app",messagingSenderId:"630969836830",appId:"1:630969836830:web:fa000b1503744b486c550f"};
/* URL of your bot/email server (after deploying on Render), no trailing slash */
window.KQ_SERVER="https://kino-quizz.onrender.com";
(function(){
var V='10.12.2',B='https://www.gstatic.com/firebasejs/'+V+'/firebase-';
['app','auth','firestore','storage'].forEach(function(n){document.write('<script src="'+B+n+'-compat.js"><\/script>')});
function kqBoot(){
 if(!window.firebase)return;
 firebase.initializeApp(KQ_CONFIG);
 var auth=firebase.auth(),db=firebase.firestore(),unsub=[],userUnsub=null,ordersUnsub=null,ordersMode=null,sessionSent=false,gen=0;
 var COLS=['news','cols','products','ranks'];
 function app(){return window.kqApp}
 /* ---- calls to our server (Render). Public ones need no sign-in. ---- */
 var CODE_MAP={'email-taken':'auth/email-already-in-use','username-taken':'auth/username-taken','rate':'auth/too-many-requests'};
 function http(path,method,body,token,ms){
  var ctl=window.AbortController?new AbortController():null,timer=setTimeout(function(){if(ctl)ctl.abort()},ms||70000);
  var h={'Content-Type':'application/json'};if(token)h.Authorization='Bearer '+token;
  return fetch(KQ_SERVER+path,{method:method||'POST',headers:h,body:body?JSON.stringify(body):undefined,signal:ctl?ctl.signal:undefined})
   .then(function(r){clearTimeout(timer);return r.json().catch(function(){return {}}).then(function(j){
     if(!r.ok){var e=new Error(j.error||'server');e.code=CODE_MAP[j.code]||j.code||'server/error';e.status=r.status;if(j.product)e.product=j.product;throw e}
     return j})},
   function(err){clearTimeout(timer);var e=new Error('network');e.code=(err&&err.name==='AbortError')?'server/timeout':'auth/network-request-failed';throw e});
 }
 function pub(path,body,ms){return http(path,'POST',body,null,ms)}
 var authReady=new Promise(function(res){var off=auth.onAuthStateChanged(function(){off();res()})});
 function call(path,method,body){return authReady.then(function(){if(!auth.currentUser){var e=new Error('not signed in');e.code='auth/no-user';throw e}return auth.currentUser.getIdToken()}).then(function(tk){return http(path,method,body,tk)})}
 function listen(kind,q){unsub.push(q.onSnapshot(function(s){app().onData(kind,s.docs.map(function(d){var o=d.data();o.id=d.id;return o}))},function(e){app().onError(e)}))}
 function stopAll(){unsub.forEach(function(u){u()});unsub=[];if(userUnsub){userUnsub();userUnsub=null}if(ordersUnsub){ordersUnsub();ordersUnsub=null}ordersMode=null;sessionSent=false}
 function startPublic(){COLS.forEach(function(k){listen(k,db.collection(k))});unsub.push(db.doc('settings/main').onSnapshot(function(s){app().onData('settings',s.data()||{})}))}
 var API={on:true,
  /* Sign-up goes through the server so e-mail AND username are guaranteed unique. */
  signUp:function(email,username,pw,onSlow){
   var slow=setTimeout(function(){if(onSlow)onSlow()},4000);
   return pub('/api/register',{email:email,username:username,password:pw}).then(function(){clearTimeout(slow);return auth.signInWithEmailAndPassword(email,pw)},function(e){clearTimeout(slow);throw e})
  },
  /* identifier = e-mail OR username. */
  signIn:function(identifier,pw,onSlow){
   var id=String(identifier||'').trim();
   if(id.indexOf('@')>0)return auth.signInWithEmailAndPassword(id,pw);
   var slow=setTimeout(function(){if(onSlow)onSlow()},4000);
   return pub('/api/resolve-login',{identifier:id,password:pw}).then(function(r){clearTimeout(slow);return auth.signInWithEmailAndPassword(r.email,pw)},function(e){clearTimeout(slow);throw e})
  },
  signOut:function(){return auth.signOut()},
  /* Generate one-time recovery codes only after the user re-authenticates with their current password. */
  generateRecoveryCodes:function(currentPassword){
   var u=auth.currentUser;if(!u||!u.email)return Promise.reject(new Error('Sign in again to continue.'));
   var cred=firebase.auth.EmailAuthProvider.credential(u.email,currentPassword);
   return u.reauthenticateWithCredential(cred).then(function(){return u.getIdToken(true)}).then(function(){return call('/api/recovery/codes','POST',{})});
  },
  redeemRecoveryCode:function(identifier,code,password){return pub('/api/recovery/redeem',{identifier:identifier,code:code,password:password},70000)},
  requestRecoveryHelp:function(identifier){return pub('/api/recovery/request',{identifier:identifier},70000)},
  status:function(){return fetch(KQ_SERVER+'/api/status').then(function(r){return r.json()}).catch(function(){return null})},
  changePassword:function(oldPw,newPw){
   var u=auth.currentUser,cred=firebase.auth.EmailAuthProvider.credential(u.email,oldPw);
   return u.reauthenticateWithCredential(cred).then(function(){return u.updatePassword(newPw)}).then(function(){return db.doc('users/'+u.uid).update({mustChange:false})})
  },
  save:function(k,it){
   var o=JSON.parse(JSON.stringify(it));delete o.id;
   if(k==='orders'||k==='ranks'){o.uid=auth.currentUser.uid}
   return db.collection(k).doc(it.id).set(o).then(function(){if(k==='orders')call('/api/order-created','POST',{orderId:it.id}).catch(function(e){console.warn('notify',e)})})
  },
  remove:function(k,id){return db.collection(k).doc(id).delete()},
  updateStock:function(id,stock){return db.doc('products/'+id).update({stock:stock})},
  saveUser:function(o){return authReady.then(function(){return db.doc('users/'+auth.currentUser.uid).set(o,{merge:true})})},
  resetRankings:function(){return call('/api/admin/reset-rankings','POST',{})},
  setSetting:function(o){return db.doc('settings/main').set(o,{merge:true})},
  upload:function(file,onp){var ref=firebase.storage().ref('uploads/'+auth.currentUser.uid+'/'+Date.now()+'_'+file.name.replace(/[^\w.-]/g,'_'));var task=ref.put(file);if(onp)task.on('state_changed',function(s){try{onp(s.totalBytes?s.bytesTransferred/s.totalBytes:0)}catch(e){}});return task.then(function(){return ref.getDownloadURL()})},
  createLinkCode:function(){
   var code=Math.random().toString(36).slice(2,8).toUpperCase();
   return db.doc('tgCodes/'+code).set({uid:auth.currentUser.uid,exp:Date.now()+600000}).then(function(){return code})
  },
  placeOrder:function(o){return call('/api/place-order','POST',o)},
  changeUsername:function(name){return call('/api/username','POST',{username:name})},
  translateQuestions:function(list){return call('/api/translate-questions','POST',{questions:list})},
  translateAnswers:function(list){return call('/api/translate-answers','POST',{answers:list})},
  generateQuestions:function(body){return call('/api/generate-questions','POST',body)},
  makeHints:function(list){return call('/api/make-hints','POST',{items:list})},
  mediaInfo:function(url){return call('/api/media-info?url='+encodeURIComponent(url),'GET')},
  listAdmins:function(){return call('/api/admins','GET')},
  friends:function(){return call('/api/friends','GET')},
  friendSearch:function(q){return call('/api/friends/search?q='+encodeURIComponent(q),'GET')},
  friendAdd:function(u){return call('/api/friends/add','POST',{username:u})},
  friendRemove:function(u){return call('/api/friends/remove','POST',{username:u})},
  friendRequests:function(){return call('/api/friends/requests','GET')},
  friendRespond:function(u,ok){return call('/api/friends/respond','POST',{username:u,accept:ok})},
  chatSend:function(u,text){return call('/api/chat/send','POST',{username:u,text:text})},
  chatListen:function(pair,cb){return db.collection('chats/'+pair+'/msgs').orderBy('t').limitToLast(100).onSnapshot(function(s){cb(s.docs.map(function(d){return d.data()}))},function(){cb(null)})},
  ping:function(){return call('/api/friends/ping','POST',{})},
  addAdmin:function(email){return call('/api/admins','POST',{email:email})},
  removeAdmin:function(uid){return call('/api/admins/remove','POST',{uid:uid})},
  refreshNews:function(){return call('/api/news/refresh','POST',{})}
 };
 window.KQ=API;
 /* ---- Akinator duel rooms: every change is a Firestore transaction that checks the current state, so a double tap, a retry or a slow
    connection can never apply the same step twice (each step names the log length / round it expects). ---- */
 var AK={max:25,wrongMax:3};
 function me(){return auth.currentUser&&auth.currentUser.uid}
 function rref(c){return db.doc('rooms/'+String(c).toUpperCase())}
 function fail(code){var e=new Error(code);e.code=code;throw e}
 function tx(c,fn){var r=rref(c);return db.runTransaction(function(t){return t.get(r).then(function(s){if(!s.exists)fail('not-found');var d=s.data();if(d.host!==me()&&d.guest!==me())fail('not-member');var o=fn(d,t,r);return Promise.resolve(o).then(function(patch){if(patch)t.update(r,patch);return d})})})}
 /* ---- live quiz rooms: 1-8 players, same questions at the same time, speed + streak points. Host drives the clock; every step is a guarded transaction. ---- */
 var QR={max:8};
 function qref(c){return db.doc('qrooms/'+String(c).toUpperCase())}
 function qtx(c,fn){var r=qref(c);return db.runTransaction(function(t){return t.get(r).then(function(s){if(!s.exists)fail('not-found');var d=s.data();if(!d.players||!d.players[me()])fail('not-member');var p=fn(d,t);if(p)t.update(r,p);return d})})}
 API.qr={
  create:function(name,cid,order){var code=Math.random().toString(36).slice(2,7).toUpperCase().replace(/[IO01]/g,'X'),pl={};pl[me()]={n:name,s:0,st:0,hb:Date.now()};
   return qref(code).set({code:code,game:'quiz',host:me(),hostName:name,cid:cid,order:order,status:'lobby',players:pl,i:0,phase:'',win:null,closedBy:''}).then(function(){return code})},
  join:function(code,name){code=String(code||'').trim().toUpperCase();var r=qref(code);
   return db.runTransaction(function(t){return t.get(r).then(function(s){if(!s.exists)fail('not-found');var d=s.data();if(d.players[me()])return;
    if(d.status==='closed')fail('closed');if(d.status!=='lobby')fail('full');if(Object.keys(d.players).length>=QR.max)fail('full');
    var o={};o['players.'+me()]={n:name,s:0,st:0,hb:Date.now()};t.update(r,o)})}).then(function(){return code})},
  listen:function(code,cb,err){return qref(code).onSnapshot(function(s){cb(s.exists?s.data():null)},err||function(){})},
  beat:function(code){var o={};o['players.'+me()+'.hb']=Date.now();return qref(code).update(o)},
  start:function(code,order){return qtx(code,function(d){if(d.host!==me())fail('not-host');if(d.status==='play')return null;
   var o={status:'play',order:order||d.order,i:0,phase:'intro',win:null};Object.keys(d.players).forEach(function(u){o['players.'+u+'.s']=0});return o})},
  /* RACE: the first correct answer wins the question. The transaction lets exactly one claim through; everybody else is told "too late". */
  claim:function(code,i,pts,name){return qtx(code,function(d){if(d.phase!=='q'||d.i!==i||d.win)return null;
   var o={win:{u:me(),n:name,p:pts},phase:'reveal'};o['players.'+me()+'.s']=((d.players[me()]||{}).s||0)+Math.max(1,Math.min(10,pts|0));return o}).then(function(d){return !d.win&&d.phase==='q'&&d.i===i})},
  next:function(code,i,from,newRound){return qtx(code,function(d){if(d.host!==me())fail('not-host');if(d.i!==i||d.phase!==from)return null;
   if(from==='intro')return {phase:'q'};
   if(from==='q')return {phase:'reveal'};                       /* time is up, nobody found it */
   if(i+1>=d.order.length)return {status:'end',phase:'end'};
   return {i:i+1,phase:newRound?'intro':'q',win:null}})},
  again:function(code,order){return qtx(code,function(d){if(d.host!==me())fail('not-host');if(d.status!=='end')return null;var o={status:'lobby',phase:'',i:0,win:null,order:order||d.order};Object.keys(d.players).forEach(function(u){o['players.'+u+'.s']=0});return o})},
  leave:function(code,name){return qtx(code,function(d){if(d.status==='closed')return null;
   if(d.host===me())return {status:'closed',closedBy:name};var o={};o['players.'+me()]=firebase.firestore.FieldValue.delete();return o}).catch(function(){})},
  invite:function(code,u){return call('/api/rooms/invite','POST',{code:code,username:u})}
 };

 API.ak={
  create:function(name){
   var code=Math.random().toString(36).slice(2,7).toUpperCase().replace(/[IO01]/g,'X');
   return rref(code).set({code:code,game:'akinator',host:me(),hostName:name,guest:null,guestName:'',status:'lobby',phase:'wait',chooser:null,round:0,log:[],reveal:'',winner:null,scores:{},wrong:0,hbH:Date.now(),hbG:0,closedBy:''}).then(function(){return code})
  },
  join:function(code,name){code=String(code||'').trim().toUpperCase();var r=rref(code);
   return db.runTransaction(function(t){return t.get(r).then(function(s){
    if(!s.exists)fail('not-found');var d=s.data();
    if(d.host===me()||d.guest===me())return;                       /* re-joining is fine */
    if(d.status==='closed')fail('closed');if(d.guest||d.status!=='lobby')fail('full');
    t.update(r,{guest:me(),guestName:name,hbG:Date.now()})})}).then(function(){return code})},
  listen:function(code,cb,err){return rref(code).onSnapshot(function(s){cb(s.exists?s.data():null)},err||function(){})},
  beat:function(code,isHost){var o={};o[isHost?'hbH':'hbG']=Date.now();return rref(code).update(o)},
  start:function(code){return tx(code,function(d){if(d.host!==me())fail('not-host');if(!d.guest)fail('no-guest');if(d.status!=='lobby')return null;
   return {status:'play',phase:'pick',chooser:Math.random()<.5?d.host:d.guest,round:1,log:[],reveal:'',winner:null,wrong:0}})},
  ready:function(code,secret){var sr=db.doc('rooms/'+code+'/priv/'+me());
   return sr.set({secret:String(secret).slice(0,80)}).then(function(){return tx(code,function(d){if(d.chooser!==me())fail('not-chooser');if(d.phase!=='pick')return null;return {phase:'ask'}})})},
  ask:function(code,n,kind,text){return tx(code,function(d){
   if(d.chooser===me())fail('not-guesser');if(d.phase!=='ask'||d.log.length!==n)return null;   /* stale or duplicate tap: ignored */
   return {phase:'answer',log:d.log.concat([{k:kind,t:String(text).slice(0,200),a:null}])}})},
  answer:function(code,n,a){var sr=db.doc('rooms/'+code+'/priv/'+me());
   return sr.get().then(function(ps){var secret=ps.exists?ps.data().secret:'';
    return tx(code,function(d){
     if(d.chooser!==me())fail('not-chooser');
     if(d.phase!=='answer'||d.log.length!==n+1||d.log[n].a)return null;
     var log=d.log.slice();log[n]=Object.assign({},log[n],{a:a});var g=log[n].k==='g',guesser=d.chooser===d.host?d.guest:d.host;
     var p={log:log,phase:'ask'},wrong=d.wrong||0;
     if(g&&a==='yes'){p.winner=guesser}else if(g){wrong++;p.wrong=wrong;if(wrong>=AK.wrongMax)p.winner=d.chooser}
     if(!p.winner&&log.length>=AK.max)p.winner=d.chooser;
     if(p.winner){p.phase='end';p.reveal=secret||'?';var sc=Object.assign({},d.scores||{});sc[p.winner]=(sc[p.winner]||0)+1;p.scores=sc}
     return p})})},
  rematch:function(code,round){return tx(code,function(d){if(d.phase!=='end'||d.round!==round)return null;
   return {phase:'pick',chooser:d.chooser===d.host?d.guest:d.host,round:round+1,log:[],reveal:'',winner:null,wrong:0}})},
  leave:function(code,name){return tx(code,function(d){return d.status==='closed'?null:{status:'closed',closedBy:name}}).catch(function(){})},
  invite:function(code,u){return call('/api/rooms/invite','POST',{code:code,username:u})},
  inbox:function(cb){return db.doc('inbox/'+me()).onSnapshot(function(s){cb(s.exists?s.data():null)},function(){})},
  clearInbox:function(){return db.doc('inbox/'+me()).delete().catch(function(){})}
 };


 /* Orders: staff see all, everybody else only their own. Staff need a fresh token (it carries the role). */
 function attachOrders(user,isAdm,g){
  var mode=isAdm?'all':'mine';if(ordersMode===mode)return;
  if(ordersUnsub){ordersUnsub();ordersUnsub=null}ordersMode=mode;
  (isAdm?user.getIdToken(true):Promise.resolve()).then(function(){
   if(g!==gen||ordersMode!==mode)return;
   var q=isAdm?db.collection('orders'):db.collection('orders').where('uid','==',user.uid);
   ordersUnsub=q.onSnapshot(function(s){app().onData('orders',s.docs.map(function(d){var o=d.data();o.id=d.id;return o}))},function(e){app().onError(e)});
  });
 }
 /* After every sign-in the SERVER decides the role (owner / admin / member). */
 function syncRole(user,g,tries){
  call('/api/session','POST',{}).then(function(){
   if(g!==gen)return;
   return user.getIdToken(true);   /* pick up the new role claim */
  },function(e){
   if(g!==gen)return;
   if(e&&(e.code==='temp-expired'||e.code==='owner-claimed')){auth.signOut();if(app().onNotice)app().onNotice(e.code);return}
   if(tries>0)setTimeout(function(){if(g===gen)syncRole(user,g,tries-1)},5000);   /* free server may still be waking up */
   else console.warn('session sync failed',e)
  });
 }
 auth.onAuthStateChanged(function(user){
  stopAll();startPublic();gen++;
  if(!user){app().onSession(null);return}
  var uid=user.uid,g=gen,lastRole=null,lastName=null;
  var timer=setTimeout(function(){if(!sessionSent&&g===gen){sessionSent=true;app().onSession({uid:uid,name:(user.email||'user').split('@')[0],email:user.email,role:'user',rank:'user'})}},9000);
  userUnsub=db.doc('users/'+uid).onSnapshot(function(s){
   var d=s.data();if(!d||g!==gen)return;
   var isAdm=d.role==='admin'||d.role==='owner';
   if(!sessionSent||lastRole!==d.role||lastName!==d.username){
    sessionSent=true;clearTimeout(timer);
    app().onSession({uid:uid,name:d.username||user.email.split('@')[0],email:user.email,role:isAdm?'admin':'user',rank:d.role});
   }
   lastRole=d.role;lastName=d.username;app().onUserDoc(d);
   attachOrders(user,isAdm,g);
  },function(e){app().onError(e)});
  unsub.push(db.doc('tgLinks/'+uid).onSnapshot(function(s){app().onTgLink(s.exists?s.data():null)}));
  syncRole(user,g,4);
 });
}
/* start as soon as the page is parsed (not after every image/font has loaded) so a signed-in user is recognised right away */
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',kqBoot);else kqBoot();
})();
