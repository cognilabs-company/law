"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { startCall } from "@/lib/services/backend";
import { openCallRoom } from "@/lib/callEvents";
import { Link, useRouter } from "@/i18n/navigation";
import { errDetail, isConflict } from "@/lib/http";
import DeskFrame, { DeskNote, DeskSkeleton, DeskTag } from "@/components/deskFrame/DeskFrame";
import { directions, load, send, save, money, day, type Data, type Order, type Rate, type Space } from "./api";
import "./attendance.css";

const statuses: Record<string, string> = {
  payment_pending: "Maslahat uchun to‘lov kutilmoqda", ready_for_assignment: "Navbatchi advokat izlanmoqda",
  lawyer_offered: "Advokat javobi kutilmoqda", consulting: "Maslahat", attendance_hold: "Ishtirok turini tanlash",
  attendance_payment: "Ishtirok uchun to‘lov kutilmoqda", assigned: "Advokat biriktirildi", on_the_way: "Advokat yo‘lda",
  arrived: "Advokat yetib keldi", completed: "Yakunlandi", expired: "Kutish vaqti tugadi",
  review_required: "Operator ko‘rib chiqmoqda", cancelled: "Bekor qilindi",
};
const closed = ["completed", "expired", "cancelled", "false_alarm", "review_required"];
const indices = [0, 1, 2];
const message = (e: unknown) => errDetail(e) || (isConflict(e) ? "Ma’lumot o‘zgargan. Yangilab, qayta tekshiring." : "Amal bajarilmadi. Qayta urinib ko‘ring.");
type Refresh = () => Promise<void>;

function useAction(refresh: Refresh) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  async function run(action: () => Promise<unknown>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
      await refresh();
    } catch (e) {
      setError(message(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy, run, error };
}

function Tariff({ rate, refresh }: { rate: Rate; refresh: Refresh }) {
  const { busy, run, error } = useAction(refresh);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = new FormData(e.currentTarget);
    const num = (key: string) => Number(values.get(key));
    void run(() => save(rate.direction, {
      revision: rate.revision, enabled: values.has("enabled"), fee: num("fee"), minutes: num("minutes"),
      hold_minutes: num("hold"), options: indices.map(i => ({ label: String(values.get("name" + i)).trim(), price: num("price" + i) })),
    }));
  }
  function numberInput(name: string, label: string, value?: number) {
    return <label className="df-field">{label}<input name={name} type="number" required min={1} max={name === "minutes" ? 480 : name === "hold" ? 1440 : 2147483647} step={1} defaultValue={value || ""} /></label>;
  }
  return <section className="df-card">
    <div className="df-card__h"><h2>{directions[rate.direction]}</h2><DeskTag tone={rate.enabled ? "ok" : "mute"}>{rate.enabled ? "Faol" : "O‘chiq"}</DeskTag></div>
    <form className="df-card__b at-stack" onSubmit={submit}>
      <div className="at-grid">
        {numberInput("fee", "Bir martalik maslahat (so‘m)", rate.fee)}
        {numberInput("minutes", "Maslahat (daqiqa)", rate.minutes)}
        {numberInput("hold", "Advokat kutishi (daqiqa)", rate.hold_minutes)}
      </div>
      {indices.map(i => <div className="at-grid" key={i}>
        <label className="df-field">{i+1}. Ishtirok turi<input name={"name"+i} required maxLength={120} pattern=".*\S.*" defaultValue={rate.options?.[i]?.label || ""} /></label>
        {numberInput("price"+i, "Ishtirok narxi (so‘m)", rate.options?.[i]?.price)}
      </div>)}
      {error && <DeskNote tone="bad">{error}</DeskNote>}
      <div className="at-line">
        <label className="at-line"><input type="checkbox" name="enabled" defaultChecked={rate.enabled} />Buyurtma olish</label>
        <button className="df-btn df-btn--pri" disabled={busy}>{busy ? "Saqlanmoqda…" : "Saqlash"}</button>
      </div>
    </form>
  </section>;
}

