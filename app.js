/* TNZ FLETES v2.2.1 · app.js
   Fase 2 · Bloque 1: blindaje de datos. La lógica de cotización, catálogo y servicios
   es la de v2.1.0; solo cambió CÓMO se guardan los datos. */
const defaults={
 settings:{minFare:300,band:5,step:50,fuel:23,eff:7,wear:2,stopFee:75},
 catalog:[
  {id:'refri',name:'Refrigerador',fee:100,level:2},{id:'colchon',name:'Colchón',fee:50,level:2},
  {id:'base',name:'Base de cama',fee:50,level:2},{id:'sala',name:'Sala / sillón',fee:100,level:2},
  {id:'lavadora',name:'Lavadora',fee:100,level:2},{id:'estufa',name:'Estufa',fee:75,level:2},
  {id:'comedor',name:'Comedor',fee:100,level:2},{id:'cajas',name:'Cajas / bolsas',fee:0,level:1},
  {id:'vitrina',name:'Vitrina / mueble frágil',fee:150,level:3},{id:'espejo',name:'Espejo / vidrio',fee:100,level:3},
  {id:'ropero',name:'Ropero / clóset',fee:150,level:3},{id:'piano',name:'Artículo pesado o especial',fee:250,level:4}
 ],
 jobs:[]
};

/* =====================================================================
   CAPA DE DATOS PROTEGIDOS  (Fase 2 · Bloque 1)
   - Los datos viven en una clave versionada; la clave original 'tnzData'
     (v2.1.0) NUNCA se modifica ni se borra.
   - Antes de migrar se guarda una copia exacta y se comprueba.
   - Datos dañados: se apartan y se bloquea el guardado (modo protegido).
   - Cada guardado = leer lo más reciente + aplicar el cambio + escribir +
     verificar, bajo candado entre ventanas, dejando copia previa.
   ===================================================================== */
