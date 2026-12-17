"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useLocale } from "next-intl";
import type { Room } from "livekit-client";
import { Phone, PhoneOff, Mic, MicOff, Pause, Play, X, CircleDot } from "lucide-react";
import { isCallCenterUser, sessionRoles, useAuth } from "@/lib/auth";
import { ApiError, http } from "@/lib/http";
import "./phone.css";

type Access = {url:string; room:string; token:string};
type Peer = {extension:number; name:string; status:string};
type Desk = {enabled:boolean; operator:boolean; supervisor:boolean; peers:Peer[]; extension:number; ringing:{id:string; name:string; mode:string}[]};
type Live = {live:{id:string; operator:string; status:string}[]; totals:Record<string,number>};
type Entry = {lead_id:string; contact_id:string; purpose?:string};
type Ring = {call_id:string; caller_number:string};
type Session = {id:string; kind:"external"|"internal"|"monitor"|"guest"; invitation?:string; state:string; listen?:boolean};
const terminal = ["completed","cancelled","failed","no_answer"];
const post = <T,>(path:string, body:unknown={}, key?:string) => http<T>(path,{method:"POST",body:JSON.stringify(body),headers:key?{"Idempotency-Key":key}:{}});
const calls = (id:string) => "/crm/calls/"+id;
const invites = (id:string) => "/phone/invitations/"+id;
const inbound = "/crm/telephony/inbound";
const labels:Record<string,string> = {active:"Suhbat",ringing:"Chaqirilmoqda",queued:"Navbatda",prepared:"Ulanmoqda",dispatching:"Terilmoqda",dispatch_unknown:"Ulanish tekshirilmoqda",accepted:"Suhbat",transferred:"O‘tkazildi",completed:"Tugadi",no_answer:"Javobsiz",failed:"Xato",cancelled:"Bekor qilindi",ready:"Bo‘sh",busy:"Band",break:"Tanaffus"};
const errors:Record<string,string> = {crm_phone_invalid:"9 xonali O‘zbekiston raqamini kiriting",crm_operator_busy:"Boshqa qo‘ng‘iroq mavjud",crm_channels_full:"10 ta kanal band",crm_phone_ambiguous:"Raqam bir necha mijozda bor. CRM kartasini tanlang.",crm_inbound_call_unavailable:"Qo‘ng‘iroq boshqa operatorga o‘tdi",phone_consent_or_egress_required:"Yozuv xizmati yoqilmagan",phone_staff_unavailable:"Xodim hozir band",phone_peer_not_connected:"Xodim mikrofoni hali ulanmagan"};

export default function PhoneDesk(){
  const {session}=useAuth();
  if(!session || !(isCallCenterUser(session)||sessionRoles(session).includes("superadmin")||session.permissions?.includes("crm.live_calls.view")))return null;
  return <Console key={session.id}/>;
}

