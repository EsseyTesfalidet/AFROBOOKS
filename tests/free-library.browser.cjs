const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright'),{build}=require('esbuild');
const fs=require('node:fs'),http=require('node:http'),assert=require('node:assert/strict');
async function main(){
  const catalog=JSON.parse(fs.readFileSync('content/free-library/catalog.json','utf8'));
  const title=catalog.find(item=>item.id==='i-like-to-read'),classic=catalog.find(item=>item.id==='the-time-machine');
  const bundle=await build({bundle:true,write:false,platform:'browser',format:'iife',loader:{'.css':'empty'},define:{'process.env.NODE_ENV':'"production"'},stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
    import React from 'react';import {createRoot} from 'react-dom/client';
    import FreeReadGate from './components/free/FreeReadGate';import Listen from './components/free/FreeListenButton';import Library from './components/free/FreeSavedShelf';import Player from './components/listen/AudioPlayer';import Catalog from './components/free/FreeCatalog';
    import {useAuthStore} from './store/authStore';import {useReaderStore} from './store/readerStore';
    window.login=uid=>useAuthStore.setState({firebaseUser:uid?{uid}:null,userProfile:uid?{uid,role:'buyer',status:'active'}:null,loading:false});window.login(null);useReaderStore.getState().setReadingMode('pages');
    const query=new URLSearchParams(location.search);const title=query.has('classic')?${JSON.stringify(classic)}:${JSON.stringify(title)};const audio=query.has('audio');createRoot(document.getElementById('root')).render(query.has('catalog')?<Catalog/>:audio?<><Listen title={title}/><Library/><Player/></>:<FreeReadGate title={title}/>);
  `},plugins:[{name:'boundaries',setup(builder){
    builder.onResolve({filter:/^next\/(link|image|navigation)$/},args=>({path:args.path,namespace:'fixture'}));
    builder.onResolve({filter:/^@\/lib\/firebase\/request$/},()=>({path:'request',namespace:'fixture'}));
    builder.onResolve({filter:/^@\/lib\/firebase\/firestore$/},()=>({path:'firestore',namespace:'fixture'}));
    builder.onResolve({filter:/^@\/components\/buyer\/BuyerHeader$/},()=>({path:'header',namespace:'fixture'}));
    builder.onResolve({filter:/^@\/hooks\/useInstalledApp$/},()=>({path:'installed',namespace:'fixture'}));
    builder.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({resolveDir:process.cwd(),loader:'jsx',contents:path==='next/link'?`import React from 'react';export default function Link({children,...props}){return <a {...props}>{children}</a>}`:path==='next/image'?`import React from 'react';export default function Image({fill,priority,unoptimized,quality,sizes,...props}){return <img {...props}/>}`:path==='next/navigation'?`const router={push:path=>window.navigation=path,replace:path=>window.navigation=path};export const useRouter=()=>router;export const usePathname=()=>'/free/i-like-to-read';`:path==='header'?'export default function Header(){return null;}':path==='installed'?'export const useInstalledApp=()=>false;':path==='firestore'?`const reject=()=>{throw Error('Free reading touched the paid-book Firestore path')};export const getChapters=reject,getPreviewChapters=reject,getReadingProgress=reject,saveReadingProgress=reject;`:`
      import {useAuthStore} from '@/store/authStore';async function call(url,options={}){const response=await fetch(url,{...options,headers:{...options.headers,'X-Fixture-Uid':useAuthStore.getState().firebaseUser?.uid||''}});const data=await response.json();if(!response.ok)throw Error(data.error);return data}export const authenticatedGet=url=>call(url);export const authenticatedPost=(url,data)=>call(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
    `}));
  }}]});
  const css=(await require('postcss')([require('tailwindcss')]).process(fs.readFileSync('app/globals.css','utf8').replace(/^@import.*$/gm,''),{from:'app/globals.css'})).css+fs.readFileSync('components/reader/reader.css','utf8')+fs.readFileSync('components/reader/reader-mobile.css','utf8')+fs.readFileSync('components/listen/listen.css','utf8');
  const states=new Map(),calls=[];const {Mp3Encoder}=await import('@breezystack/lamejs');const encoder=new Mp3Encoder(1,22050,128),chunks=[];for(let start=0;start<44100;start+=1152)chunks.push(Buffer.from(encoder.encodeBuffer(Int16Array.from({length:Math.min(1152,44100-start)},(_,i)=>Math.round(Math.sin((start+i)*440*Math.PI*2/22050)*5000)))));chunks.push(Buffer.from(encoder.flush()));const mp3=Buffer.concat(chunks);
  const server=http.createServer((request,response)=>{
    if(request.url==='/app.js'){response.setHeader('Content-Type','application/javascript');return response.end(bundle.outputFiles[0].text);}
    if(/^\/free-library\/covers\/\d{4}\.jpg$/.test(request.url)){const file='public'+request.url;if(fs.existsSync(file)){response.setHeader('Content-Type','image/jpeg');return response.end(fs.readFileSync(file));}response.statusCode=404;return response.end();}
    if(request.url.startsWith('/api/')){
      const uid=request.headers['x-fixture-uid']||'';calls.push({path:request.url,uid,method:request.method});response.setHeader('Content-Type','application/json');if(!uid){response.statusCode=401;return response.end(JSON.stringify({error:'Sign in first.'}));}
      if(!request.url.startsWith('/api/free')){response.statusCode=500;return response.end(JSON.stringify({error:'Paid API used by free content.'}));}
      if(request.method==='POST'){let body='';request.on('data',chunk=>body+=chunk);return request.on('end',()=>{const value=JSON.parse(body);assert.equal(value.expectedUid,uid);states.set(uid,{...states.get(uid),...(value.progress.currentChapter?{reading:value.progress}:{}),...(value.progress.seconds!==undefined?{seconds:value.progress.seconds}:{})});response.end('{"ok":true}');});}
      const url=new URL(request.url,'http://localhost');const view=url.searchParams.get('view');
      if(view==='library')return response.end(JSON.stringify({entries:states.has(uid)?[{id:'i-like-to-read'}]:[]}));
      if(view==='progress')return response.end(JSON.stringify({progress:states.get(uid)?.reading||null}));
      if(view==='playback'&&url.searchParams.get('id')==='the-time-machine'){
        const tracks=[{id:'main',title:'Chapter 1',url:'https://www.archive.org/download/timemachine_sjm_librivox/fixture-first.mp3',durationSeconds:2},{id:'part-1',title:'Chapter 2',url:'https://www.archive.org/download/timemachine_sjm_librivox/fixture-second.mp3',durationSeconds:2},{id:'part-2',title:'Chapter 3',url:'https://www.archive.org/download/timemachine_sjm_librivox/fixture-third.mp3',durationSeconds:2}];
        return response.end(JSON.stringify({title:{id:'free-the-time-machine',title:classic.title,creatorName:'Mark Nelson',category:'Audiobooks',ready:true,durationSeconds:6,mainDurationSeconds:2,mainTitle:'Chapter 1',parts:tracks.slice(1).map(track=>({...track,bytes:0,ready:true})),coverUrl:''},url:tracks[0].url,seconds:0,expiresAt:Date.now()+3600000,expanded:true,partId:'main',partStartSeconds:0,publicSource:{id:classic.id,tracks,sourceUrl:classic.audioSourceUrl,license:classic.license,licenseUrl:classic.licenseUrl,attribution:classic.attribution}}));
      }
      if(view==='playback'){states.set(uid,states.get(uid)||{});const tracks=[{id:'main',title:'Full story',url:'https://storage.googleapis.com/test/free-library/assets/audio/i-like-to-read.mp3?X-Goog-Signature=fixture',durationSeconds:34.927}];return response.end(JSON.stringify({title:{id:'free-i-like-to-read',title:title.title,creatorName:'Darshan Soni',category:'Audiobooks',ready:true,durationSeconds:34.927,mainDurationSeconds:34.927,mainTitle:'Full story',parts:[],coverUrl:''},url:tracks[0].url,seconds:states.get(uid).seconds||0,expiresAt:Date.now()+3600000,expanded:true,publicSource:{id:title.id,tracks,sourceUrl:title.sourceUrl,license:title.license,licenseUrl:title.licenseUrl,attribution:title.attribution}}));}
      states.set(uid,states.get(uid)||{});return response.end(JSON.stringify({chapters:[{id:'one',chapterNumber:1,title:'First chapter',content:'<p>First free chapter for everyone with an account.</p>',isPreview:true},{id:'two',chapterNumber:2,title:'Second chapter',content:'<p>Second free chapter. There is no purchase gate here.</p>',isPreview:true}]}));
    }
    response.setHeader('Content-Type','text/html');response.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style><div id="root"></div><script src="/app.js"></script>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base=`http://127.0.0.1:${server.address().port}`;const browser=await chromium.launch({headless:true,...(process.env.EDGE_PATH?{executablePath:process.env.EDGE_PATH}:{})});
  try{
    const page=await browser.newPage({viewport:{width:390,height:844}});const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.route('https://storage.googleapis.com/test/**',route=>route.fulfill({status:200,contentType:'audio/mpeg',headers:{'Access-Control-Allow-Origin':'*'},body:mp3}));
    await page.route('https://www.archive.org/download/timemachine_sjm_librivox/**',route=>route.fulfill({status:200,contentType:'audio/mpeg',body:mp3}));
    await page.goto(base);await page.getByRole('heading',{name:'Sign in to read for free.'}).waitFor();assert.equal(calls.length,0,'guest cannot fetch a free chapter');
    await page.evaluate(()=>window.login('alice'));await page.getByText('First free chapter for everyone with an account.').waitFor();
    await page.getByRole('button',{name:'Chapters',exact:true}).click();await page.getByRole('button',{name:/2.*Second chapter/}).click();await page.getByText('Second free chapter. There is no purchase gate here.').waitFor();
    await page.waitForFunction(()=>false,{},{timeout:700}).catch(()=>{});assert.equal(states.get('alice')?.reading?.currentChapter,2);
    await page.evaluate(()=>window.login('bob'));await page.getByText('First free chapter for everyone with an account.').waitFor();
    await page.evaluate(()=>{localStorage.clear();window.login('alice');});await page.getByText('Second free chapter. There is no purchase gate here.').waitFor();
    await page.evaluate(()=>window.login(null));await page.getByRole('heading',{name:'Sign in to read for free.'}).waitFor();assert.equal(await page.getByText('Second free chapter. There is no purchase gate here.').count(),0);
    await page.goto(base+'?audio');await page.getByRole('button',{name:'Sign in to listen free'}).click();assert.match(await page.evaluate(()=>window.navigation),/^\/login\?redirect=/);assert.equal(await page.locator('audio').count(),0);
    await page.evaluate(()=>window.login('alice'));await page.getByRole('button',{name:'Listen free',exact:true}).click();await page.waitForFunction(()=>document.querySelector('audio')?.currentTime>.05);await page.locator('audio').evaluate(node=>node.pause());
    await page.getByRole('button',{name:'Listen free',exact:true}).waitFor();assert.ok(states.get('alice').seconds>=0);
    for(const width of [320,390,844,1280]){await page.setViewportSize({width,height:width===844?390:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`player fits ${width}px`);}
    await page.evaluate(()=>window.login('bob'));await page.waitForFunction(()=>!document.querySelector('audio'));
    await page.goto(base+'?audio&classic');await page.evaluate(()=>window.login('alice'));await page.getByRole('button',{name:'Listen free',exact:true}).click();await page.waitForFunction(()=>document.querySelector('audio')?.currentTime>.05);await page.locator('audio').evaluate(node=>node.pause());
    await page.getByRole('button',{name:'Next recording',exact:true}).click();await page.waitForFunction(()=>document.querySelector('audio')?.src.includes('fixture-second.mp3'));await page.locator('audio').evaluate(node=>node.pause());
    await page.getByRole('button',{name:'Previous recording',exact:true}).click();await page.waitForFunction(()=>document.querySelector('audio')?.src.includes('fixture-first.mp3'));await page.locator('audio').evaluate(node=>node.pause());
    await page.evaluate(()=>window.login(null));await page.waitForFunction(()=>!document.querySelector('audio'));
    await page.goto(base+'?catalog');await page.getByRole('status').getByText('70 free titles',{exact:true}).waitFor();assert.equal(await page.locator('article').count(),70);
    await page.getByRole('button',{name:'Classics',exact:true}).click();await page.getByRole('status').getByText('40 free titles',{exact:true}).waitFor();
    for(const width of [320,390,844,1280]){await page.setViewportSize({width,height:width===844?390:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`classic covers and audio labels fit ${width}px`);}
    await page.getByRole('searchbox').fill('du bois');await page.getByRole('status').getByText('4 free titles',{exact:true}).waitFor();
    await page.getByRole('searchbox').clear();await page.getByRole('button',{name:'All titles',exact:true}).click();await page.getByRole('button',{name:'Audiobooks',exact:true}).click();await page.getByRole('status').getByText('40 free titles',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Read & listen',exact:true}).click();await page.getByRole('combobox',{name:'Free collection language'}).selectOption('Tigrinya');await page.getByRole('status').getByText('1 free title',{exact:true}).waitFor();
    for(const width of [320,390,844,1280]){await page.setViewportSize({width,height:width===844?390:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`catalog fits ${width}px`);}
    assert.equal(calls.some(call=>!call.uid),false);assert.equal(calls.some(call=>!call.path.startsWith('/api/free')),false);assert.deepEqual(errors,[]);
    console.log('PASS mandatory sign-in, full chapters, account-isolated cloud resume, complete audiobook chapter switching, 70-title search/category/language filters, logout cleanup and responsive layouts.');
  }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
