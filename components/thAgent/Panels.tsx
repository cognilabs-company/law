import { IntakePanel } from "./Intake";
import { useState } from "react";
import { http } from "@/lib/http";
import {
  type Case,
  type Profile,
  type Decision,
  type Note,
  type Rules,
  type Schedule,
  useData,
  write,
  root,
  outreach,
  explain,
} from "./model";

export function Save({
  label,
  run,
}: {
  label: string;
  run: () => Promise<void>;
}) {
  const [status, set] = useState("");
  return (
    <div className="tha-line">
      <button
        className="tha-main"
        disabled={status === "…"}
        onClick={async () => {
          set("…");
          try {
            await run();
            set("Saqlandi");
          } catch (e) {
            set(explain(e));
          }
        }}
      >
        {label}
      </button>
      <small role="status">{status}</small>
    </div>
  );
}
export function Details({ data }: { data: unknown }) {
  if (data == null || data === "") return null;
  if (Array.isArray(data))
    return (
      <ul>
        {data.map((v, i) => (
          <li key={i}>
            <Details data={v} />
          </li>
        ))}
      </ul>
    );
  if (typeof data === "object")
    return (
      <dl>
        {Object.entries(data)
          .filter(([k]) => !/(secret|token|hash|password)/i.test(k))
          .map(([k, v]) => (
            <div key={k}>
              <dt>{k.replaceAll("_", " ")}</dt>
              <dd>
                <Details data={v} />
              </dd>
            </div>
          ))}
      </dl>
    );
  return <span>{String(data)}</span>;
}
export function Retry({
  error,
  reload,
}: {
  error?: string;
  reload: () => void;
}) {
  return error ? (
    <p role="alert">
      {error} <button onClick={reload}>Yangilash</button>
    </p>
  ) : (
    <p role="status">Yuklanmoqda…</p>
  );
}

function Check({
  on,
  title,
  toggle,
}: {
  on: boolean;
  title: string;
  toggle: (v: boolean) => void;
}) {
  return (
    <label className="tha-check">
      <input
        type="checkbox"
        checked={!!on}
        onChange={(e) => toggle(e.target.checked)}
      />
      {title}
    </label>
  );
}
const rules: Record<keyof Rules, string> = {
  intake: "Mijozdan ma’lumot yig‘ish",
  voice_approvals: "Muhim amallarni ovozli kod bilan tasdiqlash",
  client_calls: "Rozilik bilan mijozga qo‘ng‘iroq",
  screen_guidance: "Ekranda yo‘l ko‘rsatish",
  auto_memory: "Muhim tanlovlarni eslab qolish",
  copilot: "Suhbat vaqtida yordam",
  reminders: "Ish eslatmalarini yuborish",
};
export function Preferences({
  value,
  reload,
}: {
  value: Profile;
  reload: () => void;
}) {
  const [p, set] = useState(value);
  const [link, show] = useState("");
  return (
    <section
      className="tha-card"
      data-unsaved={JSON.stringify(p) !== JSON.stringify(value)}
    >
      <h2>Agent vakolatlari</h2>
      <Check
        on={p.enabled}
        title="Barcha ishlarimda agentni yoqish"
        toggle={(enabled) => set({ ...p, enabled })}
      />
      <p>
        Har bir ish uchun alohida tanlov qo‘yish mumkin. Muhim xabar va yakuniy
        hujjat tasdiqlanmaguncha yuborilmaydi.
      </p>
      <label>
        Murojaat nomi
        <input
          value={p.display_name || ""}
          placeholder="Profildagi ism"
          maxLength={90}
          onChange={(e) => set({ ...p, display_name: e.target.value })}
        />
      </label>
      <div className="tha-grid">
        {(Object.keys(rules) as (keyof Rules)[]).map((k) => (
          <Check
            key={k}
            on={p.permissions[k]}
            title={rules[k]}
            toggle={(v) =>
              set({ ...p, permissions: { ...p.permissions, [k]: v } })
            }
          />
        ))}
      </div>
      <Save
        label="Vakolatlarni saqlash"
        run={async () => {
          await write(
            root + "/profile",
            {
              enabled: p.enabled,
              display_name: p.display_name,
              permissions: p.permissions,
              revision: p.revision,
            },
            "PUT",
          );
          reload();
        }}
      />
      <hr />
      <h3>Telegram</h3>
      {p.telegram_linked ? (
        <Save
          label="Telegramni uzish"
          run={async () => {
            await http(root + "/telegram/link", { method: "DELETE" });
            reload();
          }}
        />
      ) : p.telegram_available ? (
        <>
          <Save
            label="Ulanish havolasini olish"
            run={async () => {
              const r = await write<{ url: string }>(
                root + "/telegram/link",
                {},
              );
              if (new URL(r.url).origin !== "https://t.me") throw Error();
              show(r.url);
            }}
          />
          {link && (
            <div className="tha-line">
              <a target="_blank" rel="noreferrer" href={link}>
                Botni ochish ↗
              </a>
              <button onClick={reload}>Ulanishni tekshirish</button>
            </div>
          )}
        </>
      ) : (
        <p>Bot hozir ulanmagan.</p>
      )}
    </section>
  );
}

