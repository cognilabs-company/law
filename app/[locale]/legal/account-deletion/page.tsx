import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";

type Props = { params: Promise<{ locale: string }> };

const KEEP_YEARS = "3";
const EMAIL = "zyovuddnov1@gmail.com";

type Copy = {
  title: string;
  lead: string;
  how: string;
  steps: string[];
  deleted: string;
  deletedList: string[];
  kept: string;
  keptList: string[];
  open: string;
  note: string;
  cta: string;
};

const COPY: Record<string, Copy> = {
  uz: {
    title: "Tezkor Himoya: hisobni va ma'lumotlarni o'chirish",
    lead: "Bu sahifada Tezkor Himoya ilovasidagi hisobingizni o'chirishni qanday so'rashingiz va qaysi ma'lumotlar o'chirilishi yoki saqlanishi tushuntirilgan.",
    how: "Hisobni o'chirishni so'rash",
    steps: [
      "Ilovaga yoki saytga kiring, Profil → Xavfsizlik bo'limida «Hisobni yopish» tugmasini bosing.",
      "Ogohlantirishni o'qing va tasdiqlash kodini oling. Kodni kiriting, roziligingizni belgilang va so'rovni yuboring. Sababini yozish ixtiyoriy.",
      "Hisobingizni o'chirish so'rovi tasdiqlangach, uni 3 kun ichida bekor qilishingiz mumkin. Muddat tugagach, hisobga kirish va uni qayta tiklash imkoni bo'lmaydi. Aniq muddat ilovada ko'rsatiladi.",
      `Hisobingizga kira olmasangiz, ${EMAIL} manziliga «Hisobni o'chirish» mavzusida xat yuboring va hisob ro'yxatdan o'tgan telefon raqamini ko'rsating.`,
    ],
    deleted: "Nima o'chiriladi",
    deletedList: [
      "Hisobingiz yopiladi va ilovaga kirish imkoni to'xtatiladi.",
      "Profil ma'lumotlari: ism, telefon raqami, hudud va boshqa shaxsiy ma'lumotlar.",
      "Chatlardagi xabarlar, yuklangan fayllar va hujjatlar.",
    ],
    kept: "Nima saqlanadi",
    keptList: [
      `To'lov va buyurtma yozuvlari (summa, sana, holat) qonun talablariga ko'ra ${KEEP_YEARS} yil saqlanadi. Ularda shaxsiy ma'lumotlar minimal darajada qoldiriladi.`,
      "Xavfsizlik va firibgarlikka qarshi kurash uchun zarur bo'lgan yozuvlar.",
    ],
    open: "Faol obuna yoki tugallanmagan buyurtma",
    note: "Faol buyurtma, ish, hujjat so'rovi, qo'ng'iroq, yakunlanmagan to'lov, qaytarish yoki hisob-kitob bo'lsa, avval ular hal bo'lishi kerak — ilova nima to'sqinlik qilayotganini ko'rsatadi. Faol obuna muddati tugashini kutish kerak; avtomatik yangilanishni alohida o'chirishingiz mumkin. So'rov hech qanday pulni avtomatik qaytarmaydi. Hisob o'chirilgach, uni tiklab bo'lmaydi — keyin ro'yxatdan o'tsangiz, yangi, alohida hisob ochiladi.",
    cta: "Kira olmasangiz: xat yuborish",
  },
  ru: {
    title: "Tezkor Himoya: удаление аккаунта и данных",
    lead: "На этой странице объясняется, как запросить удаление аккаунта в приложении Tezkor Himoya и какие данные удаляются или сохраняются.",
    how: "Как запросить удаление",
    steps: [
      "Войдите в приложение или на сайт и нажмите «Закрыть аккаунт» в разделе Профиль → Безопасность.",
      "Прочитайте предупреждение и получите код подтверждения. Введите код, отметьте согласие и отправьте запрос. Причину указывать не обязательно.",
      "После подтверждения запроса на удаление у вас будет 3 дня, чтобы его отменить. По истечении этого срока войти в аккаунт или восстановить его будет невозможно. Точный срок показывается в приложении.",
      `Если войти в аккаунт не получается, напишите на ${EMAIL} с темой «Удаление аккаунта» и укажите номер телефона, на который зарегистрирован аккаунт.`,
    ],
    deleted: "Что удаляется",
    deletedList: [
      "Аккаунт закрывается, вход в приложение прекращается.",
      "Данные профиля: имя, номер телефона, регион и другие личные данные.",
      "Сообщения в чатах, загруженные файлы и документы.",
    ],
    kept: "Что сохраняется",
    keptList: [
      `Записи о платежах и заказах (сумма, дата, статус) хранятся ${KEEP_YEARS} года согласно требованиям законодательства. Личные данные в них сводятся к минимуму.`,
      "Записи, необходимые для безопасности и борьбы с мошенничеством.",
    ],
    open: "Активная подписка или незавершённый заказ",
    note: "Активный заказ, дело, запрос документа, звонок, незавершённый платёж, возврат или расчёт нужно сначала завершить — приложение покажет, что мешает. Активная подписка должна дойти до даты окончания; автопродление можно отключить отдельно. Запрос не возвращает деньги автоматически. Удалённый аккаунт восстановить нельзя — новая регистрация создаст отдельный аккаунт.",
    cta: "Не можете войти: написать письмо",
  },
  en: {
    title: "Tezkor Himoya: delete your account and data",
    lead: "This page explains how to request deletion of your Tezkor Himoya account and which data is deleted or kept.",
    how: "How to request deletion",
    steps: [
      "Sign in to the app or the website and press “Close account” under Profile → Security.",
      "Read the notice and get a confirmation code. Enter the code, tick the consent box and send the request. Giving a reason is optional.",
      "After confirming your account deletion request, you have 3 days to cancel it. After that deadline, you will no longer be able to sign in or restore the account. The exact deadline is shown in the app.",
      `If you cannot sign in, email ${EMAIL} with the subject “Account deletion” and state the phone number your account is registered with.`,
    ],
    deleted: "What is deleted",
    deletedList: [
      "Your account is closed and sign-in stops working.",
      "Profile data: name, phone number, region and other personal details.",
      "Chat messages, uploaded files and documents.",
    ],
    kept: "What is kept",
    keptList: [
      `Payment and order records (amount, date, status) are kept for ${KEEP_YEARS} years as required by law, with personal data minimised.`,
      "Records needed for security and fraud prevention.",
    ],
    open: "Active subscription or unfinished order",
    note: "An active order, case, document request or call, an unfinished payment, refund or settlement must be resolved first — the app shows what is in the way. An active subscription must reach its end date; auto-renewal can be turned off separately. The request does not refund any money automatically. A deleted account cannot be restored — registering later creates a new, separate account.",
    cta: "Cannot sign in? Email us",
  },
};

const pick = (locale: string): Copy => COPY[locale] ?? COPY.uz;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  return { title: pick(locale).title };
}

export default async function Page({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const c = pick(locale);
  return (
    <section className="sec legal">
      <div className="wrap legal__in">
        <h1 className="h2">{c.title}</h1>
        <article className="legal__body">
          <p>{c.lead}</p>
          <h2>{c.how}</h2>
          <ol>
            {c.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
          <p className="legal__act">
            <a className="btn btn--pri" href={`mailto:${EMAIL}?subject=${encodeURIComponent(c.title)}`}>
              {c.cta}
            </a>
          </p>
          <h2>{c.deleted}</h2>
          <ul>
            {c.deletedList.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
          <h2>{c.kept}</h2>
          <ul>
            {c.keptList.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
          <h2>{c.open}</h2>
          <p>{c.note}</p>
        </article>
      </div>
    </section>
  );
}