function Destination({ value, change }: { value: string; change: (v: string) => void }) {
  return <label className="df-field">Advokat boradigan manzil (ixtiyoriy)
    <input value={value} onChange={e=>change(e.target.value)} placeholder="Manzilni suhbatda ham kelishish mumkin" maxLength={500} />
  </label>;
}

function Payment({ seconds }: { seconds?: number }) {
  return <label className="df-field">To‘lov usuli
    <select name="provider" required defaultValue="">
      <option value="" disabled>Tanlang</option>
      {!!seconds && seconds > 0 && <option value="subscription">Obuna · {Math.floor(seconds/60)} daq. {seconds%60} soniya qoldi</option>}
      <option value="click">Click</option><option value="atmos">Atmos</option>
    </select>
  </label>;
}

function RequestForm({ data, refresh }: { data: Data; refresh: Refresh }) {
  const { busy, run, error } = useAction(refresh);
  const [choice, setChoice] = useState("");
  const [destination, setDestination] = useState("");
  const rate = data.catalog.find(r=>r.direction===choice && r.enabled);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!rate) return;
    const fields = new FormData(e.currentTarget);
    void run(() => send("", { provider: fields.get("provider"), description: String(fields.get("description")).trim(),
      direction: rate.direction, revision: rate.revision, destination: destination.trim() }));
  }
  if (!data.catalog.some(r=>r.enabled)) return <DeskNote>Hozircha faol tarif yo‘q. <Link href="/portal/client/sos">SOS operatoriga bog‘lanish</Link></DeskNote>;
  return <form className="df-card df-card__b at-stack" onSubmit={submit}>
    <label className="df-field">Ish yo‘nalishi
      <select value={choice} onChange={e=>setChoice(e.target.value)} required>
        <option value="">Tanlang</option>
        {data.catalog.map(r=><option key={r.direction} disabled={!r.enabled} value={r.direction}>{directions[r.direction]}{!r.enabled && " · hozir mavjud emas"}</option>)}
      </select>
    </label>
    {rate && <>
      <p>Bir martalik maslahat · {rate.minutes} daqiqa · <strong>{money(rate.fee)}</strong></p>
      <label className="df-field">Vaziyatni tasvirlang<textarea name="description" rows={3} required maxLength={5000} /></label>
      <Destination value={destination} change={setDestination} />
      <Payment seconds={data.usage?.remaining_seconds} />
      <details><summary>Advokat ishtiroki uchun alohida narxlar</summary>
        {rate.options.map(o=><p key={o.label}>{o.label} · {money(o.price)}</p>)}
      </details>
      {error && <DeskNote tone="bad">{error}</DeskNote>}
      <button disabled={busy} className="df-btn df-btn--pri">{busy ? "Yuborilmoqda…" : "Maslahat so‘rash"}</button>
    </>}
  </form>;
}

function checkoutLink(url: string | null) {
  try {
    const safe = new URL(url || "");
    return safe.protocol === "https:" ? safe.href : null;
  } catch {
    return null;
  }
}

