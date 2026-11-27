const {test}=require('node:test'),assert=require('node:assert/strict'),{build}=require('esbuild'),vm=require('node:vm'),path=require('node:path'),{createRequire}=require('node:module');
const {NextRequest}=require('next/server');
test('free reading/playback requires a real account, respects regions and isolates cloud progress',async()=>{
  let storageReads=0;const states=new Map();
  const db={doc(key){return {get:async()=>key.startsWith('users/')?{exists:true,data:()=>({role:'buyer',status:'active'})}:{exists:states.has(key),data:()=>states.get(key)},set:async value=>{states.set(key,{...states.get(key),...value});}};},collection(prefix){return {doc(id){return db.doc(prefix+'/'+id);},orderBy(){return this;},limit(){return this;},get:async()=>({docs:[...states.entries()].filter(([key])=>key.startsWith(prefix+'/')).map(([key,value])=>({id:key.split('/').pop(),data:()=>value}))})};}};
  const fixture={getAdminDb:async()=>db,getAdminAuth:async()=>({verifyIdToken:async token=>{if(!['alice','bob'].includes(token))throw Error('invalid');return {uid:token};}}),getAdminBucket:async()=>({file(key){return {download:async()=>{storageReads++;return [Buffer.from(JSON.stringify({chapters:[{id:'one',chapterNumber:1,title:'One',content:'<p>Full free content</p>',isPreview:true},{id:'two',chapterNumber:2,title:'Two',content:'<p>Second chapter</p>',isPreview:true}],tracks:[{id:'main',title:'Full story',url:'/free-library/audio/i-like-to-read.mp3',durationSeconds:35}]}))];},getSignedUrl:async()=>['https://storage.googleapis.com/test/'+key+'?X-Goog-Signature=fixture']};}})};
  const bundle=await build({bundle:true,write:false,platform:'node',format:'cjs',packages:'external',stdin:{resolveDir:process.cwd(),loader:'ts',contents:"export {GET,POST} from './app/api/free/route';"},plugins:[{name:'boundaries',setup(builder){
    builder.onResolve({filter:/^@\/lib\/firebase\/admin$/},()=>({path:'admin',namespace:'fixture'}));
    builder.onResolve({filter:/^@\/lib\/server\/watch$/},()=>({path:'limit',namespace:'fixture'}));
    builder.onResolve({filter:/^server-only$/},()=>({path:'server',namespace:'fixture'}));
    builder.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({loader:'js',contents:path==='admin'?'export const getAdminDb=()=>globalThis.fixture.getAdminDb();export const getAdminBucket=()=>globalThis.fixture.getAdminBucket();export const getAdminAuth=()=>globalThis.fixture.getAdminAuth();':path==='limit'?'export const watchRateLimit=async()=>{};':'export {};'}));
  }}]});
  const loaded={exports:{}};vm.runInNewContext(bundle.outputFiles[0].text,{module:loaded,exports:loaded.exports,require:createRequire(path.join(process.cwd(),'package.json')),fixture,console,Buffer,process,URL,TextEncoder,TextDecoder,setTimeout,clearTimeout});
  const {GET,POST}=loaded.exports;
  const request=(url,uid,country='US')=>new NextRequest('https://afrobs.com'+url,{headers:{...(uid?{authorization:'Bearer '+uid}:{}),...(country?{'x-vercel-ip-country':country}:{})}});
  for(const view of ['read','playback','progress','library']){const result=await GET(request('/api/free?view='+view+'&id=i-like-to-read'));assert.equal(result.status,401);assert.doesNotMatch(await result.text(),/Full free content|Signature|chapters/);}
  assert.equal(storageReads,0,'anonymous requests never read private content');
  const forged=new NextRequest('https://afrobs.com/api/free?view=read&id=i-like-to-read',{headers:{cookie:'ab_uid=alice; ab_role=admin'}});assert.equal((await GET(forged)).status,401);assert.equal(storageReads,0);
  const invalid=await GET(request('/api/free?view=read&id=..%2Fprivate','alice'));assert.equal(invalid.status,404);assert.equal(storageReads,0);
  const region=await GET(request('/api/free?view=read&id=aesops-fables','alice','ER'));assert.equal(region.status,403);assert.equal(storageReads,0);
  const unknown=await GET(request('/api/free?view=read&id=aesops-fables','alice',''));assert.equal(unknown.status,403);
  const read=await GET(request('/api/free?view=read&id=i-like-to-read','alice'));assert.equal(read.status,200);assert.equal((await read.json()).chapters.length,2);assert.match(read.headers.get('cache-control'),/no-store/);
  const playback=await GET(request('/api/free?view=playback&id=i-like-to-read','alice'));assert.equal(playback.status,200);const payload=await playback.json();assert.match(payload.url,/free-library\/assets\/audio\//);assert.equal(payload.sessionId,null);assert.ok(payload.publicSource);
  const post=(uid,expectedUid)=>new NextRequest('https://afrobs.com/api/free',{method:'POST',headers:{authorization:'Bearer '+uid,'content-type':'application/json',origin:'https://afrobs.com'},body:JSON.stringify({id:'i-like-to-read',expectedUid,progress:{currentChapter:2,percentComplete:40,positionUpdatedAt:Date.now()}})});
  assert.equal((await POST(post('alice','alice'))).status,200);assert.equal(states.get('freeLibrary/alice/titles/i-like-to-read').reading.currentChapter,2);
  assert.equal((await POST(post('bob','alice'))).status,409);assert.equal(states.has('freeLibrary/bob/titles/i-like-to-read'),false);
  const other=await GET(request('/api/free?view=library','bob'));assert.equal((await other.json()).entries.length,0);
  const own=await GET(request('/api/free?view=progress&id=i-like-to-read','alice'));assert.equal((await own.json()).progress.currentChapter,2);
  assert.equal([...states.keys()].some(key=>/^(orders|library|audioEntitlements)\//.test(key)),false,'free access creates no purchase or paid entitlement');
});
