// Explicit maintenance command, never part of build/start. Review source rights
// before changing this small allowlist. No seller records or payments are used.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {parseDocument, DomUtils} = require('htmlparser2');
const sanitizeHtml = require('sanitize-html');
const root = path.resolve('content/free-library'), assets = path.resolve('.vercel/free-library/assets'), staging = path.resolve('.vercel/free-library/books');
const escape = value => value.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
async function fetchBytes(url, maximum = 6_000_000) {
  const response = await fetch(url,{signal:AbortSignal.timeout(30000),headers:{'User-Agent':'AfroNarra-open-content-curation'}});
  assert.ok(response.ok,`Source unavailable: ${new URL(url).hostname}`);
  const bytes=Buffer.from(await response.arrayBuffer()); assert.ok(bytes.length<=maximum,'Source exceeds its size limit'); return bytes;
}
async function text(url) { return (await fetchBytes(url)).toString('utf8'); }
async function revision(repo) { return JSON.parse(await text(`https://api.github.com/repos/${repo}/commits/HEAD`)).sha; }
const nodes = (doc,test) => DomUtils.findAll(test,doc.children);
const clean = value => sanitizeHtml(value,{allowedTags:['p','em','strong','i','b','blockquote','ul','ol','li','br'],allowedAttributes:{}});
async function main() {
  fs.mkdirSync(root,{recursive:true});fs.mkdirSync(staging,{recursive:true});fs.mkdirSync('public/free-library/covers',{recursive:true});fs.mkdirSync(path.join(assets,'images'),{recursive:true});fs.mkdirSync(path.join(assets,'audio'),{recursive:true});
  const asp='global-asp/asp-source', aspRevision=await revision(asp), classicRepo='standardebooks/aesop_fables_v-s-vernon-jones', classicRevision=await revision(classicRepo);
  const catalog=[];
  for(const entry of [
    {id:'a-very-tall-man',number:'0001',file:'0001_a-very-tall-man.md',language:'English',code:'en',author:'Cornelius Gulere',illustrator:'Catherine Groenewald'},
    {id:'i-like-to-read',number:'0087',file:'0087_i-like-to-read.md',language:'English',code:'en',author:'Letta Machoga',illustrator:'Wiehan de Jager'},
    {id:'i-like-to-read-tigrinya',number:'0087',file:'0087_ምንባብ-ይፈቱ-እየ.md',language:'Tigrinya',code:'ti',author:'Letta Machoga',illustrator:'Wiehan de Jager'},
  ]) {
    const source=`https://raw.githubusercontent.com/${asp}/${aspRevision}/${entry.code}/${encodeURIComponent(entry.file)}`;
    const raw=await text(source);assert.ok(/License:.*(?:CC.BY|CC BY)/.test(raw)&&!/License:.*NC/.test(raw),'Only attribution-only stories are approved for this collection');
    const title=raw.split('\n')[0].replace(/^#\s*/,'').trim();
    const chunks=raw.split(/^##\s*$/m).slice(1).filter(value=>value.trim()&&!value.includes('* License:'));
    const storyUrl=`https://www.storybookscanada.ca/stories/en/${entry.number}/`, page=await text(storyUrl), doc=parseDocument(page);
    assert.ok(page.includes('creativecommons.org/licenses/by/3.0/'),'Verify the exact edition license');
    const imageNodes=nodes(doc,node=>node.name==='img'&&node.attribs.src?.startsWith('/images/'+entry.number+'/'));
    const images=new Map(imageNodes.map(node=>[node.attribs.src,node.attribs.alt||'Story illustration']));
    for(const imagePath of images.keys()) {const output=path.join(assets,imagePath.replace(/^\//,''));if(!fs.existsSync(output)){fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,await fetchBytes(new URL(imagePath,storyUrl)));}}
    const sourcePage=entry.code==='ti'?'https://www.africanstorybook.org/reader.php?id=18334&d=0&a=1':storyUrl;
    const translation=entry.code==='ti'?(raw.match(/\* Translation:\s*(.+)/)||[])[1]||'':undefined;
    const credits=`${title}. Written by ${entry.author}; illustrated by ${entry.illustrator}.${translation?` Translation credited to ${translation} in the source.`:''} African Storybook, via Global African Storybook and Storybooks Canada. Licensed under CC BY 3.0. Layout adapted for AfroNarra; original wording retained.`;
    const chapters=chunks.map((chunk,index)=>({id:`page-${index+1}`,chapterNumber:index+1,title:`Page ${index+1}`,isPreview:true,content:`<figure><img src="/free-library/images/${entry.number}/${String(index+2).padStart(2,'0')}.jpg" alt="${escape([...images.values()][index+1]||'Story illustration')}" /></figure><p>${escape(chunk.trim()).replace(/\n+/g,' ')}</p>`}));
    const tracks=[];
    if(entry.code==='en'){
      const audioNode=nodes(doc,node=>node.name==='source'&&node.attribs.src?.startsWith(`/audio/en/${entry.number}/en-${entry.number}_`) && node.attribs.src.endsWith('.mp3'))[0];assert.ok(audioNode,'Full-story narration missing');
      const audio=await fetchBytes(new URL(audioNode.attribs.src,storyUrl));const audioPath=`/free-library/audio/${entry.id}.mp3`;fs.writeFileSync(path.join(assets,'audio',entry.id+'.mp3'),audio);
      // Metadata is measured during review in the real browser, not invented.
      const {MPEGDecoder}=await import('mpg123-decoder');const decoder=new MPEGDecoder();await decoder.ready;try{const decoded=decoder.decode(audio);const duration=decoded.samplesDecoded/decoded.sampleRate;assert.ok(duration>0,'Unreadable narration');tracks.push({id:'main',title:'Full story',url:audioPath,durationSeconds:Math.round(duration*1000)/1000});}finally{decoder.free();}
    }
    const item={id:entry.id,title,author:entry.author,language:entry.language,category:'African stories',description:entry.number==='0001'?'A man finds his own ways to fit a world that feels too small. An illustrated African story for young readers.':entry.code==='ti'?'A Tigrinya picture story about discovering the pleasure of reading.':'A child discovers who can share a favourite book—and finds a way to enjoy it independently.',cover:`/free-library/covers/${entry.number}.jpg`,license:'CC BY 3.0',licenseUrl:'https://creativecommons.org/licenses/by/3.0/',sourceUrl:sourcePage,sourceName:'African Storybook / Storybooks Canada',attribution:credits,...(tracks.length?{narrator:'Darshan Soni'}:{}),regions:[],hasAudio:tracks.length>0,reviewedAt:new Date().toISOString().slice(0,10),provenance:{text:source,sha256:createHash('sha256').update(raw).digest('hex'),media:storyUrl}};
    if(tracks.length)item.attribution+=' Narration by Darshan Soni, via Storybooks Canada, under the story’s CC BY 3.0 license.';
    fs.copyFileSync(path.join(assets,`images/${entry.number}/01.jpg`),`public/free-library/covers/${entry.number}.jpg`);fs.writeFileSync(path.join(staging,entry.id+'.json'),JSON.stringify({chapters,tracks},null,2));catalog.push(item);
  }
  const classicSource=`https://raw.githubusercontent.com/${classicRepo}/${classicRevision}/src/epub/text/`;
  const raw=await text(classicSource+'fables.xhtml'), intro=await text(classicSource+'introduction.xhtml');
  const fables=nodes(parseDocument(raw),node=>node.name==='article');assert.equal(fables.length,284,'Unexpected classic edition');
  const chapters=[{id:'introduction',chapterNumber:1,title:'Introduction by G. K. Chesterton',content:clean(nodes(parseDocument(intro),node=>node.name==='p').map(DomUtils.getOuterHTML).join('')),isPreview:true},...fables.map((node,index)=>({id:node.attribs.id,chapterNumber:index+2,title:DomUtils.textContent(DomUtils.findOne(child=>child.name==='h2',node.children,true)),content:clean(node.children.filter(child=>child.name!=='h2').map(DomUtils.getOuterHTML).join('')),isPreview:true}))];
  const audioPage=await text('https://librivox.org/aesops-fables-volume-1-fables-1-25/'),audioDoc=parseDocument(audioPage);
  const rows=nodes(audioDoc,node=>node.name==='tr');const tracks=[];
  for(const row of rows){const links=DomUtils.findAll(node=>node.name==='a'&&/\/fables_01_\d+_aesop\.mp3$/.test(node.attribs.href||''),[row]);if(!links.length)continue;const time=DomUtils.textContent(row).match(/(\d{2}):(\d{2}):(\d{2})/);assert.ok(time,'Missing narration duration');tracks.push({id:tracks.length?'part-'+tracks.length:'main',title:DomUtils.textContent(links[0]).trim(),url:links[0].attribs.href,durationSeconds:Number(time[1])*3600+Number(time[2])*60+Number(time[3])});}
  assert.equal(tracks.length,26,'Expected complete first audiobook volume');
  const license=await text(`https://raw.githubusercontent.com/${classicRepo}/${classicRevision}/LICENSE.md`);fs.writeFileSync(path.join(root,'standard-ebooks-license.txt'),license);
  const item={id:'aesops-fables',title:'Aesop’s Fables',author:'Aesop',language:'English',category:'Classics',description:'The complete 284 fables in V. S. Vernon Jones’s 1912 translation, with G. K. Chesterton’s introduction. Audio contains Volume 1: the introduction and fables 1–25; it is not a recording of the entire collection.',cover:'',license:'U.S. public domain; editorial contributions CC0',licenseUrl:'https://standardebooks.org/about/standard-ebooks-and-the-public-domain',sourceUrl:'https://standardebooks.org/ebooks/aesop/fables/v-s-vernon-jones',audioSourceUrl:'https://librivox.org/aesops-fables-volume-1-fables-1-25/',sourceName:'Standard Ebooks / LibriVox',narrator:'LibriVox volunteers (individual reader credits at source)',attribution:'Aesop; translated by V. S. Vernon Jones (1912), introduction by G. K. Chesterton. Edition prepared by Standard Ebooks; their contributions are dedicated under CC0. Audiobook Volume 1 by LibriVox volunteers, including Chip, Joplin James, Kristin LeMoine, worraps, Annie Coleman Rothenberg, Beth Dudek, Kara Shallenberg, Robert Garrison and Alice Elizabeth Still. Text and recording cleared for the United States only in this collection. Layout adapted for AfroNarra; wording retained.',regions:['US'],hasAudio:true,reviewedAt:new Date().toISOString().slice(0,10),provenance:{text:classicSource+'fables.xhtml',sha256:createHash('sha256').update(raw).digest('hex'),audio:'https://librivox.org/aesops-fables-volume-1-fables-1-25/'}};
  fs.writeFileSync(path.join(staging,item.id+'.json'),JSON.stringify({chapters,tracks},null,2));catalog.push(item);fs.writeFileSync(path.join(root,'catalog.json'),JSON.stringify(catalog,null,2));console.log('Prepared '+catalog.length+' curated free titles with original credits and territory metadata.');
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