function CaseCard({ item, pro, refresh }: { item: Order; pro: boolean; refresh: Refresh }) {
  const { busy, run, error } = useAction(refresh);
  const router = useRouter();
  const [address, setAddress] = useState<string | null>(null);
  const destination = address ?? item.destination ?? "";
  const path = "/" + encodeURIComponent(item.id);
  const url = checkoutLink(item.checkout_url);
  const pay = !pro && ["payment_pending","attendance_payment"].includes(item.status);
  const select = !pro && item.status === "attendance_hold";
  const decide = pro && item.status === "consulting";
  const expired = !!item.hold_until && Date.parse(item.hold_until) <= Date.now();
  function decision(action: "offer" | "finish") {
    if (action === "finish" && !window.confirm("Maslahatni manzilga chiqmasdan yakunlaysizmi?")) return;
    void run(() => send(path + "/decision", { action, destination: destination.trim() }));
  }
  function checkout(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    if (!fields.has("option") || expired) return;
    void run(() => send(path + "/checkout", {
      option: Number(fields.get("option")), provider: fields.get("provider"), destination: destination.trim(),
    }));
  }
  return <article className="df-card">
    <div className="df-card__h">
      <h2>{directions[item.direction]}</h2>
      <DeskTag tone={closed.includes(item.status) ? "mute" : "info"}>{statuses[item.status] ?? item.status}</DeskTag>
    </div>
    <div className="df-card__b at-stack">
      <time className="at-date">{day(item.created_at)}</time>
      <p>{item.description}</p>
      {item.destination && !select && !decide && <p>Manzil · {item.destination}</p>}
      {item.selected != null && <p>{item.options?.[item.selected]?.label}</p>}
      {item.hold_until && ["attendance_hold","attendance_payment"].includes(item.status) &&
        <DeskNote tone="warn">{expired ? "Kutish vaqti tugadi. Holatni yangilang." : "Advokat " + day(item.hold_until) + " gacha kutadi."}</DeskNote>}
      {!pro && (pay || select || (item.amount === 0 && ["ready_for_assignment","lawyer_offered"].includes(item.status))) && (
        <form className="at-stack" onSubmit={e=>{
          e.preventDefault();
          const values = new FormData(e.currentTarget);
          if (window.confirm("Arizani bekor qilasizmi? Avvalgi havola orqali to‘lamang.")) {
            void run(()=>send(path+"/cancel",{reason_code:values.get("reason_code"),reason:values.get("reason")}));
          }
        }}>
          <details><summary>Arizani bekor qilish</summary>
            <label className="df-field">Sabab<select name="reason_code" required defaultValue="">
              <option value="">Tanlang</option><option value="price_high">Narx qimmatlik qildi</option>
              <option value="no_advocate">Advokat topilmadi</option><option value="changed_mind">Fikrimdan qaytdim</option>
              <option value="advocate_declined">Advokat rad etdi</option><option value="unreachable">Bog‘lanib bo‘lmadi</option>
              <option value="other">Boshqa sabab</option>
            </select></label>
            <label className="df-field">Izoh (boshqa sabab uchun majburiy)<input name="reason" maxLength={1500}/></label>
            <button className="df-btn df-btn--danger" disabled={busy}>Bekor qilish</button>
          </details>
        </form>
      )}
      {item.room_id && item.status === "consulting" && (
        <button type="button" className="df-btn df-btn--pri" disabled={busy} onClick={() => void run(async () => {
          const roomId=item.room_id!;
          const callId=item.active_call_id || (await startCall(roomId,"audio","SOS maslahat")).id;
          if (!openCallRoom({roomId,callId,callType:"audio"})) {
            router.push("/portal/chat/"+encodeURIComponent(roomId)+"?join="+encodeURIComponent(callId));
          }
        })}>{item.active_call_id ? "Qo‘ng‘iroqqa qo‘shilish" : "Qo‘ng‘iroq qilish"}</button>
      )}
      {item.room_id && item.status === "consulting" &&
        <Link className="df-btn df-btn--pri" href={"/portal/chat/"+encodeURIComponent(item.room_id)}>Suhbatni ochish</Link>}
      {(item.status === "consulting" || (!pro && item.status === "ready_for_assignment")) && !item.active_call_id &&
        <button type="button" className="df-btn" disabled={busy} onClick={() => {
          if (window.confirm("Bog‘lana olmadingizmi? Qidiruv yoki maslahat to‘xtaydi. Operator vaziyatni va mavjud to‘lovni tekshiradi.")) {
            void run(() => send(path + "/support", {}));
          }
        }}>Operator yordamiga o‘tkazish</button>}
      {pay && !(item.status === "attendance_payment" && expired) && (url ?
        <a className="df-btn df-btn--pri" href={url} target="_blank" rel="noopener noreferrer">To‘lash · {money(item.amount)}</a>
        : <DeskNote tone="warn">To‘lov havolasi mavjud emas. Holatni yangilang.</DeskNote>)}
      {select && !expired && <form onSubmit={checkout} className="at-stack">
        <fieldset className="at-options">
          <legend>Ishtirok turini tanlang</legend>
          {item.options.map((o,i)=><label className="at-option" key={i}>
            <input type="radio" name="option" value={i} required /><span>{o.label}</span><b>{money(o.price)}</b>
          </label>)}
        </fieldset>
        <Destination value={destination} change={setAddress} />
        <Payment />
        <button className="df-btn df-btn--pri" disabled={busy}>To‘lovga o‘tish</button>
      </form>}
      {decide && <>
        <Destination value={destination} change={setAddress} />
        <div className="at-line">
          <button type="button" className="df-btn df-btn--pri" disabled={busy} onClick={()=>decision("offer")}>Ishtirok narxlarini yuborish</button>
          <button type="button" className="df-btn" disabled={busy} onClick={()=>decision("finish")}>Maslahatni yakunlash</button>
        </div>
      </>}
      {error && <DeskNote tone="bad">{error}</DeskNote>}
    </div>
  </article>;
}

