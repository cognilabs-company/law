// The report's own words arrive in Uzbek only (metric names, sections, some
// row names) or as bare codes (sources, platforms, providers). This puts them
// into the page's language; a word it does not know is shown as it came, and
// a code as plain words.
type L = "uz" | "ru" | "en";
const norm = (s: string) => s.replace(/[ʻʼ‘’`´]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();

// Uzbek sentence → Russian, English
const WORDS: Record<string, [string, string]> = {
  // sections
  "O'sish": ["Рост", "Growth"],
  MyID: ["MyID", "MyID"],
  Faollik: ["Активность", "Activity"],
  Ilovalar: ["Приложения", "Apps"],
  Konversiya: ["Конверсия", "Conversion"],
  Buyurtmalar: ["Заказы", "Orders"],
  Marketing: ["Маркетинг", "Marketing"],
  CRM: ["CRM", "CRM"],
  HRM: ["HRM", "HRM"],
  Moliya: ["Финансы", "Finance"],
  SOS: ["SOS", "SOS"],
  Dasturchi: ["Разработчик", "Developer"],
  "Yuridik bo'lim": ["Юридический отдел", "Legal department"],
  // metrics
  "Kirish qayd etilgan, akkauntga bog'lanmagan qurilmalar": ["Устройства с входом, не привязанные к аккаунту", "Devices that opened the product without an account"],
  "Kirishdan xizmatgacha · aniqlangan mijozlar, joriy holat": ["От входа до услуги · известные клиенты, текущее состояние", "From entry to service · identified clients, current state"],
  "Kirishdan xizmat olishgacha yetganlar ulushi": ["Доля дошедших от входа до услуги", "Share that went from entry to a delivered service"],
  "Yangi akkauntlar": ["Новые аккаунты", "New accounts"],
  "Hududlar bo'yicha yangi akkauntlar": ["Новые аккаунты по регионам", "New accounts by region"],
  "Davr oxirigacha ochilgan akkauntlar": ["Всего аккаунтов к концу периода", "Accounts opened by the end of the period"],
  "MyID urinishlari": ["Попытки MyID", "MyID attempts"],
  "MyID orqali ilk bor tasdiqlanganlar": ["Впервые подтверждены через MyID", "First verified with MyID"],
  "Oxirgi 1 kun faol akkauntlar": ["Активные за последний день", "Active in the last day"],
  "Oxirgi 7 kun faol akkauntlar": ["Активные за последние 7 дней", "Active in the last 7 days"],
  "Oxirgi 30 kun faol akkauntlar": ["Активные за последние 30 дней", "Active in the last 30 days"],
  "Kunlik va oylik faollik nisbati": ["Отношение дневной активности к месячной", "Daily to monthly activity"],
  "Do'kondan yuklashlar": ["Загрузки из магазина", "Store downloads"],
  "Ilovani o'chirishlar": ["Удаления приложения", "App removals"],
  "Oldingi teng davrdan qaytganlar": ["Вернулись из прошлого равного периода", "Returned from the previous equal period"],
  "Oldingi teng davrda faol bo'lganlardan qaytganlar": ["Доля вернувшихся из прошлого периода", "Share of the previous period's users who returned"],
  "Xizmat ko'rishi qayd etilmagan yangi mijozlar": ["Новые клиенты, не смотревшие услуги", "New clients with no service view"],
  "Buyurtma manbalari": ["Источники заказов", "Order sources"],
  "To'lov holatlari": ["Статусы оплаты", "Payment states"],
  Yangi: ["Новые", "New"],
  "Qabul qilingan": ["Приняты", "Accepted"],
  Bajarilmoqda: ["В работе", "In progress"],
  Bajarilgan: ["Выполнены", "Completed"],
  "Bekor qilingan": ["Отменены", "Cancelled"],
  "To'lov kutilayotgan buyurtmalar": ["Заказы, ожидающие оплаты", "Orders awaiting payment"],
  "Yangi mijozlar bosqichlari · joriy holat": ["Этапы новых клиентов · текущее состояние", "New client stages · current state"],
  "Yangi mijozlar qaysi bosqichda qolgan": ["На каком этапе остались новые клиенты", "Where new clients stopped"],
  "Yangi mijozlardan xizmat olganlar ulushi": ["Доля новых клиентов, получивших услугу", "Share of new clients served"],
  "Ko'rishdan keyin buyurtma bermagan yangi mijozlar": ["Смотрели, но не заказали (новые клиенты)", "New clients who viewed but did not order"],
  "Buyurtma berib to'lamagan": ["Заказали, но не оплатили", "Ordered but did not pay"],
  "To'lagan, hali xizmat olmagan": ["Оплатили, услуга ещё не оказана", "Paid, not served yet"],
  "Xizmatni bajarish uchun o'rtacha vaqt": ["Среднее время выполнения", "Average time to complete"],
  "Bajarish vaqti qayd etilgan buyurtmalar": ["Заказы с записанным временем выполнения", "Orders with a recorded completion time"],
  "Davrda buyurtmalar uchun qaytarilgan pul": ["Возвраты за период", "Money refunded in the period"],
  "O'rtacha buyurtma narxi": ["Средняя цена заказа", "Average order price"],
  "Bekor qilish sabablari": ["Причины отмены", "Cancellation reasons"],
  "Yangi murojaatlar": ["Новые обращения", "New leads"],
  "Telefon qo'ng'iroqlari": ["Телефонные звонки", "Phone calls"],
  "Yangi xodimlar": ["Новые сотрудники", "New employees"],
  "To'langan oylik qoldiqlari": ["Выплаченная зарплата", "Salaries paid"],
  "Mijozlardan tushgan to'lovlar": ["Поступления от клиентов", "Received from clients"],
  "SOS murojaatlari": ["Обращения SOS", "SOS requests"],
  "To'langan xarajatlar": ["Оплаченные расходы", "Expenses paid"],
  "Dasturchiga yuborilgan so'rovlar": ["Запросы разработчику", "Requests to the developer"],
  "Davrda ochilgan hujjatlar · joriy holat": ["Документы, созданные за период · текущее состояние", "Documents opened in the period · current state"],
  "Hujjat versiyalari": ["Версии документов", "Document versions"],
  // stages
  "1. Kirgan mijozlar": ["1. Вошли", "1. Opened"],
  "2. Kirgach ro'yxatdan o'tgan": ["2. Зарегистрировались", "2. Registered"],
  "3. Xizmatni ko'rgan": ["3. Смотрели услугу", "3. Viewed a service"],
  "4. Buyurtma bergan": ["4. Заказали", "4. Ordered"],
  "5. To'lagan": ["5. Оплатили", "5. Paid"],
  "6. Xizmat olgan": ["6. Получили услугу", "6. Served"],
  "1. Yangi mijoz": ["1. Новый клиент", "1. New client"],
  "2. Xizmatni ko'rgan": ["2. Смотрели услугу", "2. Viewed a service"],
  "3. Buyurtma bergan": ["3. Заказали", "3. Ordered"],
  "4. To'lagan": ["4. Оплатили", "4. Paid"],
  "5. Xizmat olgan": ["5. Получили услугу", "5. Served"],
  "1. Xizmatni ko'rmagan": ["1. Не смотрели услуги", "1. Did not view a service"],
  "2. Ko'rgan, buyurtma bermagan": ["2. Смотрели, не заказали", "2. Viewed, did not order"],
  "3. Buyurtma bergan, to'lamagan": ["3. Заказали, не оплатили", "3. Ordered, did not pay"],
  "4. To'lagan, hali xizmat olmagan": ["4. Оплатили, услуга не оказана", "4. Paid, not served yet"],
  // states
  "Noma'lum": ["Неизвестно", "Unknown"],
  Qoralama: ["Черновик", "Draft"],
  "Tasdiq kutilmoqda": ["Ждёт утверждения", "Awaiting approval"],
  Tasdiqlangan: ["Подтверждён", "Approved"],
  Arxivda: ["В архиве", "Archived"],
  "Ko'rilgan": ["Просмотрено", "Seen"],
  "Operator chaqirilmoqda": ["Вызов оператора", "Calling an operator"],
  "Operator ulangan": ["Оператор на связи", "Operator connected"],
  "Advokat kutilmoqda": ["Ожидает адвоката", "Waiting for an advocate"],
  "Taklif yuborilgan": ["Предложение отправлено", "Offer sent"],
  Biriktirilgan: ["Назначен", "Assigned"],
  "Yo'lda": ["В пути", "On the way"],
  "Yetib kelgan": ["Прибыл", "Arrived"],
  "To'lov kutilmoqda": ["Ожидает оплаты", "Awaiting payment"],
  "To'langan": ["Оплачено", "Paid"],
  "To'lanmagan": ["Не оплачено", "Unpaid"],
  Kutilmoqda: ["Ожидается", "Pending"],
  "To'lov navbatida": ["В очереди на оплату", "In the payment queue"],
  "Mutaxassisga yuborilgan": ["Отправлен специалисту", "Sent to the specialist"],
  "Mutaxassis tanlanmoqda": ["Выбор специалиста", "Choosing a specialist"],
  Boshlangan: ["Начат", "Started"],
  Baholangan: ["Оценён", "Rated"],
  Yakunlangan: ["Завершён", "Finished"],
  Qaytarilgan: ["Возвращено", "Refunded"],
  "Pul qaytarish kutilmoqda": ["Ожидает возврата", "Refund pending"],
  Mijoz: ["Клиент", "Client"],
  Advokat: ["Адвокат", "Advocate"],
  Yurist: ["Юрист", "Lawyer"],
  Muvaffaqiyatsiz: ["Неуспешно", "Failed"],
  "Muddati tugagan": ["Срок истёк", "Expired"],
  "Rad etilgan": ["Отклонено", "Rejected"],
  Operator: ["Оператор", "Operator"],
  Administrator: ["Администратор", "Administrator"],
  "Advokatlik tashkiloti": ["Адвокатская организация", "Law firm"],
  "Narx qimmatlik qildi": ["Цена показалась высокой", "The price was too high"],
  "Advokat topilmadi": ["Адвокат не найден", "No advocate was found"],
  "Mijoz fikridan qaytdi": ["Клиент передумал", "The client changed their mind"],
  "Advokat buyurtmani rad etdi": ["Адвокат отклонил заказ", "The advocate declined the order"],
  "Mijoz bilan bog'lanib bo'lmadi": ["Не удалось связаться с клиентом", "The client could not be reached"],
  "Boshqa sabab": ["Другая причина", "Another reason"],
  "Sabab qayd etilmagan": ["Причина не указана", "No reason recorded"],
};
const BY_UZ = new Map(Object.entries(WORDS).map(([k, v]) => [norm(k), v]));

// Codes the rows carry as they are: sources, platforms, providers, states.
const CODES: Record<string, [string, string, string]> = {
  web: ["Veb-sayt", "Сайт", "Website"],
  mobile: ["Mobil ilova", "Мобильное приложение", "Mobile app"],
  android: ["Android", "Android", "Android"],
  ios: ["iOS", "iOS", "iOS"],
  unknown: ["Noma’lum", "Неизвестно", "Unknown"],
  telegram: ["Telegram", "Telegram", "Telegram"],
  instagram: ["Instagram", "Instagram", "Instagram"],
  facebook: ["Facebook", "Facebook", "Facebook"],
  whatsapp: ["WhatsApp", "WhatsApp", "WhatsApp"],
  google: ["Google", "Google", "Google"],
  website: ["Veb-sayt", "Сайт", "Website"],
  marketplace: ["Xizmatlar bozori", "Маркетплейс", "Marketplace"],
  call_center: ["Call-markaz", "Колл-центр", "Call center"],
  operator: ["Operator", "Оператор", "Operator"],
  phone: ["Telefon", "Телефон", "Phone"],
  telephony: ["Telefon", "Телефон", "Phone"],
  inbound_call: ["Kiruvchi qo‘ng‘iroq", "Входящий звонок", "Incoming call"],
  outbound_call: ["Chiquvchi qo‘ng‘iroq", "Исходящий звонок", "Outgoing call"],
  ai_platform_instructor: ["AI yordamchi", "AI-помощник", "AI assistant"],
  ai: ["AI yordamchi", "AI-помощник", "AI assistant"],
  support: ["Yordam", "Поддержка", "Support"],
  support_ticket: ["Yordam murojaati", "Обращение в поддержку", "Support request"],
  sos: ["SOS", "SOS", "SOS"],
  referral: ["Tavsiya", "Рекомендация", "Referral"],
  recommendation: ["Tavsiya", "Рекомендация", "Recommendation"],
  manual: ["Qo‘lda kiritilgan", "Вручную", "Entered by hand"],
  registration: ["Ro‘yxatdan o‘tish", "Регистрация", "Registration"],
  subscription: ["Obuna", "Подписка", "Subscription"],
  ads: ["Reklama", "Реклама", "Advertising"],
  document: ["Hujjat", "Документ", "Document"],
  click: ["Click", "Click", "Click"],
  atmos: ["ATMOS", "ATMOS", "ATMOS"],
  payme: ["Payme", "Payme", "Payme"],
  telegram_manual: ["Telegram orqali (eski)", "Через Telegram (старое)", "Via Telegram (old)"],
  demo: ["Demo", "Демо", "Demo"],
  wallet: ["Hamyon", "Кошелёк", "Wallet"],
  legacy: ["Eski tizimdan", "Из старой системы", "From the old system"],
  account: ["Akkaunt", "Аккаунт", "Account"],
  platform: ["Platforma", "Платформа", "Platform"],
  crm_operator: ["CRM operatori", "Оператор CRM", "CRM operator"],
  prepared: ["Tayyorlangan", "Подготовлен", "Prepared"],
  active: ["Faol", "Активен", "Active"],
  on_leave: ["Ta’tilda", "В отпуске", "On leave"],
  terminated: ["Ishdan bo‘shagan", "Уволен", "Left"],
  dismissed: ["Ishdan bo‘shagan", "Уволен", "Left"],
  probation: ["Sinov muddatida", "На испытательном сроке", "On probation"],
  inactive: ["Faol emas", "Неактивен", "Inactive"],
  answered: ["Javob berilgan", "Отвечен", "Answered"],
  missed: ["Javobsiz", "Пропущен", "Missed"],
  no_answer: ["Javobsiz", "Нет ответа", "No answer"],
  busy: ["Band", "Занято", "Busy"],
  ringing: ["Jiringlamoqda", "Вызов", "Ringing"],
  ended: ["Tugagan", "Завершён", "Ended"],
  connected: ["Ulangan", "Соединён", "Connected"],
  created: ["Yaratilgan", "Создан", "Created"],
  sent_to_provider: ["To‘lov tizimida", "У платёжной системы", "With the payment provider"],
  manager: ["Menejer", "Менеджер", "Manager"],
  superadmin: ["Bosh administrator", "Главный администратор", "Chief administrator"],
};
const UNITS: Record<string, [string, string, string]> = {
  ta: ["ta", "", ""],
  kishi: ["kishi", "чел.", "people"],
  daqiqa: ["daqiqa", "мин", "min"],
  "so'm": ["so‘m", "сум", "UZS"],
};
const at = (l: string): 0 | 1 | 2 => (l === "ru" ? 1 : l === "en" ? 2 : 0);

export function wsText(raw: string, locale: string): string {
  const s = raw.trim();
  if (!s) return "";
  const i = at(locale);
  const code = CODES[s.toLowerCase()];
  if (code) return code[i];
  if (i) {
    const hit = BY_UZ.get(norm(s));
    if (hit) return hit[i - 1];
  }
  // A code nobody named yet: words, not a_code.
  if (/^[a-z][a-z0-9]*([_-][a-z0-9]+)*$/.test(s)) {
    const w = s.replace(/[_-]+/g, " ");
    return w[0].toUpperCase() + w.slice(1);
  }
  return s;
}
export function wsUnit(unit: string, locale: L | string): string {
  const hit = UNITS[norm(unit)];
  return hit ? hit[at(locale)] : unit;
}
