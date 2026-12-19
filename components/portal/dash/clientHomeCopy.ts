export type HomeCopy = {
  intro: { title: string; lead: string };
  sos: {
    title: string;
    lead: string;
    callT: string;
    callS: string;
    callTag: string;
    docsT: string;
    docsS: string;
    docsTag: string;
    atT: string;
    atS: string;
    atTag: string;
    minutes: string;
    minutesReset: string;
  };
  adv: { badge: string; title: string; text: string; p1: string; p2: string; p3: string; cta: string };
  svc: { kicker: string; open: string };
  ui: { popular: string; resume: string; account: string };
  mine: {
    title: string;
    lead: string;
    ordersT: string;
    payDue: string;
    payDueCta: string;
    paymentsT: string;
    paymentsAll: string;
    paymentsEmpty: string;
    paymentsError: string;
    consultT: string;
    consultAll: string;
    consultEmpty: string;
    consultEmptyCta: string;
    consultError: string;
    supportT: string;
    supportAll: string;
    supportEmpty: string;
    supportCta: string;
    supportOpen: string;
    supportError: string;
    retry: string;
    unread: string;
    receipt: string;
    sum: string;
  };
  more: { title: string; lead: string };
};

const uz: HomeCopy = {
  intro: {
    title: "Nimaga yordam kerak?",
    lead: "Vaziyatingizni yozing yoki xizmatni ro‘yxatdan tanlang.",
  },
  sos: {
    title: "Shoshilinch yordam",
    lead: "Vaziyat kutmaydigan bo'lsa, o'zingizga mos yo'lni tanlang.",
    callT: "Operatorga qo'ng'iroq",
    callS: "Operator javob beradi va nima qilishni tushuntiradi.",
    callTag: "Bepul",
    docsT: "Shoshilinch hujjat",
    docsS: "Ariza, shikoyat yoki shartnomani tezda tayyorlatish.",
    docsTag: "Hujjat",
    atT: "Shoshilinch ishtirok",
    atS: "Hibsga olish, politsiya yoki sud kabi holatda advokat yoningizda.",
    atTag: "Advokat",
    minutes: "SOS qo'ng'iroq vaqti: {left} / {total} daqiqa qoldi",
    minutesReset: "{date} da yangilanadi",
  },
  adv: {
    badge: "Kecha-kunduz, 24/7",
    title: "Tezkor advokat",
    text: "Navbatchi advokat bilan video, audio yoki chat orqali qisqa vaqtda bog'laning. Xizmat va narx buyurtma oldidan ko'rsatiladi.",
    p1: "Video konsultatsiya",
    p2: "Chat orqali maslahat",
    p3: "Avtoavariya bo'yicha yordam",
    cta: "Tezkor advokatni ochish",
  },
  svc: { kicker: "Xizmatlar", open: "Ochish" },
  ui: { popular: "Ko'p so'raladi", resume: "Davom ettiring", account: "To'lovlar va murojaatlar" },
  mine: {
    title: "Mening ishlarim",
    lead: "Buyurtmalar, to'lovlar, konsultatsiyalar va murojaatlar holati.",
    ordersT: "Joriy buyurtmalar",
    payDue: "{n} ta buyurtma to'lovni kutmoqda",
    payDueCta: "To'lash",
    paymentsT: "To'lovlar",
    paymentsAll: "Barcha to'lovlar",
    paymentsEmpty: "To'lovlar hali yo'q. Birinchi buyurtmadan keyin shu yerda ko'rinadi.",
    paymentsError: "To'lovlarni yuklab bo'lmadi",
    consultT: "Konsultatsiyalar",
    consultAll: "Barchasi",
    consultEmpty: "Tezkor advokatga hali murojaat qilmagansiz.",
    consultEmptyCta: "Konsultatsiya olish",
    consultError: "Konsultatsiyalarni yuklab bo'lmadi",
    supportT: "Yordam markazi",
    supportAll: "Barcha murojaatlar",
    supportEmpty: "Savol yoki muammo bo'lsa, bizga yozing. Operator javob beradi.",
    supportCta: "Yordam so'rash",
    supportOpen: "{n} ta ochiq murojaat",
    supportError: "Murojaatlarni yuklab bo'lmadi",
    retry: "Qayta urinish",
    unread: "{n} ta yangi xabar",
    receipt: "Chek",
    sum: "so'm",
  },
  more: {
    title: "Yana nima qilish mumkin",
    lead: "Savol bering, yo'nalish bo'yicha mutaxassis qidiring yoki tayyor mutaxassislarni ko'ring.",
  },
};