const channelNames: Record<string, string> = {
  in_app: "Kabinet",
  push: "Push",
  telegram: "Telegram",
  in_app_call: "Ilovada qo‘ng‘iroq",
  phone: "Telefon",
};
function Channels({
  channels,
  set,
}: {
  channels: string[];
  set: (v: string[]) => void;
}) {
  return (
    <div className="tha-line">
      {Object.entries(channelNames).map(([key, label]) => (
        <Check
          key={key}
          on={channels.includes(key)}
          title={label}
          toggle={(v) =>
            set(v ? [...channels, key] : channels.filter((c) => c !== key))
          }
        />
      ))}
    </div>
  );
}
function Hours({ value, reload }: { value: Schedule; reload: () => void }) {
  const [s, set] = useState(value);
  const [date, day] = useState("");
  const [slot, choose] = useState("morning");
  const [channels, change] = useState<string[]>([]);
  const [summary, view] = useState("");
  return (
    <section
      className="tha-card"
      data-unsaved={JSON.stringify(s) !== JSON.stringify(value)}
    >
      <h2>Hisobot va eslatmalar</h2>
      <p>
        Vaqt Toshkent bo‘yicha. Qo‘ng‘iroqlar uchun tegishli ruxsat ham yoqilgan
        bo‘lishi kerak.
      </p>
      {(["briefing", "evening"] as const).map((which) => {
        const flag = `${which}_opt_in` as const,
          time = `${which}_time` as const,
          list = `${which}_channels` as const;
        return (
          <fieldset key={which}>
            <legend>{which === "briefing" ? "Ertalab" : "Kechqurun"}</legend>
            <div className="tha-line">
              <Check
                title="Hisobot olish"
                on={s[flag]}
                toggle={(v) => set({ ...s, [flag]: v })}
              />
              <input
                type="time"
                aria-label="Hisobot vaqti"
                value={s[time] || ""}
                onChange={(e) => set({ ...s, [time]: e.target.value })}
              />
              <button
                onClick={() =>
                  http<{ text: string }>(
                    outreach +
                      "/briefing/today?slot=" +
                      (which === "briefing" ? "morning" : "evening"),
                  )
                    .then((r) => view(r.text))
                    .catch((e) => view(explain(e)))
                }
              >
                Bugungi hisobot
              </button>
            </div>
            <Channels
              channels={s[list] || []}
              set={(v) => set({ ...s, [list]: v })}
            />
          </fieldset>
        );
      })}
      {summary && <blockquote>{summary}</blockquote>}
      <h3>Ish kunlari</h3>
      <div className="tha-line">
        {["Du", "Se", "Ch", "Pa", "Ju", "Sh", "Ya"].map((t, i) => (
          <Check
            key={i}
            title={t}
            on={s.work_days?.includes(i + 1)}
            toggle={(v) =>
              set({
                ...s,
                work_days: v
                  ? [...(s.work_days || []), i + 1]
                  : s.work_days.filter((n) => n !== i + 1),
              })
            }
          />
        ))}
      </div>
      <div className="tha-grid">
        {(["work_start", "work_end", "quiet_start", "quiet_end"] as const).map(
          (k, i) => (
            <label key={k}>
              {
                [
                  "Ish boshlanishi",
                  "Ish tugashi",
                  "Jim rejim boshlanishi",
                  "Jim rejim tugashi",
                ][i]
              }
              <input
                type="time"
                value={s[k] || ""}
                onChange={(e) => set({ ...s, [k]: e.target.value })}
              />
            </label>
          ),
        )}
      </div>
      <Check
        title="Ilova ichida qo‘ng‘iroq qilish"
        on={s.calls_enabled}
        toggle={(calls_enabled) => set({ ...s, calls_enabled })}
      />
      <Check
        title="Muhim eslatmada javob bermasam telefonimga qo‘ng‘iroq qilishga roziman"
        on={s.phone_consent}
        toggle={(phone_consent) => set({ ...s, phone_consent })}
      />
      <Save
        label="Jadvalni saqlash"
        run={async () => {
          const {
            briefing_opt_in,
            briefing_time,
            briefing_channels,
            evening_opt_in,
            evening_time,
            evening_channels,
            work_days,
            work_start,
            work_end,
            quiet_start,
            quiet_end,
            calls_enabled,
            phone_consent,
          } = s;
          await write(
            outreach + "/settings",
            {
              briefing_opt_in,
              briefing_time,
              briefing_channels,
              evening_opt_in,
              evening_time,
              evening_channels,
              work_days,
              work_start,
              work_end,
              quiet_start,
              quiet_end,
              calls_enabled,
              phone_consent,
            },
            "PUT",
          );
          reload();
        }}
      />
      <hr />
      <h3>Bir kunlik o‘zgarish</h3>
      <div className="tha-line">
        <input
          type="date"
          aria-label="Sana"
          value={date}
          onChange={(e) => day(e.target.value)}
        />
        <select
          aria-label="Hisobot"
          value={slot}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="morning">Ertalab</option>
          <option value="evening">Kechqurun</option>
        </select>
      </div>
      <Channels channels={channels} set={change} />
      {date && (
        <Save
          label={
            channels.length
              ? "Faqat shu safar qo‘llash"
              : "Bu safar hisobotni o‘tkazish"
          }
          run={async () => {
            await write(
              outreach + "/settings",
              { override: { date, slot, channels } },
              "PUT",
            );
            reload();
          }}
        />
      )}
    </section>
  );
}
export function SchedulePanel() {
  const q = useData<{ settings: Schedule }>(outreach + "/settings");
  return q.data ? (
    <Hours
      key={JSON.stringify(q.data)}
      value={q.data.settings}
      reload={q.reload}
    />
  ) : (
    <Retry {...q} />
  );
}

