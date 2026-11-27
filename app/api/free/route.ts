import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { getAdminDb } from '@/lib/firebase/admin';
import { freeTitle, freeAudioAt, freeAvailable } from '@/lib/free/catalog';
import { freeAssetUrl, freeLibraryContent } from '@/lib/server/freeLibrary';
import { watchActor, watchBody, watchJson, watchFailure } from '@/lib/server/watchHttp';
import { watchRateLimit } from '@/lib/server/watch';
import { WatchError } from '@/lib/server/watchErrors';
import type { AudioTitle } from '@/types/audio';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const progress = z.object({
  currentChapter: z.number().int().min(1).max(1000).optional(), scrollPosition: z.number().finite().min(0).max(100_000_000).optional(),
  scrollFraction: z.number().min(0).max(1).optional(), positionUpdatedAt: z.number().finite().min(0).optional(),
  positionAnchor: z.object({ block: z.number().int().min(0).max(100_000), fraction: z.number().min(0).max(1) }).nullable().optional(),
  percentComplete: z.number().min(0).max(100).optional(), isFinished: z.boolean().optional(), seconds: z.number().finite().min(0).max(172800).optional(),
});
export async function GET(request: NextRequest) {
  try {
    const actor = await watchActor(request); await watchRateLimit(actor,'free_read',120);
    const db = await getAdminDb();
    if (request.nextUrl.searchParams.get('view') === 'library') {
      const rows = await db.collection(`freeLibrary/${actor.uid}/titles`).orderBy('updatedAt','desc').limit(100).get();
      return watchJson({ entries: rows.docs.filter(row=>!!freeTitle(row.id)).map(row=>({ id:row.id,...row.data() })) });
    }
    const id = request.nextUrl.searchParams.get('id') || '', title = freeTitle(id);
    if (!title) throw new WatchError(404,'This free title is unavailable.');
    if(!freeAvailable(title,request.headers.get('x-vercel-ip-country')))throw new WatchError(403,'This edition is currently cleared for the United States. Choose another free story.');
    const saved = (await db.doc(`freeLibrary/${actor.uid}/titles/${id}`).get()).data() || {};
    if(request.nextUrl.searchParams.get('view')==='progress')return watchJson({progress:saved.reading||null});
    const content = await freeLibraryContent(id,request.headers.get('x-vercel-ip-country'));
    if(!content)throw new WatchError(404,'This edition is unavailable.');
    if (request.nextUrl.searchParams.get('view') === 'playback') {
      if (!title.hasAudio || !content.tracks.length) throw new WatchError(404,'This story does not have a recording yet.');
      const tracks = await Promise.all(content.tracks.map(async track => ({ ...track, url: track.url.startsWith('/free-library/') ? await freeAssetUrl(track.url.slice('/free-library/'.length)) : track.url })));
      const record: AudioTitle = { id:`free-${id}`,creatorId:'open-collection',creatorName:title.narrator||title.author,title:title.title,description:title.description,language:title.language,category:'Audiobooks',status:'published',ready:true,priceCents:0,musicSubscription:false,reviewNote:'',updatedAt:0,coverUrl:title.cover,durationSeconds:tracks.reduce((sum,track)=>sum+track.durationSeconds,0),mainDurationSeconds:tracks[0].durationSeconds,mainTitle:tracks[0].title,parts:tracks.slice(1).map(track=>({id:track.id,title:track.title,durationSeconds:track.durationSeconds,bytes:0,ready:true})) };
      const position = request.nextUrl.searchParams.has('position') ? z.coerce.number().finite().min(0).max(172800).parse(request.nextUrl.searchParams.get('position')) : saved.seconds || 0;
      // Select position using the reviewed source paths, before substituting URLs.
      const selected = freeAudioAt(content.tracks,position); const url = tracks.find(track=>track.id===selected.partId)!.url;
      await db.doc(`freeLibrary/${actor.uid}/titles/${id}`).set({updatedAt:Date.now()},{merge:true});
      return watchJson({title:record,...selected,url,expiresAt:Date.now()+4*60*60*1000,sessionId:null,expanded:true,publicSource:{id,tracks,attribution:title.attribution,sourceUrl:title.audioSourceUrl||title.sourceUrl,license:title.license,licenseUrl:title.licenseUrl}});
    }
    const images = new Map<string,string>();
    for (const chapter of content.chapters) for (const match of chapter.content.matchAll(/src="\/free-library\/(images\/\d{4}\/\d{2}\.jpg)"/g)) if (!images.has(match[1])) images.set(match[1],await freeAssetUrl(match[1]));
    const chapters = content.chapters.map(chapter=>({...chapter,content:chapter.content.replace(/src="\/free-library\/(images\/\d{4}\/\d{2}\.jpg)"/g,(_,file:string)=>`src="${images.get(file)!.replace(/&/g,'&amp;')}"`)}));
    await db.doc(`freeLibrary/${actor.uid}/titles/${id}`).set({updatedAt:Date.now()},{merge:true});
    return watchJson({chapters,progress:saved.reading||null});
  } catch(error) { return failure(error); }
}
export async function POST(request: NextRequest) {
  try {
    const actor = await watchActor(request); await watchRateLimit(actor,'free_progress',100);
    const input = z.object({id:z.string().max(128),expectedUid:z.string().max(128),progress}).parse(await watchBody(request,4000));
    if(input.expectedUid!==actor.uid)throw new WatchError(409,'Your account changed. Reopen this title.');
    if(!freeTitle(input.id))throw new WatchError(404,'This free title is unavailable.');
    const data=input.progress;
    await (await getAdminDb()).doc(`freeLibrary/${actor.uid}/titles/${input.id}`).set({updatedAt:Date.now(),...(data.seconds!==undefined?{seconds:data.seconds}:{}),...(data.currentChapter!==undefined?{reading:{...data,positionUpdatedAt:Math.min(data.positionUpdatedAt||Date.now(),Date.now())}}:{})},{merge:true});
    return watchJson({ok:true});
  } catch(error){return failure(error);}
}

function failure(error: unknown){
  if(error instanceof WatchError || error instanceof z.ZodError || error instanceof Error && error.message==='Unauthorized')return watchFailure(error);
  console.error('Free collection request failed',error instanceof Error?error.name:'UnknownError');
  return watchJson({error:'The free collection is temporarily unavailable. Please try again.'},503);
}