function Console(){
  const locale=useLocale();
  const [missed,setMissed]=useState<{id:string;last_four:string;when:string}[]>([]);
  const [advice,setAdvice]=useState("");
  const [lead,setLead]=useState("");
  const [desk,setDesk]=useState<Desk>();
  const [live,setLive]=useState<Live>();
  const [open,setOpen]=useState(false);
  const [pause,setPause]=useState(true);
  const [number,setNumber]=useState("");
  const [rings,setRings]=useState<Ring[]>([]);
  const [call,setCall]=useState<Session>();
  const [message,setMessage]=useState("");
  const [muted,setMuted]=useState(false);
  const [hold,setHold]=useState(false);
  const [devices,setDevices]=useState<MediaDeviceInfo[]>([]);
  const [record,setRecord]=useState(false);
  const [summary,setSummary]=useState("");
  const [invite,setInvite]=useState("");
  const [transfer,setTransfer]=useState(false);
  const [busy,setBusy]=useState(false);
  const room=useRef<Room|null>(null);
  const sounds=useRef<HTMLDivElement>(null);
  const working=useRef(false);
  const held=useRef(false);
  const lifetime=useRef(0);
  const current=useRef<Session|undefined>(undefined);

  function update(next?:Session){
    current.current=next;
    setCall(next);
  }

  function closeMedia(){
    const old=room.current;
    room.current=null;
    void old?.disconnect();
    sounds.current?.replaceChildren();
    held.current=false;
    setMuted(false);setHold(false);setRecord(false);setInvite("");setTransfer(false);setAdvice("");setLead("");
  }

  async function run(work:()=>Promise<void>){
    if(working.current)return;
    working.current=true;setBusy(true);setMessage("");setOpen(true);
    try{await work()}catch(e){
      setMessage(e instanceof ApiError ? errors[e.code??""]??e.code??"Server bilan ulanishda xato" : "Audio ulanmadi. Mikrofon va brauzer ruxsatlarini tekshiring.");
    }finally{working.current=false;setBusy(false)}
  }

  async function connect(access:Access,listen=false){
    const generation=lifetime.current;
    const {Room,RoomEvent,Track}=await import("livekit-client");
    if(generation!==lifetime.current)return;
    const next=new Room();
    room.current=next;
    next.on(RoomEvent.TrackSubscribed,track=>{
      if(track.kind!==Track.Kind.Audio||room.current!==next)return;
      const audio=track.attach();
      audio.muted=held.current;
      sounds.current?.appendChild(audio);
      void audio.play().catch(()=>setMessage("Ovozni yoqish tugmasini bosing"));
    });
    next.on(RoomEvent.TrackUnsubscribed,track=>track.detach().forEach(el=>el.remove()));
    next.on(RoomEvent.Reconnecting,()=>setMessage("Qayta ulanmoqda…"));
    next.on(RoomEvent.Reconnected,()=>setMessage(""));
    next.on(RoomEvent.Disconnected,()=>{if(room.current===next)setMessage("Aloqa uzildi. Qo‘ng‘iroq holatini tekshiring.")});
    try{
      await next.connect(access.url,access.token);
      if(room.current!==next){await next.disconnect();return}
      if(!listen)await next.localParticipant.setMicrophoneEnabled(true);
      await next.startAudio().catch(()=>setMessage("Ovozni yoqish tugmasini bosing"));
      setDevices(await navigator.mediaDevices.enumerateDevices());
    }catch(e){await next.disconnect();throw e}
  }

  async function dial(id:string){
    for(let i=0;i<6;i++){
      try{
        const result=await post<{status:string}>(calls(id)+"/dial");
        update({id,kind:"external",state:result.status});return;
      }catch(e){
        if(!(e instanceof ApiError)||e.code!=="crm_operator_media_not_connected"||i===5)throw e;
        await new Promise(resolve=>setTimeout(resolve,400));
      }
    }
  }
  async function start(entry?:Entry){
    if(current.current)return;
    const key=crypto.randomUUID();
    const target=entry??await post<Entry>("/phone/resolve",{number});
    const {id}=await post<{id:string}>("/crm/leads/"+target.lead_id+"/calls",{contact_id:target.contact_id,purpose:target.purpose??"",direction:"outbound"},key);
    update({id,kind:"external",state:"prepared"});
    await connect(await post<Access>(calls(id)+"/join"));
    await dial(id);
  }

  const startFromCard=useEffectEvent((e:Event)=>void run(()=>start((e as CustomEvent<Entry>).detail)));
  useEffect(()=>{
    const generation=lifetime.current;
    const handle=(e:Event)=>startFromCard(e);
    window.addEventListener("crm:phone",handle);
    return ()=>{window.removeEventListener("crm:phone",handle);lifetime.current=generation+1;void room.current?.disconnect();room.current=null};
  },[]);

  useEffect(()=>{
    let done=false;
    let timer=0;
    async function poll(){
      try{
        const info=await post<Desk>("/phone/presence",{status:current.current?"busy":pause?"break":"ready",invitation:current.current?.invitation});
        if(done)return;
        setDesk(info);
        if(!info.enabled)return;
        if(info.operator&&!pause&&!current.current){
          const q=await http<{items:Ring[]}>(inbound);
          if(done)return;
          setRings(q.items);
          if(open)setMissed(await http("/phone/callbacks"));
          if(q.items.length)setOpen(true);
        }else setRings([]);
        if(info.ringing.length&&!current.current)setOpen(true);
        if(info.supervisor&&open)setLive(await http<Live>("/phone/supervision"));
      }catch(e){
        if(e instanceof ApiError&&[403,404].includes(e.status))return;
        if(!done)setMessage("Telefon serveriga qayta ulanmoqda…");
      }
      if(!done)timer=window.setTimeout(poll,4000);
    }
    void poll();
    return ()=>{done=true;window.clearTimeout(timer)};
  },[pause,open,call?.id]);

  useEffect(()=>{
    if(!call||terminal.includes(call.state))return;
    let done=false;
    let timer=0;
    async function poll(){
      const c=current.current;
      if(!c||done)return;
      try{
        if(c.kind==="external"){
          const s=await http<{status:string;lead_id:string;advice?:string}>(calls(c.id)+"/status");
          if(done||current.current!==c)return;
          setLead(s.lead_id);setAdvice(s.advice??"");
          if(terminal.includes(s.status))closeMedia();
          if(s.status!==c.state)update({...c,state:s.status});
        }
        const pending=invite||c.invitation;
        if(pending){
          const state=await post<{status:string;mode:string}>(invites(pending)+"/status");
          if(done||current.current?.id!==c.id)return;
          if(["missed","ended"].includes(state.status)){
            if(c.invitation){closeMedia();update()}else{setInvite("");setTransfer(false)}
          }else if(invite)setTransfer(state.mode==="transfer"&&state.status==="accepted");
          else if(c.state!==state.status)update({...c,state:state.status});
        }
      }catch{if(!done)setMessage("Holat tekshirilmoqda. Qayta raqam termang.")}
      if(!done)timer=window.setTimeout(poll,2000);
    }
    timer=window.setTimeout(poll,1500);
    return ()=>{done=true;window.clearTimeout(timer)};
  },[call,invite]);

  async function end(){
    if(!call)return;
    if(call.kind==="external"){
      const result=await post<{status:string}>(calls(call.id)+"/hangup");
      closeMedia();update({...call,state:result.status});return;
    }
    if(call.state==="transferred")await post("/phone/calls/"+call.id+"/end");
    else if(call.invitation)await post(invites(call.invitation)+"/finish");
    closeMedia();update();
  }

  async function toggleHold(){
    if(!room.current)return;
    await room.current.localParticipant.setMicrophoneEnabled(hold&&!muted);
    held.current=!hold;
    sounds.current?.querySelectorAll("audio").forEach(a=>{a.muted=!hold});
    setHold(!hold);
  }
  const incoming=!call&&(rings[0]?.call_id||desk?.ringing[0]?.id);
  useEffect(()=>{
    if(!incoming||!window.AudioContext)return;
    const audio=new AudioContext();
    function ring(){
      if(audio.state!=="running")return;
      const tone=audio.createOscillator(), gain=audio.createGain();
      gain.gain.value=0.08;tone.frequency.value=480;
      tone.connect(gain);gain.connect(audio.destination);
      tone.start();tone.stop(audio.currentTime+0.38);
    }
    ring();
    const id=window.setInterval(ring,2600);
    return ()=>{window.clearInterval(id);void audio.close()};
  },[incoming]);
  const ended=call&&terminal.includes(call.state);
  const digits="123456789*0#";
  return <>
    <div ref={sounds} hidden/>
    {desk?.enabled&&<aside className="th-phone" aria-label="IP telefoniya">
      <button className="th-launch" onClick={()=>setOpen(!open)}><Phone size={18}/> {desk.extension} · {call?labels[call.state]??call.state:pause?"Tanaffus":"Telefon"} {rings.length||desk.ringing.length||""}</button>
      {open&&<section>
        <header><strong>Telefon · {desk.extension}</strong><button aria-label="Yig‘ish" onClick={()=>setOpen(false)}><X size={16}/></button></header>
        <div aria-live="polite">{message&&<p role="alert">{message}</p>}</div>
        {!call&&<>
          <button disabled={busy} onClick={()=>run(async()=>{
            if(pause){
              const input=await navigator.mediaDevices.getUserMedia({audio:true});
              input.getTracks().forEach(track=>track.stop());
            }
            setPause(!pause);
          })}>{pause?"Mikrofonni tekshirish va ishga kirish":"Tanaffus"}</button>
          {desk.ringing.map(r=><div key={r.id}><strong>{r.name} · {r.mode}</strong>
            <button disabled={busy} onClick={()=>run(async()=>{
              const a=await post<Access&{call_id?:string}>(invites(r.id)+"/accept");
              update({id:a.call_id??r.id,kind:a.call_id?"guest":"internal",invitation:r.id,state:"accepted"});
              await connect(a);
            })}>Javob berish</button>
            <button disabled={busy} onClick={()=>run(async()=>{await post(invites(r.id)+"/finish")})}>Rad etish</button></div>)}
          {!pause&&rings.map(r=><div key={r.call_id}><strong>{r.caller_number||"Yashirin raqam"}</strong>
            <button disabled={busy} onClick={()=>run(async()=>{
              await post(inbound+"/"+r.call_id+"/claim");
              update({id:r.call_id,kind:"external",state:"ringing"});
              await connect(await post<Access>(calls(r.call_id)+"/join"));
            })}>Qabul qilish</button>
            <button disabled={busy} onClick={()=>run(async()=>{await post(inbound+"/"+r.call_id+"/skip")})}>O‘tkazib yuborish</button></div>)}
          {desk.operator&&<form onSubmit={e=>{e.preventDefault();void run(()=>start())}}>
            <input aria-label="Telefon raqami" type="tel" placeholder="+998 90 000 00 00" value={number} onChange={e=>setNumber(e.target.value)} maxLength={32}/>
            <button disabled={busy||!number}><Phone size={16}/> Qo‘ng‘iroq</button>
          </form>}
        </>}
        {!call&&desk.operator&&missed.length>0&&<details><summary>Javobsiz · {missed.length}</summary>{missed.map(m=><div key={m.id}><button disabled={busy} onClick={()=>run(async()=>{
          const target=await post<{number:string}>("/phone/callbacks/"+m.id);
          setNumber(target.number);setMissed(prev=>prev.filter(x=>x.id!==m.id));
        })}>•••{m.last_four} · {new Date(m.when).toLocaleString()} · Vazifani olish</button></div>)}</details>}
        {call&&<><strong>{labels[call.state]??call.state}</strong>
          {lead&&<a href={"/"+locale+"/admin/crm/leads/"+lead} target="_blank" rel="noreferrer">Mijoz kartasi ↗</a>}
          {call.kind==="external"&&advice&&<p>Rahbar · {advice}</p>}
          {call.kind==="monitor"&&<form onSubmit={e=>{e.preventDefault();void run(async()=>{await post("/phone/calls/"+call.id+"/advice",{text:advice});setAdvice("")})}}><input placeholder="Faqat operatorga" maxLength={500} value={advice} onChange={e=>setAdvice(e.target.value)}/><button disabled={busy||!advice.trim()}>Yuborish</button></form>}
          {ended?<><textarea value={summary} onChange={e=>setSummary(e.target.value)} placeholder="Suhbat xulosasi"/>
          <button disabled={busy} onClick={()=>run(async()=>{await post(calls(call.id)+"/complete",{status:call.state,summary});setSummary("");update()})}>Saqlash</button></>:<>
          {!call.listen&&<button disabled={busy||hold} onClick={()=>run(async()=>{await room.current?.localParticipant.setMicrophoneEnabled(muted);setMuted(!muted)})}>{muted?<MicOff size={16}/>:<Mic size={16}/>} {muted?"Yoqish":"O‘chirish"}</button>}
          {!call.listen&&<button disabled={busy} onClick={()=>run(toggleHold)}>{hold?<Play size={16}/>:<Pause size={16}/>} {hold?"Davom etish":"Kutish"}</button>}
          <button disabled={busy} onClick={()=>run(async()=>{await room.current?.startAudio()})}>Ovozni yoqish</button>
          {(["audioinput","audiooutput"] as const).map(kind=><select key={kind} aria-label={kind} onChange={e=>{const id=e.target.value;void run(async()=>{if(!await room.current?.switchActiveDevice(kind,id))throw Error()})}}>
            <option value="default">{kind==="audioinput"?"Mikrofon":"Karnay"}</option>
            {devices.filter(d=>d.kind===kind&&d.deviceId!=="default").map(d=><option key={d.deviceId} value={d.deviceId}>{d.label}</option>)}
          </select>)}
          {call.kind==="external"&&<>
            {call.state==="prepared"&&<button disabled={busy} onClick={()=>run(async()=>{closeMedia();await connect(await post<Access>(calls(call.id)+"/join"));await dial(call.id)})}>Audioni qayta ulash</button>}
            {call.state==="active"&&<button disabled={busy||record} onClick={()=>run(async()=>{await post("/phone/calls/"+call.id+"/record?consent=true");setRecord(true)})}><CircleDot size={15}/> {record?"Yozuv so‘raldi":"Rozilik olindi · yozishni boshlash"}</button>}
            <div className="th-pad">{Array.from(digits).map(d=><button key={d} disabled={busy||call.state!=="active"} onClick={()=>run(async()=>{await room.current?.localParticipant.publishDtmf(d==="*"?10:d==="#"?11:Number(d),d)})}>{d}</button>)}</div>
          </>}
          {transfer&&<button disabled={busy} onClick={()=>run(async()=>{await post(invites(invite)+"/handoff");closeMedia();update()})}>O‘tkazishni yakunlash</button>}
          <button className="th-end" disabled={busy} onClick={()=>run(end)}><PhoneOff size={16}/> Tugatish</button>
          </>}
        </>}
        {(!call||(call.kind==="external"&&call.state==="active"&&!invite))&&desk.peers.map(p=><div key={p.extension}>
          <strong>{p.extension} · {p.name} · {labels[p.status]??p.status}</strong>
          {(call?["conference","transfer"]:["internal"]).map(mode=><button key={mode} disabled={busy||p.status!=="ready"} onClick={()=>run(async()=>{
            const a=await post<Access&{id:string}>("/phone/invitations",{extension:p.extension,mode,call_id:call?.id});
            if(call)setInvite(a.id);
            else{update({id:a.id,invitation:a.id,kind:"internal",state:"ringing"});await connect(a)}
          })}>{mode==="internal"?"Ichki qo‘ng‘iroq":mode==="transfer"?"O‘tkazish":"Konferensiya"}</button>)}
        </div>)}
        {!call&&live&&<><strong>Oxirgi 24 soat</strong><p>{Object.entries(live.totals).map(([k,v])=>(labels[k]??k)+" "+v).join(" · ")}</p>
          {live.live.map(l=><div key={l.id}>{l.operator} · {labels[l.status]??l.status}
            {["listen","join"].map(mode=><button key={mode} disabled={busy||l.status!=="active"} onClick={()=>run(async()=>{
              const a=await post<Access>("/phone/calls/"+l.id+"/monitor/"+mode);
              update({id:l.id,kind:"monitor",state:"active",listen:mode==="listen"});await connect(a,mode==="listen");
            })}>{mode==="listen"?"Tinglash":"Qo‘shilish"}</button>)}
          </div>)}</>}
      </section>}
    </aside>}
  </>;
}
