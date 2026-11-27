'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuthStore } from '@/store/authStore';
import { authenticatedGet } from '@/lib/firebase/request';
import type { FreeTitle, FreeChapter } from '@/lib/free/catalog';
import FreeReader from './FreeReader';

export default function FreeReadGate({title}:{title:FreeTitle}){
  const {firebaseUser:user,loading}=useAuthStore();
  const [attempt,setAttempt]=useState(0);const [state,setState]=useState<{key:string;chapters?:FreeChapter[];error?:string}|null>(null);
  const key=JSON.stringify([user?.uid||null,title.id]);
  useEffect(()=>{if(!user||loading)return;let active=true;authenticatedGet<{chapters:FreeChapter[]}>(`/api/free?view=read&id=${encodeURIComponent(title.id)}`).then(result=>{if(active)setState({key,chapters:result.chapters});}).catch(error=>{if(active)setState({key,error:error.message});});return()=>{active=false;};},[key,user?.uid,loading,title.id,attempt]);
  if(loading)return <p role="status" className="p-7">Opening your account…</p>;
  if(!user)return <main className="mx-auto max-w-lg space-y-5 p-7"><h1 className="text-2xl font-semibold">Sign in to read for free.</h1><p>No payment card or subscription is needed. Your account keeps your free collection and reading progress together.</p><Link href={`/login?redirect=${encodeURIComponent(`/free/read/${title.id}`)}`} className="inline-flex min-h-12 items-center rounded-xl bg-[#c5a56a] px-5 font-semibold text-[#17130b]">Sign in or create an account</Link></main>;
  if(state?.key!==key)return <p role="status" className="p-7">Opening the free edition…</p>;
  if(state.error)return <main className="mx-auto max-w-lg space-y-5 p-7"><p role="alert">{state.error}</p><button type="button" className="min-h-11 underline" onClick={()=>{setState(null);setAttempt(value=>value+1);}}>Try again</button><Link href="/free" className="block underline">Free collection</Link></main>;
  return <FreeReader key={key} title={title} chapters={state.chapters||[]}/>;
}
