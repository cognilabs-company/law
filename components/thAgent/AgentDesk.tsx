"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { listOrders, type BackendOrder } from "@/lib/services/backend";
import DeskFrame from "@/components/deskFrame/DeskFrame";
import { type Profile, type Report, useData, root, agentMinutes } from "./model";
import {
  Tasks,
  Approvals,
  Memories,
  Preferences,
  CasePanel,
  SchedulePanel,
  Retry,
} from "./Panels";
import { Chat } from "./Chat";
import "./style.css";

const tabs = [
  "Suhbat",
  "Ish kartasi",
  "Xotira",
  "Tasdiqlar",
  "Hisobot va vaqt",
  "Sozlamalar",
  "Vazifalar",
];
function Workspace({ token, role }: { token: string; role: string }) {
  const q = useData<Profile>(root + "/profile");
  const [orders, setOrders] = useState<BackendOrder[]>();
  const [error, fail] = useState(false);
  const [order, select] = useState("");
  const [tab, change] = useState(0);
  function leave() {
    return (
      !document.querySelector(
        ".tha-panels textarea:focus, .tha-panels [data-unsaved=true]",
      ) ||
      window.confirm(
        "Saqlanmagan tahrir yoki faol suhbat tugaydi. Davom etasizmi?",
      )
    );
  }
  useEffect(() => {
    let active = true;
    listOrders()
      .then((rows) => {
        if (active) setOrders(rows);
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, []);
  if (!q.data) return <Retry {...q} />;
  const p = q.data;
  return (
    <>
      <div className="tha-toolbar">
        <label>
          Ishni tanlang
          <select
            value={order}
            onChange={(e) => {
              if (leave()) select(e.target.value);
            }}
          >
            <option value="">
              {error ? "Ishlarni olib bo‘lmadi" : "Umumiy · barcha ishlar"}
            </option>
            {orders?.map((o) => (
              <option key={o.id} value={o.id}>
                {o.title || o.serviceName} · {o.id.slice(0, 8)}
              </option>
            ))}
          </select>
        </label>
        <nav aria-label="Agent bo‘limlari">
          {tabs.map((t, i) => (
            <button
              key={t}
              aria-pressed={tab === i}
              onClick={() => {
                if (i !== tab && leave()) change(i);
              }}
            >
              {t}
            </button>
          ))}
        </nav>
      </div>
      <div className="tha-panels">
        {tab === 0 && (
          <Chat
            key={order}
            order={order}
            role={role}
            token={token}
            guidance={p.permissions.screen_guidance}
            voiceApprovals={p.permissions.voice_approvals === true}
          />
        )}
        {tab === 1 &&
          (order ? (
            <CasePanel key={order} order={order} intake={p.permissions.intake} />
          ) : (
            <p>Yuqoridan ko‘rmoqchi bo‘lgan ishingizni tanlang.</p>
          ))}
        {tab === 2 && <Memories key={order} order={order} />}
        {tab === 3 && <Approvals />}
        {tab === 4 && <SchedulePanel />}
        {tab === 6 && <Tasks key={order} order={order} />}
        {tab === 5 && (
          <Preferences
            key={p.revision + String(p.telegram_linked)}
            value={p}
            reload={q.reload}
          />
        )}
      </div>
    </>
  );
}

function Usage() {
  const [days, set] = useState("30");
  const q = useData<Report>(root + "/usage?days=" + days);
  const r = q.data;
  const total = r ? r.edited + r.unchanged : 0;
  const top = Math.max(1, ...(r?.daily || []).map((d) => d.completed));
  return (
    <>
      <div className="tha-line">
        {["7", "30", "90"].map((n) => (
          <button key={n} aria-pressed={n === days} onClick={() => set(n)}>
            {n} kun
          </button>
        ))}
        <button onClick={q.reload}>Yangilash</button>
      </div>
      {r ? (
        <>
          <div className="tha-stats">
            {[
              ["Hozir faol", r.active_now],
              ["Foydalanganlar", r.active_users],
              ["Advokatlar", r.advocates],
              ["Yuristlar", r.jurists],
              ["Jami so‘rovlar", r.runs],
              ["Yakunlangan", r.completed],
              ["Kuniga yakunlangan", r.daily_average],
              ["Vazifalar", r.tasks],
              ["Ovozdan foydalanganlar", r.voice_users],
            ].map(([label, n]) => (
              <article className="tha-card" key={label}>
                <small>{label}</small>
                <h2>{n ?? "—"}</h2>
              </article>
            ))}
          </div>
          <section className="tha-card">
            <h2>Kuniga o‘rtacha foydalanish vaqti</h2>
            <p>
              Har bir mutaxassis uchun faqat agentdan foydalangan kunlari hisobga
              olinadi. Ovozli suhbat va agent bilan faol ishlash vaqti qo‘shiladi.
              Suhbat paytida bajarilgan ishlar ikki marta hisoblanmaydi.
            </p>
            <dl className="tha-stats tha-time">
              {([
                ["Bir mutaxassisga", r.avg_agent_minutes],
                ["Bir advokatga", r.avg_advocate_minutes],
                ["Bir yuristga", r.avg_jurist_minutes],
                ["Shundan ovozli suhbat · bir mutaxassisga", r.avg_voice_minutes],
              ] as const).map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{agentMinutes(value)}</dd>
                </div>
              ))}
            </dl>
          </section>
          <section className="tha-card">
            <h2>Agent tayyorlagan matnlar</h2>
            <p>
              Tahrirsiz · {r.unchanged} &nbsp; Tahrirlangan · {r.edited} &nbsp;
              Dastlabki nusxa yo‘q · {r.unknown_baseline}
            </p>
            {total ? (
              <>
                <progress
                  max={total}
                  value={r.unchanged}
                  aria-label="Tahrirsiz ishlatilgan matnlar"
                />
                <p>
                  {Math.round((100 * r.unchanged) / total)}% matn
                  o‘zgartirilmagan. O‘rtacha o‘zgarish{" "}
                  {r.avg_change_percent == null
                    ? "—"
                    : r.avg_change_percent + "%"}
                  .
                </p>
              </>
            ) : (
              <p>Taqqoslash uchun ma’lumot yo‘q.</p>
            )}
          </section>
          <section className="tha-card tha-table">
            <h2>Kunlar bo‘yicha</h2>
            <table>
              <thead>
                <tr>
                  {[
                    "Sana",
                    "Foydalanuvchilar",
                    "So‘rovlar",
                    "Yakunlangan",
                    "Ovozli daqiqa",
                  ].map((t) => (
                    <th key={t}>{t}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {r.daily.map((d) => (
                  <tr key={d.date}>
                    <td>{d.date}</td>
                    <td>{d.users}</td>
                    <td>{d.runs}</td>
                    <td>
                      {d.completed}{" "}
                      <progress
                        max={top}
                        value={d.completed}
                        aria-label={d.date}
                      />
                    </td>
                    <td>{d.voice_minutes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      ) : (
        <Retry {...q} />
      )}
    </>
  );
}

export default function AgentDesk({ admin = false }: { admin?: boolean }) {
  const { ready, session } = useAuth();
  return (
    <DeskFrame
      title={admin ? "TH AI Agent · Foydalanish" : "TH AI Agent"}
      lead={
        admin
          ? "Mutaxassislar faolligi va agent yordami bilan bajarilgan ishlar."
          : "Ishlaringiz, yozishmalaringiz va uchrashuvlaringiz uchun shaxsiy yordamchi."
      }
      back={{
        href: admin ? "/workspace/admin" : "/workspace/pro",
        label: admin ? "Boshqaruv" : "Mutaxassislar",
      }}
      className="tha"
      wide
    >
      {!ready ? (
        <p>Yuklanmoqda…</p>
      ) : !session?.token ? (
        <p>Tizimga kiring.</p>
      ) : admin ? (
        <Usage key={session.id} />
      ) : ["advocate", "lawyer"].includes(session.role) ? (
        <Workspace
          key={session.id + session.role}
          token={session.token}
          role={session.role}
        />
      ) : (
        <p>Bu bo‘lim mutaxassislarga mo‘ljallangan.</p>
      )}
    </DeskFrame>
  );
}
