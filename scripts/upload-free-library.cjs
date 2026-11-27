// Upload reviewed staging files to the existing private bucket. This is an
// explicit maintenance command, not a public upload or a deployment hook.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
require('@next/env').loadEnvConfig(process.cwd());require('tsx/cjs');
const {getAdminBucket,getAdminDb}=require('../lib/firebase/admin.ts');
async function main(){
  const db=await getAdminDb();assert.equal(db.projectId,'campusconnect-fecb1','Unexpected Firebase project');
  const bucket=await getAdminBucket(),manifest=JSON.parse(fs.readFileSync('content/free-library/catalog.json','utf8'));
  const files=manifest.map(title=>({source:path.resolve('.vercel/free-library/books',title.id+'.json'),target:`free-library/books/${title.id}.json`,type:'application/json'}));
  function add(folder){for(const file of fs.readdirSync(folder,{withFileTypes:true})){const name=path.join(folder,file.name);if(file.isDirectory())add(name);else{const relative=path.relative(path.resolve('.vercel/free-library/assets'),name).replaceAll('\\','/');assert.match(relative,/^(?:images\/\d{4}\/\d{2}\.jpg|audio\/[a-z0-9-]+\.mp3)$/);files.push({source:name,target:'free-library/assets/'+relative,type:relative.endsWith('.jpg')?'image/jpeg':'audio/mpeg'});}}}
  add(path.resolve('.vercel/free-library/assets'));
  for(const file of files){assert.ok(fs.statSync(file.source).size<6_000_000,'Staged file is too large');await bucket.upload(file.source,{destination:file.target,resumable:false,metadata:{contentType:file.type,cacheControl:'private, no-store',metadata:{afronarraFreeLibrary:'true'}}});}
  // Public access to the raw book must remain denied. Playback uses expiring
  // signed links issued only after the app verifies a real account.
  const response=await fetch(`https://storage.googleapis.com/${bucket.name}/free-library/books/${manifest[0].id}.json`,{method:'GET',headers:{Range:'bytes=0-1'}});
  assert.ok([401,403,404].includes(response.status),'Raw book is unexpectedly public');await response.body?.cancel();
  console.log(JSON.stringify({uploaded:files.length,books:manifest.length,rawBookAnonymousStatus:response.status,private:true}));
}
main().catch(error=>{console.error(error.message);process.exitCode=1});
