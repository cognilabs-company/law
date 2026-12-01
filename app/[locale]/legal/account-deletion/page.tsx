import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";

type Props = { params: Promise<{ locale: string }> };

const PROCESS_DAYS = "30";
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
      "Ilovada yoki saytda profil sozlamalarini oching va «Hisobimni o'chirish» ni bosing. Sizga faqat hisobni o'chirish uchun kod yuboriladi.",
      "Kodni kiriting va roziligingizni belgilang. So'rov tasdiqlangach, barcha qurilmalardan chiqasiz.",
      "Hisob 3 kundan (72 soatdan) keyin o'chiriladi. Shu muddatda qayta kirib, so'rovni bekor qilishingiz mumkin.",
      `Hisobga kira olmasangiz, ${EMAIL} manziliga «Hisobni o'chirish» mavzusida xat yuboring va ro'yxatdan o'tgan telefon raqamini ko'rsating. Bunday so'rov ${PROCESS_DAYS} kun ichida bajariladi.`,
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
    note: "Faol ishlar, hal qilinmagan to'lovlar yoki faol obuna bo'lsa, hisobni hozircha o'chirib bo'lmaydi: avval ishlarni yakunlang, obunaning avtomatik yangilanishini o'chiring va muddati tugashini kuting. Hisob o'chirilgach, uni tiklab bo'lmaydi — keyinroq yangi hisob yaratishingiz mumkin.",
    cta: "Hisobga kira olmasangiz: xat yuborish",
  },
  ru: {
    title: "Tezkor Himoya: удаление аккаунта и данных",
    lead: "На этой странице объясняется, как запросить удаление аккаунта в приложении Tezkor Himoya и какие данные удаляются или сохраняются.",
    how: "Как запросить удаление",
    steps: [
      "В приложении или на сайте откройте настройки профиля и нажмите «Удалить аккаунт». Мы отправим код, который действует только для удаления аккаунта.",
      "Введите код и отметьте своё согласие. После подтверждения вы выйдете со всех устройств.",
      "Аккаунт удаляется через 3 дня (72 часа). В этот срок можно войти снова и отменить запрос.",
      `Если войти не получается, отправьте письмо на ${EMAIL} с темой «Удаление аккаунта» и укажите номер телефона, на который зарегистрирован аккаунт. Такой запрос выполняется в течение ${PROCESS_DAYS} дней.`,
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
    note: "Пока есть активные дела, неурегулированные платежи или активная подписка, удалить аккаунт нельзя: сначала завершите дела, отключите автопродление подписки и дождитесь окончания её срока. После удаления аккаунт восстановить нельзя — позже можно создать новый.",
    cta: "Не получается войти: написать письмо",
  },
  en: {
    title: "Tezkor Himoya: delete your account and data",
    lead: "This page explains how to request deletion of your Tezkor Himoya account and which data is deleted or kept.",
    how: "How to request deletion",
    steps: [
      "In the app or on the website, open your profile settings and press “Delete account”. We send a code that works only for deleting the account.",
      "Enter the code and tick your consent. Once confirmed, you're signed out on every device.",
      "The account is deleted after 3 days (72 hours). Until then you can sign in again and cancel the request.",
      `If you can't sign in, email ${EMAIL} with the subject “Account deletion” and state the phone number your account is registered with. Such a request is completed within ${PROCESS_DAYS} days.`,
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
    note: "While you have active work, unsettled payments or an active subscription, the account can't be deleted: finish the work first, turn off the subscription's auto-renewal and wait for it to end. A deleted account cannot be restored — you can create a new one later.",
    cta: "Can't sign in? Email us",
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