function Memo({ item, reload }: { item: Note; reload: () => void }) {
  const [text, set] = useState(item.text);
  return (
    <fieldset>
      <legend>
        {item.source} · {new Date(item.updated_at).toLocaleDateString("uz")}
      </legend>
      <textarea
        data-unsaved={text !== item.text}
        maxLength={800}
        aria-label="Xotira matni"
        value={text}
        onChange={(e) => set(e.target.value)}
      />
      <div className="tha-line">
        {text !== item.text && (
          <Save
            label="Saqlash"
            run={async () => {
              await write(
                root + "/memory/" + item.id,
                { text, revision: item.revision },
                "PATCH",
              );
              reload();
            }}
          />
        )}
        <Save
          label="O‘chirish"
          run={async () => {
            if (!window.confirm("Xotiradan butunlay o‘chirasizmi?"))
              throw new Error();
            await http(root + "/memory/" + item.id, { method: "DELETE" });
            reload();
          }}
        />
      </div>
    </fieldset>
  );
}
export function Memories({ order }: { order: string }) {
  const q = useData<{ items: Note[] }>(
    root + "/memory" + (order ? "?order_id=" + encodeURIComponent(order) : ""),
  );
  const [text, set] = useState("");
  return (
    <section className="tha-card">
      <h2>{order ? "Shu ish xotirasi" : "Shaxsiy ish uslubim"}</h2>
      <p>
        {order
          ? "Bu ma’lumot faqat tanlangan ishga tegishli."
          : "Javob uslubi va ish tartibi kabi umumiy tanlovlarni saqlang. Mijoz ma’lumotlari uchun yuqoridan ishni tanlang."}
      </p>
      <textarea
        data-unsaved={!!text}
        maxLength={800}
        aria-label="Yangi qayd"
        value={text}
        onChange={(e) => set(e.target.value)}
        placeholder="Eslab qolish kerak bo‘lgan ma’lumot…"
      />
      {text.trim() && (
        <Save
          label="Xotiraga qo‘shish"
          run={async () => {
            await write(root + "/memory", {
              text: text.trim(),
              order_id: order || undefined,
            });
            set("");
            q.reload();
          }}
        />
      )}
      {!q.data ? (
        <Retry {...q} />
      ) : q.data.items.length ? (
        q.data.items.map((n) => (
          <Memo key={n.id + n.revision} item={n} reload={q.reload} />
        ))
      ) : (
        <p>Hali qayd yo‘q.</p>
      )}
    </section>
  );
}
export function CasePanel({ order, intake }: { order: string; intake: boolean }) {
  const path = root + "/cases/" + encodeURIComponent(order);
  const q = useData<Case>(path),
    data = q.data;
  const [failure, set] = useState("");
  if (!data) return <Retry {...q} />;
  return (
    <section className="tha-card">
      <h2>Ish kartasi</h2>
      <label>
        Bu ishda agent
        <select
          value={String(data.override)}
          onChange={async (e) => {
            try {
              await write(
                path,
                {
                  revision: data.revision,
                  enabled:
                    e.target.value === "null"
                      ? null
                      : e.target.value === "true",
                },
                "PUT",
              );
              q.reload();
              set("");
            } catch (err) {
              set(explain(err));
            }
          }}
        >
          <option value="null">Umumiy sozlama</option>
          <option value="true">Yoqilgan</option>
          <option value="false">O‘chirilgan</option>
        </select>
      </label>
      {failure && <p role="alert">{failure}</p>}
      {intake && data.enabled && <IntakePanel order={order} status={data.status} pro />}
      <h3>Vaziyat</h3>
      <Details data={data.summary} />
      <h3>Faktlar</h3>
      <Details data={data.facts} />
      <h3>Xavflar</h3>
      <Details data={data.risks} />
      <h3>Muddatlar</h3>
      <Details data={data.deadlines} />
      <h3>Yetishmayotgan ma’lumotlar</h3>
      <Details data={data.missing} />
      <h3>Topshiriqlar</h3>
      <Details data={data.tasks} />
      <h3>Keyingi qadamlar</h3>
      <Details data={data.advice} />
    </section>
  );
}

