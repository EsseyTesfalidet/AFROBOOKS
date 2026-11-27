'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Play } from 'lucide-react';
import { useAudioStore, type AudioPlayback } from '@/store/audioStore';
import { useAuthStore } from '@/store/authStore';
import { authenticatedGet } from '@/lib/firebase/request';
import type { FreeTitle } from '@/lib/free/catalog';

export default function FreeListenButton({ title }: { title: FreeTitle }) {
  const router=useRouter();const uid=useAuthStore(state=>state.firebaseUser?.uid);const authLoading=useAuthStore(state=>state.loading);
  const [error,setError]=useState('');const [busy,setBusy]=useState(false);
  async function play(){
    if(!uid){router.push(`/login?redirect=${encodeURIComponent(`/free/${title.id}`)}`);return;}
    setBusy(true);setError('');
    try{const playback=await authenticatedGet<AudioPlayback>(`/api/free?view=playback&id=${encodeURIComponent(title.id)}`);if(useAuthStore.getState().firebaseUser?.uid===uid)useAudioStore.getState().set(playback,uid);}
    catch(failure){setError(failure instanceof Error?failure.message:'The recording could not be opened.');}finally{setBusy(false);}
  }
  return <div><button type="button" disabled={busy||authLoading} onClick={()=>void play()} className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-[#c5a56a]/50 px-5 font-semibold text-[#e9bd73] disabled:opacity-50"><Play size={18}/>{busy?'Opening audio…':!authLoading&&!uid?'Sign in to listen free':'Listen free'}</button>{error&&<p role="alert" className="mt-3 text-sm">{error}</p>}</div>;
}
