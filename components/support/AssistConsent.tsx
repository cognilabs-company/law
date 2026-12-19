"use client";

import { useEffect, useState } from "react";
import { http } from "@/lib/http";

type Consent = { id:string; label:string; operator:string; action:string; status:string; expires_at:string };
const actions: Record<string,string> = {plan:"plan",market:"service",doc:"document",urgent:"urgent"};
const states: Record<string,string> = {pending:"Mijoz javobi kutilmoqda",once:"Bir martalik ruxsat",session:"Umumiy ruxsat",reject:"Mijoz rad etdi",revoke:"Mijoz ruxsatni bekor qildi",used:"Ruxsat ishlatildi",revoked:"Bekor qilingan"};

export default function AssistConsent({ticket="",tab=""}:{ticket?:string;tab?:string}){
  const [rows,setRows]=useState<Consent[]>([]);
  const [error,setError]=useState(false);
  const [busy,setBusy]=useState(false);
  const [tick,setTick]=useState(0);
  const base="/workspace/consents";
  useEffect(()=>{
    if(busy)return;
    const ac=new AbortController();
    let waiting=false;
    async function load(){
      if(waiting||document.hidden)return;
      waiting=true;
      try{
        const data=await http<Consent[]>(base+(ticket?"?ticket_id="+encodeURIComponent(ticket):""),{signal:ac.signal});
        if(!ac.signal.aborted)setRows(data);
      }catch{if(!ac.signal.aborted&&ticket)setError(true)}
      finally{waiting=false}
    }
    void load();
    const id=setInterval(load,ticket?5000:12000);
    document.addEventListener("visibilitychange",load);
    return ()=>{ac.abort();clearInterval(id);document.removeEventListener("visibilitychange",load)};
  },[ticket,tick,busy]);
  async function send(key:string,decision?:string){
    if(busy)return;
    setBusy(true);
    setError(false);
    try{
      const result=await http<Consent>(base+"/"+encodeURIComponent(key),{method:ticket?"POST":"PATCH",body:JSON.stringify(ticket?{action:actions[tab]}:{decision})});
      setRows(prev=>ticket?[result]:prev.filter(r=>r.id!==key));
    }catch{setError(true)}
    finally{setBusy(false);setTick(v=>v+1)}
  }
  if(ticket&&!actions[tab]||!ticket&&!rows.length)return null;
  const first=rows[0];
  const button=(label:string,id:string,decision?:string,primary=false)=><button type="button" disabled={busy} onClick={()=>void send(id,decision)} style={{padding:"10px 13px",borderRadius:8,border:"1px solid #bfcce5",background:primary?"#3155cf":"white",color:primary?"white":"#142643",cursor:"pointer"}}>{label}</button>;
  return <section aria-label="Operatorga ruxsat" style={{background:"#f5f7ff",border:"1px solid #d9e0fc",borderRadius:10,padding:16,color:"#142643",fontSize:14,lineHeight:1.55,...(!ticket?{position:"fixed" as const,right:14,bottom:18,zIndex:9999,width:"min(450px, 92vw)",boxShadow:"0 8px 36px #10205033",maxHeight:"70vh",overflowY:"auto" as const}:{})}}>
    {ticket?<><strong>Mijoz ruxsati</strong>
      {first&&<p>{first.label} · {states[first.status]} {["once","session"].includes(first.status)&&new Date(first.expires_at).toLocaleTimeString()}</p>}
      {(!first||!["once","session","pending"].includes(first.status))&&button("Mijozdan ruxsat so‘rash",ticket,undefined,true)}
    </>:rows.map(r=><div key={r.id}>
      <strong>{r.operator} · {r.label}</strong>
      <p>{r.status==="pending"?"Operator nomingizdan ariza tayyorlamoqchi. Umumiy ruxsat obuna, hujjat, xizmat va tezkor advokat so‘rovlarini qamrab oladi. Ruxsat 10 daqiqagacha, murojaat yopilguncha yoki operator almashguncha amal qiladi. To‘lovni faqat siz tasdiqlaysiz.":states[r.status]+" · "+new Date(r.expires_at).toLocaleTimeString()+" gacha"}</p>
      <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>{r.status==="pending"?<>{button("Faqat shu amal",r.id,"once",true)}{button("Umumiy ruxsat",r.id,"session")}{button("Rad etish",r.id,"reject")}</>:button("Ruxsatni bekor qilish",r.id,"revoke")}</div>
    </div>)}
    {error&&<p role="alert">Ruxsatni tekshirib bo‘lmadi. <button type="button" onClick={()=>{setError(false);setTick(t=>t+1)}}>Yangilash</button></p>}
  </section>
}