export function Review({
  item,
  reload,
}: {
  item: Decision;
  reload: () => void;
}) {
  const [draft, set] = useState(item.client_message?.body_text || "");
  const [busy, lock] = useState(false);
  const [error, err] = useState("");
  const path = "/agent/approvals/" + item.id;
  async function submit(action: "edit" | "approve" | "reject") {
    lock(true);
    try {
      if (action === "edit")
        await write(
          path + "/message",
          { body_text: draft, payload_hash: item.payload_hash },
          "PATCH",
        );
      else
        await write(path + "/decision", {
          decision: action,
          channel: "in_app",
          payload_hash: item.payload_hash,
        });
      reload();
    } catch (e) {
      err(explain(e));
      lock(false);
    }
  }
  return (
    <section className="tha-card">
      <small>
        {item.action_type} · {item.risk} ·{" "}
        {new Date(item.expires_at).toLocaleString("uz")}
      </small>
      <h3>{item.summary}</h3>
      {item.client_message ? (
        <label>
          Mijoz ·{" "}
          {item.client_message.client_name || item.client_message.client_id}
          <textarea
            data-unsaved={draft !== item.client_message.body_text}
            maxLength={2000}
            value={draft}
            disabled={busy}
            onChange={(e) => set(e.target.value)}
          />
        </label>
      ) : (
        <Details data={item.payload} />
      )}
      <div className="tha-line">
        <button disabled={busy} onClick={() => submit("reject")}>
          Rad etish
        </button>
        {item.client_message && draft !== item.client_message.body_text ? (
          <button
            disabled={busy || draft.trim().length < 10}
            onClick={() => submit("edit")}
          >
            Tahrirni saqlash
          </button>
        ) : (
          <button
            className="tha-main"
            disabled={
              busy ||
              !item.payload_hash ||
              (item.action_type === "agent.client_message.send" &&
                !item.client_message)
            }
            onClick={() => submit("approve")}
          >
            {item.client_message ? "Tasdiqlash va yuborish" : "Tasdiqlash"}
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
function ReviewItem({ id, reload }: { id: string; reload: () => void }) {
  const q = useData<Decision>("/agent/approvals/" + id);
  if (!q.data) return <Retry {...q} />;
  if (q.data.status !== "pending")
    return <p>Amal holati o‘zgardi. Ro‘yxatni yangilang.</p>;
  return (
    <Review
      key={q.data.payload_hash}
      item={q.data}
      reload={() => {
        q.reload();
        reload();
      }}
    />
  );
}
export function Approvals() {
  const q = useData<{ items: Decision[] }>(
    "/agent/approvals?status=pending&limit=100",
  );
  const [id, set] = useState("");
  if (!q.data) return <Retry {...q} />;
  return (
    <>
      <button onClick={q.reload}>Yangilash</button>
      {q.data.items.length ? (
        q.data.items.map((a) =>
          id === a.id ? (
            <ReviewItem key={a.id + a.payload_hash} id={id} reload={q.reload} />
          ) : (
            <button key={a.id} onClick={() => set(a.id)}>
              {a.summary} →
            </button>
          ),
        )
      ) : (
        <p>Tasdiq kutayotgan amal yo‘q.</p>
      )}
    </>
  );
}
type Task = {
  id: string;
  title: string;
  due_at?: string;
  remind_at?: string;
  status: string;
};
export function Tasks({ order }: { order: string }) {
  const tasks = useData<{ items: Task[] }>(
    "/agent/tasks?limit=100" +
      (order ? "&order_id=" + encodeURIComponent(order) : ""),
  );
  const reminders = useData<{ items: Task[] }>(
    "/agent/reminders?status=scheduled&limit=100",
  );
  const [title, name] = useState("");
  const [due, date] = useState("");
  const [notify, set] = useState(false);
  const [request, id] = useState("");
  return (
    <section className="tha-card" data-unsaved={!!title}>
      <h2>Topshiriqlar</h2>
      <div className="tha-grid">
        <label>
          Vazifa nomi
          <input
            maxLength={300}
            value={title}
            onChange={(e) => {
              name(e.target.value);
              id("");
            }}
          />
        </label>
        <label>
          Muddat · mahalliy vaqt
          <input
            type="datetime-local"
            value={due}
            onChange={(e) => {
              date(e.target.value);
              id("");
            }}
          />
        </label>
      </div>
      {due && (
        <Check
          title="15 daqiqa oldin eslatish"
          on={notify}
          toggle={(v) => {
            set(v);
            id("");
          }}
        />
      )}
      {title.trim() && (
        <Save
          label="Vazifa qo‘shish"
          run={async () => {
            const key = request || crypto.randomUUID();
            id(key);
            await write("/agent/tasks", {
              title: title.trim(),
              order_id: order || undefined,
              client_request_id: key,
              due_at: due ? new Date(due).toISOString() : undefined,
              reminder_minutes_before: due && notify ? 15 : undefined,
            });
            id("");
            name("");
            date("");
            set(false);
            tasks.reload();
            reminders.reload();
          }}
        />
      )}
      {!tasks.data ? (
        <Retry {...tasks} />
      ) : !tasks.data.items.length ? (
        <p>Topshiriqlar yo‘q.</p>
      ) : (
        tasks.data.items.map((t) => (
          <fieldset key={t.id}>
            <legend>{t.title}</legend>
            <small>
              {t.due_at
                ? new Date(t.due_at).toLocaleString("uz")
                : "Muddat belgilanmagan"}
            </small>
            {["open", "in_progress"].includes(t.status) ? (
              <Save
                label="Bajarildi"
                run={async () => {
                  await write(
                    "/agent/tasks/" + t.id,
                    { status: "done" },
                    "PATCH",
                  );
                  tasks.reload();
                  reminders.reload();
                }}
              />
            ) : (
              <p>{t.status === "done" ? "Bajarildi" : "Bekor qilingan"}</p>
            )}
          </fieldset>
        ))
      )}
      {!order && (
        <>
          <h3>Kutilayotgan eslatmalar</h3>
          {!reminders.data ? (
            <Retry {...reminders} />
          ) : !reminders.data.items.length ? (
            <p>Eslatmalar yo‘q.</p>
          ) : (
            reminders.data.items.map((r) => (
              <fieldset key={r.id}>
                <legend>{r.title}</legend>
                <p>
                  {r.remind_at && new Date(r.remind_at).toLocaleString("uz")}
                </p>
                <Save
                  label="Eslatmani bekor qilish"
                  run={async () => {
                    await write("/agent/reminders/" + r.id + "/cancel", {});
                    reminders.reload();
                  }}
                />
              </fieldset>
            ))
          )}
        </>
      )}
    </section>
  );
}