const Store=(function(){
 const APP='TNZ_FLETES', SCHEMA=1;
 const K_MAIN='tnzfletes:datos', K_PREV='tnzfletes:copia-previa', K_META='tnzfletes:meta';
 const K_LEGACY='tnzData', P_BK='tnzfletes:respaldo:';
 const WRITER=Math.random().toString(36).slice(2,8);
 // Migraciones futuras: MIGRATIONS[n] convierte datos del esquema n al n+1.
 const MIGRATIONS={};
 let LS=null; try{LS=window.localStorage;LS.getItem('x')}catch(e){LS=null}
 let DEFAULTS=null;
 const state={mode:'ok',reason:null,lastRaw:null,rev:0,savedAt:null,placeholder:false,warnings:[],justMigrated:false,drift:false};
 const listeners=[];
 const emit=(t,p)=>listeners.forEach(f=>{try{f(t,p)}catch(e){console.error(e)}});

 const clone=o=>JSON.parse(JSON.stringify(o));
 const isObj=o=>!!o&&typeof o==='object'&&!Array.isArray(o);
 const get=k=>LS.getItem(k), set=(k,v)=>LS.setItem(k,v);
 function fp(s){let h=0x811c9dc5;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,0x01000193)>>>0}return h.toString(16)+'-'+s.length}
 function isQuota(e){return !!e&&(e.name==='QuotaExceededError'||e.name==='NS_ERROR_DOM_QUOTA_REACHED'||e.code===22||e.code===1014)}
 function err(code,msg,extra){const e=new Error(msg||code);e.code=code;if(extra)Object.assign(e,extra);return e}

 const MSG={
  'sin-almacenamiento':'Este navegador no permite guardar datos (modo privado o almacenamiento bloqueado). Puedes cotizar, pero nada se guardará.',
  'danado':'Se detectaron datos dañados. Se apartó una copia y NO se cambió nada. El guardado queda desactivado para no pisar tus datos.',
  'futura':'Tus datos fueron guardados por una versión más nueva de la app. Actualiza la app (Ajustes > Buscar actualización). No se cambió nada.',
  'faltantes':'No se encontraron los datos guardados (¿se borraron los datos del sitio?). El guardado queda desactivado. Revisa las copias en Ajustes.',
  'sin-espacio-migracion':'No hay espacio para crear la copia de seguridad antes de actualizar tus datos. No se cambió nada. Libera espacio o exporta un respaldo.',
  'migracion-fallida':'No se pudo actualizar la estructura de tus datos. Tus datos originales siguen intactos y el guardado queda desactivado.',
  'inesperado':'Ocurrió un error inesperado al leer tus datos. No se cambió nada y el guardado queda desactivado.'
 };
 const FAIL={
  'sin-espacio':'No se pudo guardar: el almacenamiento del navegador está lleno. Tus datos anteriores siguen intactos. Exporta un respaldo y elimina copias apartadas (Ajustes > Protección de datos).',
  'guardado':'No se pudo guardar por un error del navegador. Tus datos anteriores siguen intactos. Intenta de nuevo.',
  'verificacion':'El guardado no pasó la comprobación posterior; se restauró el estado anterior. Tus datos siguen intactos. Intenta de nuevo.',
  'invalido':'No se guardó porque los datos resultantes no son válidos. Tus datos siguen intactos.',
  'protegido':'Modo protegido: no se guardó nada para no pisar tus datos. Abre Ajustes > Protección de datos.',
   'bloqueo-no-disponible':'Este navegador no ofrece bloqueo seguro entre ventanas. Puedes cotizar, pero los guardados y restauraciones quedan desactivados para evitar conflictos.'
 };
 const ok=(o)=>Object.assign({ok:true},o||{});
 const fail=(code,message,o)=>Object.assign({ok:false,code,message:message||FAIL[code]||MSG[code]||code},o||{});

 /* ---------- Validación ---------- */
 function validate(d){
  const e=[],w=[];
  if(!isObj(d)){return{ok:false,err:['El contenido no es un objeto.'],warn:w}}
  if(!isObj(d.settings))e.push('Faltan los ajustes.');
  if(!Array.isArray(d.catalog))e.push('Falta el catálogo.');
  if(!Array.isArray(d.jobs))e.push('Faltan los servicios.');
  if(e.length)return{ok:false,err:e,warn:w};
  d.catalog.forEach((x,i)=>{if(!isObj(x))e.push('El artículo '+(i+1)+' no es válido.')});
  d.jobs.forEach((x,i)=>{if(!isObj(x))e.push('El servicio '+(i+1)+' no es válido.')});
  if(e.length)return{ok:false,err:e,warn:w};
  const sinItems=d.jobs.filter(j=>!Array.isArray(j.items)).length;
  if(sinItems)w.push(sinItems+' servicio(s) sin lista de artículos (se conservan tal cual).');
  const sinTotal=d.jobs.filter(j=>typeof j.total!=='number'||!isFinite(j.total)).length;
  if(sinTotal)w.push(sinTotal+' servicio(s) con total no numérico (se conservan tal cual).');
  const ids=d.jobs.map(j=>j.id), dup=ids.length-new Set(ids).size;
  if(dup)w.push(dup+' servicio(s) con identificador repetido.');
  const sinNombre=d.catalog.filter(x=>typeof x.id!=='string'||typeof x.name!=='string').length;
  if(sinNombre)w.push(sinNombre+' artículo(s) sin id o nombre.');
  return{ok:true,err:e,warn:w};
 }
 // Solo para datos de v2.1.0: completa secciones o ajustes que falten (no toca registros).
 function normalizeLegacy(d,notes){
  if(d.settings==null){d.settings=clone(DEFAULTS.settings);notes.push('ajustes')}
  else if(isObj(d.settings))Object.keys(DEFAULTS.settings).forEach(k=>{if(!(k in d.settings)){d.settings[k]=DEFAULTS.settings[k];notes.push('ajuste '+k)}});
  if(d.catalog==null){d.catalog=clone(DEFAULTS.catalog);notes.push('catálogo')}
  if(d.jobs==null){d.jobs=[];notes.push('servicios')}
  return d;   // cualquier otra cosa mal formada NO se arregla: validate() la marcará como dañada
 }

 /* ---------- Envoltura versionada ---------- */
 function parseEnvelope(raw){
  let o; try{o=JSON.parse(raw)}catch(e){throw err('danado','JSON ilegible')}
  if(!isObj(o)||o.app!==APP||!Number.isInteger(o.schema)||!Number.isInteger(o.rev)||!isObj(o.data))throw err('danado','Estructura inválida');
  return o;
 }
 function evaluateMain(raw){
  if(raw==null)return{status:'faltante'};
  let env; try{env=parseEnvelope(raw)}catch(e){return{status:'danado'}}
  if(env.schema>SCHEMA)return{status:'futura',env};
  if(env.schema<SCHEMA)return{status:'antigua',env};
  const v=validate(env.data); if(!v.ok)return{status:'danado',env};
  return{status:'ok',env,warnings:v.warn};
 }
 const mkEnv=(data,rev,schema)=>({app:APP,schema:schema||SCHEMA,rev,savedAt:new Date().toISOString(),writer:WRITER,data});

 /* ---------- Metadatos y copias ---------- */
 function readMeta(){try{const m=JSON.parse(get(K_META));return isObj(m)?m:{}}catch(e){return{}}}
 function writeMeta(p){try{set(K_META,JSON.stringify(Object.assign(readMeta(),p)));return true}catch(e){return false}}
 function backupKeys(){const ks=[];for(let i=0;i<LS.length;i++){const k=LS.key(i);if(k&&k.indexOf(P_BK)===0)ks.push(k)}return ks}
 // Guarda una copia EXACTA y la comprueba. Si ya existe una idéntica del mismo tipo, la reutiliza.
 function putBackup(kind,raw){
  const pre=P_BK+kind+':';
  for(const k of backupKeys()){if(k.indexOf(pre)===0&&get(k)===raw)return k}
  let key=pre+Date.now(), n=0; while(get(key)!=null){key=pre+(Date.now()+(++n))}
  try{set(key,raw)}catch(e){throw err(isQuota(e)?'sin-espacio':'guardado','No se pudo crear la copia',{cause:e})}
  if(get(key)!==raw){try{LS.removeItem(key)}catch(_){}throw err('verificacion','La copia no coincide')}
  return key;
 }
 function hasAnyTraces(){return get(K_META)!=null||backupKeys().length>0||get(K_PREV)!=null}

 /* ---------- Modo protegido ---------- */
 function protect(reason,placeholder){
  state.mode='protected';state.reason=reason;state.placeholder=!!placeholder;
 }
 function protectedResult(reason,placeholder){
  protect(reason,placeholder);
  return{mode:'protected',reason,data:placeholder?clone(DEFAULTS):null};
 }

 /* ---------- Escritura segura ---------- */
 // oldRaw: texto válido actual que pasa a ser copia previa (null = no rotar).
 function writeMain(raw,oldRaw){
  const out={prevOk:true};
  if(oldRaw!=null){
   try{ if(get(K_PREV)!==oldRaw)set(K_PREV,oldRaw) }
   catch(e){ out.prevOk=false }   // la copia previa anterior se conserva; el guardado sigue y se avisa
  }
  try{ set(K_MAIN,raw) }catch(e){ throw err(isQuota(e)?'sin-espacio':'guardado','No se pudo escribir',{cause:e}) }
  if(get(K_MAIN)!==raw){
   try{ if(oldRaw!=null)set(K_MAIN,oldRaw) }catch(_){}
   throw err('verificacion','La lectura posterior no coincide');
  }
  return out;
 }
 function withLock(fn){
   if(typeof navigator!=='undefined'&&navigator.locks&&navigator.locks.request)return navigator.locks.request('tnzfletes-escritura',()=>fn());
   // Fail closed: localStorage no ofrece compare-and-swap; un lease casero no es un mutex fiable.
   return Promise.reject(err('bloqueo-no-disponible','Web Locks API no disponible'));
  }
 function adopt(env,raw){
  state.lastRaw=raw;state.rev=env.rev;state.savedAt=env.savedAt||null;
  return env.data;
 }

 /* ---------- Inicio ---------- */
 function init(defaults){
  DEFAULTS=defaults;
  if(!LS)return protectedResult('sin-almacenamiento',true);
  try{
   const rawMain=get(K_MAIN), ev=evaluateMain(rawMain);
   if(ev.status==='ok'){
    state.warnings=ev.warnings;checkDrift();
    return{mode:'ok',data:adopt(ev.env,rawMain)};
   }
   if(ev.status==='futura')return protectedResult('futura',true);
   if(ev.status==='danado'){
    try{putBackup('danado',rawMain)}catch(e){}
    return protectedResult('danado',true);
   }
   if(ev.status==='antigua')return migrateEnvelope(ev.env,rawMain);
   // main ausente
   const rawLegacy=get(K_LEGACY);
   if(rawLegacy!=null)return migrateLegacy(rawLegacy);
   if(hasAnyTraces())return protectedResult('faltantes',true);
   // instalación nueva
   const data=clone(DEFAULTS), env=mkEnv(data,1), raw=JSON.stringify(env);
   try{writeMain(raw,null)}catch(e){return protectedResult('sin-almacenamiento',true)}
   writeMeta({v:1,createdAt:env.savedAt,from:'nueva'});
   adopt(env,raw);
   return{mode:'ok',data};
  }catch(e){
   console.error(e);
   return protectedResult('inesperado',true);
  }
 }

 function migrateLegacy(rawLegacy){
  // 1) copia exacta antes de cualquier cosa; sin copia no se migra
  try{putBackup('premigracion',rawLegacy)}
  catch(e){return protectedResult('sin-espacio-migracion',true)}
  // 2) leer lo original (sin modificarlo)
  let d; try{d=JSON.parse(rawLegacy)}catch(e){return protectedResult('danado',true)}
  if(!isObj(d))return protectedResult('danado',true);
  const notes=[], nd=normalizeLegacy(clone(d),notes), v=validate(nd);
  if(!v.ok)return protectedResult('danado',true);
  // 3) otra ventana pudo migrar mientras tanto
  if(get(K_MAIN)!=null){const ev=evaluateMain(get(K_MAIN));if(ev.status==='ok'){return{mode:'ok',data:adopt(ev.env,get(K_MAIN))}}return protectedResult('inesperado',true)}
  const env=mkEnv(nd,1), raw=JSON.stringify(env);
  try{writeMain(raw,null)}catch(e){return protectedResult('sin-espacio-migracion',true)}
  writeMeta({v:1,migratedAt:env.savedAt,from:'v2.1.0',legacyFp:fp(rawLegacy),legacyLen:rawLegacy.length,completados:notes});
  state.warnings=v.warn;state.justMigrated=true;
  adopt(env,raw);
  return{mode:'ok',data:nd,justMigrated:true};
 }

 function migrateEnvelope(env,rawOld){
  try{putBackup('premigracion',rawOld)}catch(e){return protectedResult('sin-espacio-migracion',true)}
  let d=clone(env.data), s=env.schema;
  try{
   while(s<SCHEMA){const f=MIGRATIONS[s];if(typeof f!=='function')throw err('migracion-fallida','Falta migración '+s);d=f(d)||d;s++}
  }catch(e){return protectedResult('migracion-fallida',true)}
  const v=validate(d); if(!v.ok)return protectedResult('migracion-fallida',true);
  const next=mkEnv(d,env.rev+1), raw=JSON.stringify(next);
  try{writeMain(raw,rawOld)}catch(e){return protectedResult('sin-espacio-migracion',true)}
  state.warnings=v.warn;state.justMigrated=true;
  adopt(next,raw);
  return{mode:'ok',data:d,justMigrated:true};
 }

 // Si una versión anterior de la app escribió en 'tnzData' DESPUÉS de migrar, se aparta esa copia.
 function checkDrift(){
  try{
   const m=readMeta(); if(!m.legacyFp)return;
   const raw=get(K_LEGACY); if(raw==null)return;
   const f=fp(raw); if(f===m.legacyFp)return;
   if(m.driftFp!==f){putBackup('deriva',raw);writeMeta({driftFp:f})}
   state.drift=true;
  }catch(e){}
 }

 /* ---------- Guardar (leer lo último + aplicar + escribir + verificar) ---------- */
 async function commit(mutator,opts){
  opts=opts||{};
  if(!LS)return fail('protegido',MSG['sin-almacenamiento']);
  if(state.mode!=='ok')return fail('protegido');
  return withLock(()=>{
   let oldRaw, ev;
   try{ oldRaw=get(K_MAIN); ev=evaluateMain(oldRaw) }catch(e){ return fail('guardado') }
   if(ev.status==='antigua')return fail('rechazado','Los datos necesitan actualizarse. Cierra y vuelve a abrir la app.');
   if(ev.status!=='ok'){
    if(ev.status==='danado'){try{putBackup('danado',oldRaw)}catch(e){}}
    protect(ev.status==='faltante'?'faltantes':ev.status==='futura'?'futura':'danado',false);
    emit('modo');
    return fail('protegido',MSG[state.reason]);
   }
   if(oldRaw!==state.lastRaw){adopt(ev.env,oldRaw);emit('externo',clone(ev.env.data))}
   const draft=clone(ev.env.data);
   if(typeof opts.conflict==='function'){
    const m=opts.conflict(draft);
    if(m)return fail('conflicto',m);
   }
   let res; try{res=mutator(draft)}catch(e){return fail('invalido')}
   if(res&&res.abort)return fail('rechazado',res.abort);
   const v=validate(draft); if(!v.ok)return fail('invalido');
   const next=mkEnv(draft,ev.env.rev+1), raw=JSON.stringify(next);
   let w; try{w=writeMain(raw,oldRaw)}catch(e){return fail(e.code==='sin-espacio'?'sin-espacio':e.code==='verificacion'?'verificacion':'guardado')}
   adopt(next,raw);state.warnings=v.warn;
   emit('guardado');
   return ok({data:draft,prevOk:w.prevOk,result:res&&res.result});
  }).catch(e=>fail(e&&e.code==='bloqueo-no-disponible'?'bloqueo-no-disponible':'guardado'));
 }

 /* ---------- Recuperación (siempre por acción explícita del usuario) ---------- */
 function parseCopy(raw){
  let o; try{o=JSON.parse(raw)}catch(e){return null}
  let d=(isObj(o)&&o.app===APP&&isObj(o.data))?o.data:o;
  if(!isObj(d))return null;
  d=normalizeLegacy(clone(d),[]);
  return validate(d).ok?d:null;
 }
 async function recover(newData){
  if(!LS)return fail('protegido',MSG['sin-almacenamiento']);
  return withLock(()=>{
   const cur=get(K_MAIN), ev=evaluateMain(cur);
   if(cur!=null&&ev.status!=='ok'&&ev.status!=='antigua'){
    try{putBackup('danado',cur)}catch(e){return fail('sin-espacio','No hay espacio para apartar una copia de los datos actuales (dañados). No se cambió nada. Libera espacio y reintenta.')}
   }
   const v=validate(newData); if(!v.ok)return fail('invalido');
   const rev=Math.max(state.rev,ev.env?ev.env.rev:0)+1, next=mkEnv(clone(newData),rev), raw=JSON.stringify(next);
   const rotate=(ev.status==='ok')?cur:null;
   try{writeMain(raw,rotate)}catch(e){return fail(e.code==='sin-espacio'?'sin-espacio':e.code==='verificacion'?'verificacion':'guardado')}
   adopt(next,raw);state.mode='ok';state.reason=null;state.placeholder=false;state.warnings=v.warn;
   emit('modo');
   return ok({data:next.data});
  }).catch(e=>fail(e&&e.code==='bloqueo-no-disponible'?'bloqueo-no-disponible':'guardado'));
 }
 async function restoreCopy(id){
  const raw=rawOf(id); if(raw==null)return fail('rechazado','Esa copia ya no existe.');
  const d=parseCopy(raw); if(!d)return fail('rechazado','Esa copia no se puede leer; no se restauró nada.');
  return recover(d);
 }
 function rawOf(id){
  if(!LS)return null;
  if(id==='prev')return get(K_PREV);
  if(id.indexOf(P_BK)!==0)return null;
  return get(id);
 }
 function deleteCopy(id){
  if(!LS||id.indexOf(P_BK)!==0)return false;
  if(!/^tnzfletes:respaldo:(danado|deriva):/.test(id))return false;
  try{LS.removeItem(id);return true}catch(e){return false}
 }

 /* ---------- Sincronía entre ventanas ---------- */
 function refresh(){
  if(!LS)return;
  let raw; try{raw=get(K_MAIN)}catch(e){return}
  if(raw===state.lastRaw){checkDriftSoft();return}
  const ev=evaluateMain(raw);
  if(ev.status==='ok'){
   const wasProt=state.mode!=='ok';
   const data=adopt(ev.env,raw);
   if(wasProt){state.mode='ok';state.reason=null;state.placeholder=false;emit('modo')}
   emit('externo',clone(data));
  }else if(ev.status==='antigua'){
   return;
  }else{
   if(ev.status==='danado'){try{putBackup('danado',raw)}catch(e){}}
   const reason=ev.status==='faltante'?'faltantes':ev.status==='futura'?'futura':'danado';
   if(state.mode!=='protected'||state.reason!==reason){protect(reason,state.mode==='protected'?state.placeholder:false);emit('modo')}
  }
 }
 function checkDriftSoft(){const was=state.drift;checkDrift();if(state.drift&&!was)emit('modo')}

 /* ---------- Información para la pantalla ---------- */
 function describe(raw){
  try{
   const o=JSON.parse(raw), isEnv=isObj(o)&&o.app===APP&&isObj(o.data), d=isEnv?o.data:o;
   const okc=!!parseCopy(raw);
   return{valid:okc,jobs:Array.isArray(d&&d.jobs)?d.jobs.length:null,catalog:Array.isArray(d&&d.catalog)?d.catalog.length:null,savedAt:isEnv?o.savedAt:null};
  }catch(e){return{valid:false,jobs:null,catalog:null,savedAt:null}}
 }
 function copies(){
  if(!LS)return[];
  const out=[], prev=get(K_PREV);
  if(prev!=null){const d=describe(prev);out.push(Object.assign({id:'prev',kind:'prev',createdAt:d.savedAt,deletable:false},d))}
  backupKeys().forEach(k=>{
   const m=k.slice(P_BK.length).split(':'), kind=m[0], ts=+m[1]||0, raw=get(k), d=describe(raw);
   out.push(Object.assign({id:k,kind,createdAt:ts?new Date(ts).toISOString():d.savedAt,deletable:kind==='danado'||kind==='deriva',size:raw?raw.length:0},d));
  });
  return out.sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
 }
 function usage(){
  if(!LS)return{chars:0};
  let n=0;for(let i=0;i<LS.length;i++){const k=LS.key(i);n+=k.length+(LS.getItem(k)||'').length}
  return{chars:n};
 }
 function verify(){
  const r=[];const add=(okk,t)=>r.push({ok:okk,text:t});
  if(!LS){add(false,'El navegador no permite guardar datos.');return r}
  const raw=get(K_MAIN), ev=evaluateMain(raw);
  if(ev.status==='ok'){
   add(true,'Datos vigentes legibles: '+ev.env.data.jobs.length+' servicio(s), '+ev.env.data.catalog.length+' artículo(s), versión de datos '+ev.env.schema+'.');
   add(raw===state.lastRaw,raw===state.lastRaw?'Esta ventana está al día con lo guardado.':'Otra ventana guardó cambios más recientes.');
   if(ev.warnings.length)ev.warnings.forEach(t=>add(true,'Aviso: '+t));
  }else add(false,'Datos vigentes: '+({faltante:'no se encuentran',danado:'dañados o ilegibles',futura:'de una versión más nueva',antigua:'de una versión anterior'}[ev.status]||ev.status)+'.');
  const m=readMeta();
  if(m.legacyFp){
   const lr=get(K_LEGACY);
   add(lr!=null&&fp(lr)===m.legacyFp,lr==null?'La clave original de v2.1.0 ya no existe.':fp(lr)===m.legacyFp?'Los datos originales de v2.1.0 siguen intactos.':'Una versión anterior modificó los datos originales después de migrar.');
   const hasBk=backupKeys().some(k=>k.indexOf(P_BK+'premigracion:')===0&&fp(get(k))===m.legacyFp);
   add(hasBk,hasBk?'La copia exacta de antes de migrar existe y coincide.':'No se encuentra la copia de antes de migrar.');
  }
  const prev=get(K_PREV);
  if(prev!=null){const d=describe(prev);add(d.valid,d.valid?'La copia previa es legible ('+d.jobs+' servicio(s)).':'La copia previa no se puede leer.')}
  return r;
 }
 const status=()=>Object.assign({},state,{schema:SCHEMA,message:state.reason?MSG[state.reason]:null});

 return{init,commit,refresh,recover,restoreCopy,rawOf,deleteCopy,copies,usage,verify,status,MSG,
  onChange:f=>listeners.push(f),
  _internals:{K_MAIN,K_PREV,K_META,K_LEGACY,P_BK,MIGRATIONS,SCHEMA}};
})();