export default function AttendanceDesk({ space }: { space: Space }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const current = useRef<AbortController | null>(null);
  const admin = space === "admin";
  const pro = space === "pro";
  const refresh = useCallback(async () => {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    try {
      const next = await load(controller.signal);
      if (controller.signal.aborted) return;
      setData(next);
      setError("");
    } catch (e) {
      if (!controller.signal.aborted) setError(message(e));
    }
  }, []);
  useEffect(()=>{
    void refresh();
    const visible = () => { if (!document.hidden) void refresh(); };
    document.addEventListener("visibilitychange", visible);
    const timer = admin ? undefined : window.setInterval(visible, 10000);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
      current.current?.abort();
    };
  },[refresh, admin]);
  const allowed = data && (admin ? data.manage : data.role === (pro ? "advokat" : "client"));
  const active = data?.items.filter(i=>!closed.includes(i.status)) ?? [];
  return <DeskFrame title={admin ? "Tergov va sud tariflari" : "Tergov yoki sudda advokat ishtiroki"}
    lead={admin ? "Har bir yo‘nalish uchun maslahat va uchta ishtirok narxini belgilang." : pro ? "Avval mijoz bilan gaplashing. Zarur bo‘lsa, ishtirok narxlarini yuboring." : "Avval advokat bilan gaplashasiz. Kerak bo‘lsa, shu advokatning ishtiroki uchun alohida to‘laysiz."}
    back={{ href: space === "web" ? "/portal/client/sos" : "/workspace/" + space, label: "Orqaga" }}
    actions={<button type="button" className="df-btn" onClick={()=>void refresh()}>Yangilash</button>}>
    <div className="at-stack">
      {error && <DeskNote tone="bad">{error}</DeskNote>}
      {!data && !error && <DeskSkeleton />}
      {data && !allowed && <DeskNote tone="warn">Ushbu bo‘lim uchun ruxsat kerak.</DeskNote>}
      {data && allowed && (admin ?
        data.catalog.map(rate=><Tariff key={rate.direction+":"+rate.revision} rate={rate} refresh={refresh} />) : <>
          {pro && <Link href="/workspace/pro/sos" className="df-btn">SOS takliflari va yo‘l holatini boshqarish</Link>}
          {pro && !data.items.length && <DeskNote>Hozircha biriktirilgan murojaatlar yo‘q.</DeskNote>}
          {!pro && !active.length && <RequestForm data={data} refresh={refresh} />}
          {[...active, ...data.items.filter(i=>closed.includes(i.status))].map(item=>
            <CaseCard item={item} key={item.id+":"+item.status} pro={pro} refresh={refresh} />)}
        </>)}
    </div>
  </DeskFrame>;
}