const ru: HomeCopy = {
  intro: {
    title: "С чем вам помочь?",
    lead: "Выберите услугу или, если дело срочное, один из трёх путей ниже. Всё в одном месте.",
  },
  sos: {
    title: "Срочная помощь",
    lead: "Если ситуация не терпит, выберите подходящий путь.",
    callT: "Звонок оператору",
    callS: "Оператор ответит и подскажет, что делать.",
    callTag: "Бесплатно",
    docsT: "Срочный документ",
    docsS: "Быстро подготовим заявление, жалобу или договор.",
    docsTag: "Документ",
    atT: "Срочное присутствие",
    atS: "Задержание, полиция или суд: адвокат рядом с вами.",
    atTag: "Адвокат",
    minutes: "Минуты SOS-звонков: осталось {left} из {total}",
    minutesReset: "Обновятся {date}",
  },
  adv: {
    badge: "Круглосуточно, 24/7",
    title: "Срочный адвокат",
    text: "Свяжитесь с дежурным адвокатом по видео, аудио или в чате. Услуга и цена видны до заказа.",
    p1: "Видеоконсультация",
    p2: "Консультация в чате",
    p3: "Помощь при ДТП",
    cta: "Открыть «Срочный адвокат»",
  },
  svc: { kicker: "Услуги", open: "Открыть" },
  ui: { popular: "Часто ищут", resume: "Продолжите", account: "Платежи и обращения" },
  mine: {
    title: "Мои дела",
    lead: "Состояние заказов, платежей, консультаций и обращений.",
    ordersT: "Текущие заказы",
    payDue: "Ожидают оплаты: {n}",
    payDueCta: "Оплатить",
    paymentsT: "Платежи",
    paymentsAll: "Все платежи",
    paymentsEmpty: "Платежей пока нет. После первого заказа они появятся здесь.",
    paymentsError: "Не удалось загрузить платежи",
    consultT: "Консультации",
    consultAll: "Все",
    consultEmpty: "Вы ещё не обращались к срочному адвокату.",
    consultEmptyCta: "Получить консультацию",
    consultError: "Не удалось загрузить консультации",
    supportT: "Центр помощи",
    supportAll: "Все обращения",
    supportEmpty: "Есть вопрос или проблема? Напишите нам, оператор ответит.",
    supportCta: "Обратиться в поддержку",
    supportOpen: "Открытых обращений: {n}",
    supportError: "Не удалось загрузить обращения",
    retry: "Повторить",
    unread: "Новых сообщений: {n}",
    receipt: "Чек",
    sum: "сум",
  },
  more: {
    title: "Что ещё можно сделать",
    lead: "Задайте вопрос, найдите специалиста по направлению или посмотрите готовых специалистов.",
  },
};

const en: HomeCopy = {
  intro: {
    title: "What do you need help with?",
    lead: "Pick a service, or in an emergency choose one of the three paths below. Everything is in one place.",
  },
  sos: {
    title: "Urgent help",
    lead: "If the situation cannot wait, choose the path that fits.",
    callT: "Call an operator",
    callS: "An operator answers and explains what to do.",
    callTag: "Free",
    docsT: "Urgent document",
    docsS: "Get a statement, complaint or contract prepared fast.",
    docsTag: "Document",
    atT: "Urgent attendance",
    atS: "Arrest, police or court: an advocate at your side.",
    atTag: "Advocate",
    minutes: "SOS call time: {left} of {total} minutes left",
    minutesReset: "Renews on {date}",
  },
  adv: {
    badge: "Around the clock, 24/7",
    title: "Urgent advocate",
    text: "Reach the on-duty advocate by video, audio or chat. The service and its price are shown before you order.",
    p1: "Video consultation",
    p2: "Chat consultation",
    p3: "Road accident help",
    cta: "Open Urgent advocate",
  },
  svc: { kicker: "Services", open: "Open" },
  ui: { popular: "Often searched", resume: "Pick up where you left off", account: "Payments and requests" },
  mine: {
    title: "My matters",
    lead: "The state of your orders, payments, consultations and requests.",
    ordersT: "Current orders",
    payDue: "{n} awaiting payment",
    payDueCta: "Pay now",
    paymentsT: "Payments",
    paymentsAll: "All payments",
    paymentsEmpty: "No payments yet. They appear here after your first order.",
    paymentsError: "Could not load payments",
    consultT: "Consultations",
    consultAll: "All",
    consultEmpty: "You have not contacted an urgent advocate yet.",
    consultEmptyCta: "Get a consultation",
    consultError: "Could not load consultations",
    supportT: "Help centre",
    supportAll: "All requests",
    supportEmpty: "A question or a problem? Write to us and an operator will answer.",
    supportCta: "Ask for help",
    supportOpen: "{n} open requests",
    supportError: "Could not load requests",
    retry: "Try again",
    unread: "{n} new messages",
    receipt: "Receipt",
    sum: "UZS",
  },
  more: {
    title: "More you can do",
    lead: "Ask a question, search a specialist by area, or browse ready specialists.",
  },
};

export function homeCopy(locale: string): HomeCopy {
  return locale === "ru" ? ru : locale === "en" ? en : uz;
}

export function fill(s: string, vars: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));
}