const boot=Store.init(defaults);
let data=boot.data||JSON.parse(JSON.stringify(defaults));
let quoteItems=[], editingId=null, editSnapshot=null, settingsDirty=false, settingsBaseSnap=null;
const $=id=>document.getElementById(id), money=n=>'$'+Math.round(n).toLocaleString('es-MX');
/* save() eliminado: todo guardado pasa por Store.commit (ver capa de datos protegidos) */
function fare(km){let s=data.settings;return Math.max(s.minFare,s.minFare+Math.max(0,Math.ceil((km-s.band)/s.band))*s.step)}
function costs(){let km=(+$('loaded').value||0)*(+$('trips').value||1)+(+$('empty').value||0);let s=data.settings;return km*((s.fuel/s.eff)+s.wear)}
 function fillSelect(){
  const sel=$('itemSelect'),cur=sel.value;sel.replaceChildren();
  data.catalog.forEach(x=>{const opt=document.createElement('option');opt.value=String(x.id);opt.textContent=String(x.name)+' · '+money(x.fee);sel.appendChild(opt)});
  if(cur&&data.catalog.some(x=>String(x.id)===cur))sel.value=cur;
 }
 function renderQuoteItems(){
  const root=$('quoteItems');root.replaceChildren();
  if(!quoteItems.length){const p=document.createElement('p');p.className='muted';p.textContent='Agrega los artículos que transportarás.';root.appendChild(p)}
  quoteItems.forEach((x,i)=>{const row=document.createElement('div');row.className='item';const left=document.createElement('div'),name=document.createElement('b'),detail=document.createElement('div');name.textContent=String(x.qty)+' × '+String(x.name);detail.className='muted';detail.textContent='Nivel '+String(x.level)+' · '+money(x.fee)+' c/u';left.append(name,detail);const right=document.createElement('div'),sum=document.createElement('b'),btn=document.createElement('button');sum.textContent=money(x.qty*x.fee);btn.className='ghost danger';btn.textContent='Quitar';btn.addEventListener('click',()=>removeQuoteItem(i));right.append(sum,btn);row.append(left,right);root.appendChild(row)});
  calculate();
 }
function calculate(){
 let km=+$('loaded').value||0, base=fare(km), handling=quoteItems.reduce((a,x)=>a+x.qty*x.fee,0), stops=(+$('stops').value||0)*data.settings.stopFee;
 let total=Math.max(0,base+handling+stops+(+$('other').value||0)-(+$('discount').value||0));
 $('distancePrice').textContent=money(base);$('handlingPrice').textContent=money(handling+stops);$('quoteTotal').textContent=money(total);
 $('costDetail').textContent='Costo operativo estimado: '+money(costs())+' · Considera kilómetros vacíos y viajes. No incluye impuestos ni pago por tu trabajo.';
 return {base,handling,stops,total,cost:costs()};
}
$('addItem').onclick=()=>{let item=data.catalog.find(x=>x.id===$('itemSelect').value);if(!item)return;let qty=Math.max(1,+$('itemQty').value||1);quoteItems.push({...item,qty});renderQuoteItems()};
$('newCustomFromQuote').onclick=()=>{document.querySelector('[data-tab="catalog"]').click();$('newName').focus()};
$('saveCatalogItem').onclick=async()=>{
  let name=$('newName').value.trim(), fee=+$('newLevel').value, level=fee===0?1:fee===75?2:fee===150?3:4;
  if(!name){notify('Escribe el nombre del artículo.','warn');return}
  const id=editingId, snap=editSnapshot;
  const r=await Store.commit(d=>{
    if(id){let x=d.catalog.find(x=>x.id===id);if(x){x.name=name;x.fee=fee;x.level=level}}
    else d.catalog.push({id:'custom_'+Date.now(),name,fee,level});
  }, id?{conflict:d=>{
    const x=d.catalog.find(x=>x.id===id);
    if(!x)return 'Este artículo fue eliminado desde otra ventana. No se guardó tu cambio.';
    if(snap!==null&&JSON.stringify(x)!==snap)return 'Este artículo cambió en otra ventana mientras lo editabas. No se guardó tu cambio. Revisa los datos actuales y vuelve a tocar «Guardar artículo» si aún quieres reemplazarlos.';
    return null}}:undefined);
  if(!r.ok){if(r.code==='conflicto')syncEditAfterConflict();notifyFail(r);return}
  data=r.data;
  editingId=null;editSnapshot=null;$('newName').value='';$('formTitle').textContent='Agregar artículo personalizado';$('cancelEdit').style.display='none';renderCatalog();fillSelect();
  notify('Artículo guardado.');
};
function renderCatalog(){
 const root=$('catalogList');root.replaceChildren();
 data.catalog.forEach(x=>{const row=document.createElement('div');row.className='item';const left=document.createElement('div'),name=document.createElement('b'),detail=document.createElement('div');name.textContent=String(x.name);detail.className='muted';detail.textContent='Nivel '+String(x.level)+' · Recargo sugerido '+money(x.fee);left.append(name,detail);const right=document.createElement('div'),edit=document.createElement('button'),del=document.createElement('button');edit.className='ghost';edit.textContent='Editar';edit.addEventListener('click',()=>editItem(x.id));del.className='ghost danger';del.textContent='×';del.addEventListener('click',()=>deleteItem(x.id));right.append(edit,del);row.append(left,right);root.appendChild(row)});
}
function editItem(id){let x=data.catalog.find(x=>x.id===id);if(!x)return;editingId=id;editSnapshot=JSON.stringify(x);$('newName').value=x.name;$('newLevel').value=x.fee;$('formTitle').textContent='Editar artículo';$('cancelEdit').style.display='inline-block';window.scrollTo(0,document.body.scrollHeight)}
async function deleteItem(id){if(!confirm('¿Eliminar este artículo del catálogo?'))return;const r=await Store.commit(d=>{d.catalog=d.catalog.filter(x=>x.id!==id)});if(!r.ok){notifyFail(r);return}data=r.data;renderCatalog();fillSelect();notify('Artículo eliminado.')}
$('cancelEdit').onclick=()=>{editingId=null;editSnapshot=null;$('newName').value='';$('formTitle').textContent='Agregar artículo personalizado';$('cancelEdit').style.display='none'};
$('saveJob').onclick=async()=>{
 let c=calculate(), job={id:Date.now(),date:new Date().toLocaleString('es-MX'),loaded:+$('loaded').value||0,empty:+$('empty').value||0,trips:+$('trips').value||1,items:quoteItems.map(x=>({...x})),total:c.total,base:c.base,handling:c.handling+ c.stops,cost:c.cost,other:+$('other').value||0,discount:+$('discount').value||0};
  $('saveJob').disabled=true;
  try{
    const r=await Store.commit(d=>{while(d.jobs.some(j=>j&&j.id===job.id))job.id++;d.jobs.unshift(job)});
    if(!r.ok){notifyFail(r);return}
    data=r.data;renderHistory();notify('Servicio guardado.');
    if(!r.prevOk)notify('Se guardó, pero no se pudo actualizar la copia previa (poco espacio disponible).','warn');
    quoteItems=[];renderQuoteItems();
  }finally{$('saveJob').disabled=false}
};
function renderHistory(){
 const root=$('historyList');root.replaceChildren();if(!data.jobs.length){root.textContent='Aún no hay servicios guardados.';return}
 data.jobs.forEach(j=>{const row=document.createElement('div');row.className='item';const left=document.createElement('div'),date=document.createElement('b'),detail=document.createElement('div'),cost=document.createElement('div'),total=document.createElement('div');date.textContent=String(j.date);detail.className='muted';detail.textContent=String(j.loaded)+' km con carga · '+String(j.trips)+' viaje(s) · '+String((j.items||[]).reduce((a,x)=>a+(Number(x.qty)||0),0))+' artículo(s)';cost.className='muted';cost.textContent='Costo estimado '+money(j.cost)+' · Diferencia antes de otros gastos '+money(j.total-j.cost);left.append(date,detail,cost);total.className='money';total.textContent=money(j.total);row.append(left,total);root.appendChild(row)});
}
function loadSettings(){for(let k of Object.keys(data.settings))if($(k))$(k).value=data.settings[k];settingsDirty=false}
$('saveSettings').onclick=async()=>{
  const keys=Object.keys(data.settings).filter(k=>$(k)), form={}, base=(settingsDirty&&settingsBaseSnap)?settingsBaseSnap:data.settings;
  keys.forEach(k=>{form[k]=+$(k).value||0});
  const changed=keys.filter(k=>form[k]!==base[k]);
  const r=await Store.commit(d=>{changed.forEach(k=>{d.settings[k]=form[k]})},{conflict:d=>{
    const k=changed.find(k=>d.settings[k]!==base[k]&&d.settings[k]!==form[k]);
    return k?'Un ajuste que editaste cambió en otra ventana. No se guardó. Revisa los valores actuales y vuelve a guardar si aún quieres reemplazarlos.':null}});
  if(!r.ok){if(r.code==='conflicto')settingsBaseSnap=JSON.parse(JSON.stringify(data.settings));notifyFail(r);return}
  data=r.data;settingsDirty=false;settingsBaseSnap=null;calculate();notify('Ajustes guardados.');
};
['loaded','empty','trips','stops','other','discount'].forEach(id=>$(id).addEventListener('input',calculate));
$('exportData').onclick=()=>{if(Store.status().placeholder){notify('Modo protegido: no se exporta para no confundir valores de fábrica con tus datos. Descarga las copias desde Ajustes > Protección de datos.','error');return}let blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='TNZ_FLETES_respaldo.json';a.click();URL.revokeObjectURL(a.href)};
$('importData').onchange=async e=>{try{let x=JSON.parse(await e.target.files[0].text());if(!x.settings||!x.catalog||!x.jobs)throw 0;
  const r=await Store.commit(d=>{d.settings=(x.settings&&typeof x.settings==='object'&&!Array.isArray(x.settings))?Object.assign({},defaults.settings,x.settings):x.settings;d.catalog=x.catalog;d.jobs=x.jobs});
  if(!r.ok){notify('No se pudo importar el respaldo. '+r.message,'error');return}
  data=r.data;fillSelect();renderCatalog();renderHistory();loadSettings();notify('Respaldo importado. Tus datos anteriores quedaron como «copia previa» (Ajustes > Protección de datos) por si quieres deshacerlo.')}catch(err){notify('No se pudo importar el respaldo.','error')}};
document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>{document.querySelectorAll('nav button').forEach(x=>x.classList.remove('active'));document.querySelectorAll('section').forEach(x=>x.classList.remove('active'));b.classList.add('active');$(b.dataset.tab).classList.add('active')});
fillSelect();renderCatalog();renderHistory();loadSettings();renderQuoteItems();

/* =====================================================================
   AVISOS, PROTECCIÓN DE DATOS Y SINCRONÍA ENTRE VENTANAS (Fase 2 · Bloque 1)
   ===================================================================== */
function notify(text,type,sticky){
 const box=$('toasts'); if(!box)return;
 type=type||'ok';
 for(const t of box.children){if(t.dataset.text===text)return}
 const el=document.createElement('div'); el.className='toast '+type; el.dataset.text=text;
 const sp=document.createElement('span'); sp.textContent=text;
 const b=document.createElement('button'); b.type='button'; b.textContent='Entendido';
 const close=()=>{if(el.parentNode)el.parentNode.removeChild(el)};
 b.onclick=close; el.appendChild(sp); el.appendChild(b); box.appendChild(el);
 while(box.children.length>3)box.removeChild(box.firstChild);
 if(type==='ok'&&!sticky)setTimeout(close,4500);
}
function notifyFail(r){notify(r.message,r.code==='conflicto'?'warn':'error')}
const pl=(n,s,p)=>n+' '+(n===1?s:p);
function fmtDate(iso){try{return iso?new Date(iso).toLocaleString('es-MX'):'—'}catch(e){return '—'}}
function refreshAll(){fillSelect();renderCatalog();renderHistory();calculate();if(!settingsDirty)loadSettings();renderProtection()}
function cancelEditUI(){editingId=null;editSnapshot=null;$('newName').value='';$('formTitle').textContent='Agregar artículo personalizado';$('cancelEdit').style.display='none'}
function syncEditAfterConflict(){
 const x=editingId&&data.catalog.find(x=>x.id===editingId);
 if(!x)cancelEditUI(); else editSnapshot=JSON.stringify(x);
}
function afterExternalChange(){
 if(!editingId)return;
 const x=data.catalog.find(x=>x.id===editingId);
 if(!x){cancelEditUI();notify('El artículo que editabas fue eliminado desde otra ventana. Se canceló la edición.','warn')}
 else if(editSnapshot!==null&&JSON.stringify(x)!==editSnapshot)notify('El artículo que editas cambió en otra ventana. Al guardar se te pedirá confirmar.','warn');
}

const COPY_LABEL={prev:'Copia previa (antes del último cambio)',premigracion:'Copia original antes de migrar (v2.1.0)',danado:'Datos dañados apartados',deriva:'Cambios de una versión anterior'};
function downloadText(name,text){
 const blob=new Blob([text],{type:'application/json'}),a=document.createElement('a');
 a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
async function onRestoreCopy(c){
 if(!confirm('¿Restaurar esta copia?\n\nLos datos actuales pasarán a ser la «copia previa», así que podrás deshacerlo.'))return;
 const r=await Store.restoreCopy(c.id);
 if(!r.ok){notifyFail(r);return}
 data=r.data;refreshAll();notify('Copia restaurada.');
}
function renderProtection(){
 if(!$('protCard'))return;
 const s=Store.status(), prot=s.mode!=='ok';
 // Banner superior (no bloquea la pantalla)
 const bn=$('protBanner');
 if(prot||s.drift){
  bn.hidden=false;bn.className=prot?'err':'warn';
  $('protBannerText').textContent=prot?('⚠ '+s.message):'Una versión anterior de la app guardó cambios después de actualizar. Se apartó una copia para que no se pierdan. Revísala en Ajustes > Protección de datos.';
 }else bn.hidden=true;
 // Tarjeta
 $('protState').textContent=prot?'MODO PROTEGIDO':('Datos íntegros ✓'+(s.warnings.length?' ('+s.warnings.length+' aviso'+(s.warnings.length>1?'s':'')+')':''));
 $('protSchema').textContent='v'+s.schema+(s.rev?' · cambio #'+s.rev:'');
 $('protCounts').textContent=(prot&&s.placeholder)?'—':pl(data.jobs.length,'servicio','servicios')+' · '+pl(data.catalog.length,'artículo','artículos');
 $('protSaved').textContent=(prot&&s.placeholder)?'—':fmtDate(s.savedAt);
 const kb=Math.round(Store.usage().chars/1024);
 $('protUsage').textContent=kb+' KB de ≈5,120 KB'+(kb>3584?' · casi lleno':'');
 const pr=$('protReason');pr.hidden=!prot&&!s.drift;pr.textContent=prot?s.message:'Se apartó una copia de los cambios hechos por una versión anterior (ver lista).';
 $('protRewrite').hidden=!(prot&&!s.placeholder);
 $('protFresh').hidden=!(prot&&(s.reason==='danado'||s.reason==='faltantes'));
 // Lista de copias (se construye con textContent: sin HTML de terceros)
 const box=$('protCopies');box.textContent='';
 const list=Store.copies();
 if(!list.length){const p=document.createElement('p');p.className='muted';p.textContent='Aún no hay copias. Se crean solas al guardar y antes de migrar.';box.appendChild(p)}
 list.forEach(c=>{
  const row=document.createElement('div');row.className='copy';
  const t=document.createElement('b');t.textContent=COPY_LABEL[c.kind]||c.kind;row.appendChild(t);
  const m=document.createElement('div');m.className='muted';
  m.textContent=[fmtDate(c.createdAt),c.valid?(pl(c.jobs,'servicio','servicios')+' · '+pl(c.catalog,'artículo','artículos')):'no se puede leer como datos válidos'].join(' · ');row.appendChild(m);
  const a=document.createElement('div');a.className='copyActions';
  const mk=(txt,cls,fn)=>{const b=document.createElement('button');b.type='button';b.className='ghost tap '+(cls||'');b.textContent=txt;b.onclick=fn;a.appendChild(b)};
  mk('Descargar','',()=>{const raw=Store.rawOf(c.id);if(raw==null){notify('Esa copia ya no existe.','warn');return}downloadText('TNZ_FLETES_copia_'+c.kind+'_'+new Date().toISOString().slice(0,10)+(c.valid?'.json':'.txt'),raw)});
  if(c.valid)mk('Restaurar','',()=>onRestoreCopy(c));
  if(c.deletable)mk('Eliminar','danger',()=>{if(!confirm('¿Eliminar esta copia apartada? No se puede deshacer.'))return;Store.deleteCopy(c.id);renderProtection()});
  row.appendChild(a);box.appendChild(row);
 });
}
document.querySelector('[data-tab="settings"]').addEventListener('click',()=>renderProtection());
$('protBannerGo').onclick=()=>{document.querySelector('[data-tab="settings"]').click();$('protCard').scrollIntoView()};
$('protVerify').onclick=()=>{
 const rep=Store.verify();
 $('protMsg').textContent=rep.map(x=>(x.ok?'✓ ':'✗ ')+x.text).join('\n');
 notify(rep.every(x=>x.ok)?'Verificación completa: todo en orden.':'La verificación encontró puntos a revisar (ver detalle).',rep.every(x=>x.ok)?'ok':'warn');
 renderProtection();
};
$('protRewrite').onclick=async()=>{
 if(!confirm('¿Guardar de nuevo los datos que tienes abiertos en esta pantalla?\n\nSe usarán como datos vigentes. Lo que había guardado queda como copia apartada.'))return;
 const r=await Store.recover(data);
 if(!r.ok){notifyFail(r);return}
 data=r.data;refreshAll();notify('Datos guardados de nuevo.');
};
$('protFresh').onclick=async()=>{
 if(!confirm('¿Empezar con datos nuevos?\n\nSe creará una base con valores de fábrica. Los datos dañados quedan guardados como copia apartada y podrás descargarlos o restaurarlos después.'))return;
 const r=await Store.recover(JSON.parse(JSON.stringify(defaults)));
 if(!r.ok){notifyFail(r);return}
 data=r.data;refreshAll();notify('Se empezó con datos nuevos. La copia anterior sigue apartada.');
};
['minFare','band','step','fuel','eff','wear','stopFee'].forEach(id=>{const e=$(id);if(e)e.addEventListener('input',()=>{if(!settingsDirty)settingsBaseSnap=JSON.parse(JSON.stringify(data.settings));settingsDirty=true})});

// Sincronía entre ventanas (app instalada y pestañas de Chrome)
Store.onChange((t,payload)=>{
 if(t==='guardado'){setTimeout(renderProtection,0)}
 else if(t==='externo'){data=payload;refreshAll();afterExternalChange();notify('Se actualizaron los datos desde otra ventana.')}
 else renderProtection();
});
addEventListener('storage',e=>{if(e.key===null||String(e.key).indexOf('tnzfletes:')===0||e.key==='tnzData'){Store.refresh();renderProtection()}});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')Store.refresh()});
addEventListener('pageshow',()=>Store.refresh());
addEventListener('focus',()=>Store.refresh());

renderProtection();
if(boot.justMigrated)notify('Tus datos se migraron al sistema protegido. La copia original se conservó intacta.');

/* ---------- Fase 1: PWA (sin cambios) ---------- */
/* Fase 1: PWA (instalacion, sin conexion, actualizaciones) */
(function(){
 const $=id=>document.getElementById(id), set=(id,t)=>{const e=$(id);if(e)e.textContent=t};
 const msg=t=>set('pwaMsg',t);
 const standalone=()=>matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
 let reg=null, installEvt=null, reloading=false;
 const hadController=!!(navigator.serviceWorker&&navigator.serviceWorker.controller);

 function net(){const off=!navigator.onLine;$('netBadge').hidden=!off;set('pwaNet',off?'Sin conexión':'Con conexión')}
 addEventListener('online',net);addEventListener('offline',net);net();

 function installUI(){
  if(standalone()){set('pwaInstall','Instalada ✓');$('btnInstall').hidden=true;$('pwaHelp').hidden=true}
  else if(installEvt){set('pwaInstall','Lista para instalar');$('btnInstall').hidden=false;$('pwaHelp').hidden=true}
  else{set('pwaInstall','No instalada');$('btnInstall').hidden=true;$('pwaHelp').hidden=false}
 }
 addEventListener('beforeinstallprompt',e=>{e.preventDefault();installEvt=e;installUI()});
 addEventListener('appinstalled',()=>{installEvt=null;set('pwaInstall','Instalada ✓');$('btnInstall').hidden=true;$('pwaHelp').hidden=true;msg('Aplicación instalada. Ya puedes abrirla desde tu pantalla principal.')});
 $('btnInstall').onclick=async()=>{if(!installEvt)return;installEvt.prompt();try{await installEvt.userChoice}catch(e){}installEvt=null;installUI()};
 installUI();

 function showUpdate(worker){
  const bar=$('updateBar');bar.hidden=false;
  $('btnUpdateNow').onclick=()=>{$('btnUpdateNow').disabled=true;worker.postMessage({type:'SKIP_WAITING'})};
  $('btnUpdateLater').onclick=()=>{bar.hidden=true};
 }
 function watch(r){
  if(r.waiting&&navigator.serviceWorker.controller)showUpdate(r.waiting);
  r.addEventListener('updatefound',()=>{
   const w=r.installing;if(!w)return;
   w.addEventListener('statechange',()=>{if(w.state==='installed'&&navigator.serviceWorker.controller)showUpdate(w)});
  });
 }

 $('btnCheckUpdate').onclick=async()=>{
  if(!reg){msg('La función sin conexión no está activa en este momento.');return}
  if(!navigator.onLine){msg('Sin conexión: no se puede buscar actualizaciones.');return}
  msg('Buscando…');
  try{await reg.update()}catch(e){msg('No se pudo comprobar. Intenta de nuevo con mejor señal.');return}
  if(reg.waiting){showUpdate(reg.waiting);msg('Hay una versión nueva disponible.')}
  else if(reg.installing){msg('Descargando versión nueva… aparecerá un aviso al terminar.')}
  else msg('Ya tienes la versión más reciente.');
 };

 function versionUI(){
  const c=navigator.serviceWorker.controller;
  if(!c){set('pwaVersion','—');return}
  const ch=new MessageChannel();ch.port1.onmessage=e=>set('pwaVersion',e.data);
  c.postMessage({type:'GET_VERSION'},[ch.port2]);
 }

 if(!('serviceWorker' in navigator)||!(location.protocol==='https:'||location.hostname==='localhost')){
  set('pwaOffline','No disponible');set('pwaVersion','—');
  msg(location.protocol==='file:'?'Estás abriendo el archivo directamente. Para instalar y usar sin conexión, abre la dirección HTTPS publicada (GitHub Pages).':'Este navegador o esta dirección no permite el modo sin conexión (se requiere HTTPS).');
 }else{
  navigator.serviceWorker.addEventListener('controllerchange',()=>{if(hadController&&!reloading){reloading=true;location.reload()}else versionUI()});
  window.addEventListener('load',()=>{
   navigator.serviceWorker.register('sw.js',{scope:'./',updateViaCache:'none'}).then(r=>{
    reg=r;watch(r);r.update().catch(()=>{});
   }).catch(err=>{set('pwaOffline','Error');msg('No se pudo activar el modo sin conexión: '+err.message)});
   navigator.serviceWorker.ready.then(()=>{set('pwaOffline','Lista ✓');versionUI()});
  });
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&reg&&navigator.onLine)reg.update().catch(()=>{})});
 }

 if(navigator.storage&&navigator.storage.persist){
  navigator.storage.persisted().then(p=>p||navigator.storage.persist()).then(p=>set('pwaStorage',p?'Protegidos ✓':'Sin protección extra · haz respaldos')).catch(()=>set('pwaStorage','No disponible'));
 }else set('pwaStorage','No disponible');
})();
