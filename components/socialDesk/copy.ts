export type Space = "crm" | "marketing" | "developer";
export const SPACES: Space[] = ["crm", "marketing", "developer"];
export const isSpace = (v: unknown): v is Space => typeof v === "string" && (SPACES as string[]).includes(v);

export type Copy = {
  back: string;
  title: Record<Space, string>;
  lead: Record<Space, string>;
  tabThreads: string;
  tabPolicies: string;
  channels: string;
  channelAll: string;
  connected: string;
  notConnected: string;
  noChannelsTitle: string;
  noChannelsText: Record<Space, string>;
  noThreadsTitle: string;
  noThreadsText: string;
  noThreadsFilter: string;
  pickThread: string;
  backToList: string;
  loading: string;
  loadFailed: string;
  forbiddenTitle: string;
  forbiddenText: string;
  retry: string;
  refresh: string;
  messages: string;
  noMessages: string;
  who: { client: string; ai: string; staff: string };
  masked: string;
  observeOnly: string;
  status: { open: string; waiting: string; closed: string; paused: string };
  aiActive: string;
  aiPausedUntil: (time: string) => string;
  aiPausedForever: string;
  aiPauseHint: string;
  pause15: string;
  pause60: string;
  pauseCustom: string;
  pauseForever: string;
  pauseMinutes: string;
  pauseApply: string;
  resume: string;
  composer: string;
  composerHint: string;
  send: string;
  sending: string;
  sent: string;
  actionFailed: string;
  paused: string;
  resumed: string;
  policiesTitle: Record<Space, string>;
  policiesLead: Record<Space, string>;
  policyChannel: string;
  policyAllChannels: string;
  policyText: string;
  policyPlaceholder: string;
  policySubmit: Record<Space, string>;
  policySubmitted: string;
  policyEmpty: string;
  policyEmptyText: Record<Space, string>;
  policyStatus: { pending: string; approved: string; rejected: string };
  approve: string;
  reject: string;
  approved: string;
  rejected: string;
  pendingCount: (n: number) => string;
  minutesShort: string;
};

const uz: Copy = {
  back: "Ish maydoniga qaytish",
  title: { crm: "Ijtimoiy tarmoq suhbatlari", marketing: "Suhbatlarni kuzatish", developer: "Suhbatlar va AI ko'rsatmalari" },
  lead: {
    crm: "Barcha kanallardagi mijoz yozishmalari bir joyda. Javob yozsangiz, shu suhbatda AI 15 daqiqaga to'xtaydi.",
    marketing: "Mijozlar bilan yozishmalarni maskalangan holda kuzating va AI uchun ko'rsatma tayyorlang. Bu yerdan xabar yuborib bo'lmaydi.",
    developer: "Yozishmalarni kuzating, marketing yuborgan AI ko'rsatmalarini ko'rib chiqing va tasdiqlang yoki rad eting.",
  },
  tabThreads: "Suhbatlar",
  tabPolicies: "AI ko'rsatmalari",
  channels: "Kanallar",
  channelAll: "Hammasi",
  connected: "Ulangan",
  notConnected: "Ulanmagan",
  noChannelsTitle: "Hali birorta kanal ulanmagan",
  noChannelsText: {
    crm: "Instagram, Telegram va boshqa kanallar ulangach, mijozlar yozishmalari shu yerda paydo bo'ladi.",
    marketing: "Kanallar ulangach, yozishmalar shu yerda ko'rinadi. Ulash uchun dasturchilar bilan bog'laning.",
    developer: "Kanallar ulanmaguncha yozishmalar kelmaydi. Integratsiyalar sozlangach, suhbatlar shu yerda paydo bo'ladi.",
  },
  noThreadsTitle: "Hozircha suhbat yo'q",
  noThreadsText: "Yangi yozishma kelishi bilan u shu ro'yxatda ko'rinadi.",
  noThreadsFilter: "Tanlangan kanalda suhbat yo'q.",
  pickThread: "Suhbatni ro'yxatdan tanlang",
  backToList: "Ro'yxatga",
  loading: "Yuklanmoqda…",
  loadFailed: "Suhbatlarni yuklab bo'lmadi. Internetni tekshirib, qayta urinib ko'ring.",
  forbiddenTitle: "Bu bo'limga ruxsat yo'q",
  forbiddenText: "Hisobingiz bu ish maydoni yozishmalarini ko'rishga ruxsat bermaydi.",
  retry: "Qayta urinish",
  refresh: "Yangilash",
  messages: "Xabarlar",
  noMessages: "Bu suhbatda hali xabar yo'q.",
  who: { client: "Mijoz", ai: "AI yordamchi", staff: "Operator" },
  masked: "Shaxsiy ma'lumotlar maskalangan",
  observeOnly: "Faqat kuzatish rejimi: xabar yuborib bo'lmaydi.",
  status: { open: "Ochiq", waiting: "Kutmoqda", closed: "Yopilgan", paused: "AI to'xtatilgan" },
  aiActive: "AI javob bermoqda",
  aiPausedUntil: (time) => `AI ${time} gacha to'xtatilgan`,
  aiPausedForever: "AI cheksiz to'xtatilgan",
  aiPauseHint: "To'xtatilganda AI bu suhbatda javob bermaydi, faqat siz yozasiz.",
  pause15: "15 daqiqa",
  pause60: "1 soat",
  pauseCustom: "Boshqa vaqt",
  pauseForever: "Cheksiz",
  pauseMinutes: "Daqiqa",
  pauseApply: "To'xtatish",
  resume: "AI ni qayta yoqish",
  composer: "Javobingiz",
  composerHint: "Yuborganingizdan so'ng AI shu suhbatda 15 daqiqaga to'xtaydi.",
  send: "Yuborish",
  sending: "Yuborilmoqda…",
  sent: "Javob yuborildi",
  actionFailed: "Amalni bajarib bo'lmadi. Qayta urinib ko'ring.",
  paused: "AI to'xtatildi",
  resumed: "AI qayta yoqildi",
  policiesTitle: {
    crm: "AI ko'rsatmalari",
    marketing: "AI uchun ko'rsatmalar",
    developer: "Tasdiqlash navbati",
  },
  policiesLead: {
    crm: "",
    marketing: "AI qanday gaplashishi kerakligini yozing. Ko'rsatma dasturchi tasdiqlagandan keyingina kuchga kiradi.",
    developer: "Marketing yuborgan ko'rsatmalarni o'qib chiqing. Tasdiqlangani AI ga qo'llanadi.",
  },
  policyChannel: "Kanal",
  policyAllChannels: "Barcha kanallar",
  policyText: "Ko'rsatma matni",
  policyPlaceholder: "Masalan: narxlar haqida so'ralsa, avval ehtiyojni aniqlang, so'ng operatorga yo'naltiring.",
  policySubmit: { crm: "", marketing: "Tasdiqlashga yuborish", developer: "" },
  policySubmitted: "Ko'rsatma tasdiqlashga yuborildi",
  policyEmpty: "Ko'rsatmalar yo'q",
  policyEmptyText: {
    crm: "",
    marketing: "Birinchi ko'rsatmani yuqoridagi shakl orqali yuboring.",
    developer: "Ko'rib chiqish uchun hozircha ko'rsatma kelmagan.",
  },
  policyStatus: { pending: "Kutilmoqda", approved: "Tasdiqlangan", rejected: "Rad etilgan" },
  approve: "Tasdiqlash",
  reject: "Rad etish",
  approved: "Ko'rsatma tasdiqlandi",
  rejected: "Ko'rsatma rad etildi",
  pendingCount: (n) => `${n} ta ko'rib chiqilmagan`,
  minutesShort: "daq",
};

const ru: Copy = {
  back: "Вернуться в рабочее пространство",
  title: { crm: "Диалоги из соцсетей", marketing: "Наблюдение за диалогами", developer: "Диалоги и инструкции для ИИ" },
  lead: {
    crm: "Вся переписка с клиентами по всем каналам в одном месте. Когда вы отвечаете, ИИ в этом диалоге приостанавливается на 15 минут.",
    marketing: "Наблюдайте за перепиской в замаскированном виде и готовьте инструкции для ИИ. Отправлять сообщения отсюда нельзя.",
    developer: "Наблюдайте за перепиской, проверяйте инструкции для ИИ от маркетинга и утверждайте или отклоняйте их.",
  },
  tabThreads: "Диалоги",
  tabPolicies: "Инструкции для ИИ",
  channels: "Каналы",
  channelAll: "Все",
  connected: "Подключён",
  notConnected: "Не подключён",
  noChannelsTitle: "Ни один канал пока не подключён",
  noChannelsText: {
    crm: "Когда подключите Instagram, Telegram и другие каналы, переписка клиентов появится здесь.",
    marketing: "Когда каналы будут подключены, переписка появится здесь. Для подключения обратитесь к разработчикам.",
    developer: "Пока каналы не подключены, переписка не поступает. После настройки интеграций диалоги появятся здесь.",
  },
  noThreadsTitle: "Пока нет диалогов",
  noThreadsText: "Новая переписка появится в этом списке сразу после поступления.",
  noThreadsFilter: "В выбранном канале нет диалогов.",
  pickThread: "Выберите диалог из списка",
  backToList: "К списку",
  loading: "Загрузка…",
  loadFailed: "Не удалось загрузить диалоги. Проверьте интернет и попробуйте ещё раз.",
  forbiddenTitle: "Нет доступа к этому разделу",
  forbiddenText: "Ваша учётная запись не позволяет просматривать переписку этого пространства.",
  retry: "Повторить",
  refresh: "Обновить",
  messages: "Сообщения",
  noMessages: "В этом диалоге пока нет сообщений.",
  who: { client: "Клиент", ai: "ИИ-помощник", staff: "Оператор" },
  masked: "Личные данные замаскированы",
  observeOnly: "Режим наблюдения: отправлять сообщения нельзя.",
  status: { open: "Открыт", waiting: "Ожидает", closed: "Закрыт", paused: "ИИ приостановлен" },
  aiActive: "ИИ отвечает",
  aiPausedUntil: (time) => `ИИ приостановлен до ${time}`,
  aiPausedForever: "ИИ приостановлен бессрочно",
  aiPauseHint: "Пока ИИ приостановлен, в этом диалоге отвечаете только вы.",
  pause15: "15 минут",
  pause60: "1 час",
  pauseCustom: "Другое время",
  pauseForever: "Бессрочно",
  pauseMinutes: "Минут",
  pauseApply: "Приостановить",
  resume: "Включить ИИ снова",
  composer: "Ваш ответ",
  composerHint: "После отправки ИИ в этом диалоге приостановится на 15 минут.",
  send: "Отправить",
  sending: "Отправка…",
  sent: "Ответ отправлен",
  actionFailed: "Не удалось выполнить действие. Попробуйте ещё раз.",
  paused: "ИИ приостановлен",
  resumed: "ИИ снова включён",
  policiesTitle: { crm: "Инструкции для ИИ", marketing: "Инструкции для ИИ", developer: "Очередь на утверждение" },
  policiesLead: {
    crm: "",
    marketing: "Опишите, как ИИ должен общаться. Инструкция вступит в силу только после утверждения разработчиком.",
    developer: "Прочитайте инструкции от маркетинга. Утверждённые применяются к ИИ.",
  },
  policyChannel: "Канал",
  policyAllChannels: "Все каналы",
  policyText: "Текст инструкции",
  policyPlaceholder: "Например: если спрашивают о ценах, сначала уточните потребность, затем передайте оператору.",
  policySubmit: { crm: "", marketing: "Отправить на утверждение", developer: "" },
  policySubmitted: "Инструкция отправлена на утверждение",
  policyEmpty: "Инструкций нет",
  policyEmptyText: {
    crm: "",
    marketing: "Отправьте первую инструкцию через форму выше.",
    developer: "Инструкций на проверку пока нет.",
  },
  policyStatus: { pending: "Ожидает", approved: "Утверждена", rejected: "Отклонена" },
  approve: "Утвердить",
  reject: "Отклонить",
  approved: "Инструкция утверждена",
  rejected: "Инструкция отклонена",
  pendingCount: (n) => `Не рассмотрено: ${n}`,
  minutesShort: "мин",
};

const en: Copy = {
  back: "Back to workspace",
  title: { crm: "Social media conversations", marketing: "Conversation observer", developer: "Conversations and AI instructions" },
  lead: {
    crm: "Every customer conversation across all channels in one place. When you reply, the AI pauses in that chat for 15 minutes.",
    marketing: "Watch conversations in masked form and draft instructions for the AI. You cannot send messages from here.",
    developer: "Observe conversations, review AI instructions submitted by marketing, and approve or reject them.",
  },
  tabThreads: "Conversations",
  tabPolicies: "AI instructions",
  channels: "Channels",
  channelAll: "All",
  connected: "Connected",
  notConnected: "Not connected",
  noChannelsTitle: "No channel is connected yet",
  noChannelsText: {
    crm: "Once Instagram, Telegram and other channels are connected, customer conversations will appear here.",
    marketing: "Conversations will appear here once channels are connected. Ask the developers to connect them.",
    developer: "No conversations arrive until channels are connected. Once integrations are set up they will appear here.",
  },
  noThreadsTitle: "No conversations yet",
  noThreadsText: "New conversations show up in this list as soon as they arrive.",
  noThreadsFilter: "No conversations in the selected channel.",
  pickThread: "Choose a conversation from the list",
  backToList: "Back to list",
  loading: "Loading…",
  loadFailed: "Could not load conversations. Check your connection and try again.",
  forbiddenTitle: "No access to this section",
  forbiddenText: "Your account is not allowed to view conversations in this workspace.",
  retry: "Try again",
  refresh: "Refresh",
  messages: "Messages",
  noMessages: "No messages in this conversation yet.",
  who: { client: "Customer", ai: "AI assistant", staff: "Operator" },
  masked: "Personal details are masked",
  observeOnly: "Observe-only mode: messages cannot be sent.",
  status: { open: "Open", waiting: "Waiting", closed: "Closed", paused: "AI paused" },
  aiActive: "AI is replying",
  aiPausedUntil: (time) => `AI paused until ${time}`,
  aiPausedForever: "AI paused indefinitely",
  aiPauseHint: "While paused, the AI stays silent in this chat and only you reply.",
  pause15: "15 minutes",
  pause60: "1 hour",
  pauseCustom: "Custom",
  pauseForever: "Indefinitely",
  pauseMinutes: "Minutes",
  pauseApply: "Pause",
  resume: "Resume AI",
  composer: "Your reply",
  composerHint: "After sending, the AI pauses in this chat for 15 minutes.",
  send: "Send",
  sending: "Sending…",
  sent: "Reply sent",
  actionFailed: "The action failed. Please try again.",
  paused: "AI paused",
  resumed: "AI resumed",
  policiesTitle: { crm: "AI instructions", marketing: "Instructions for the AI", developer: "Approval queue" },
  policiesLead: {
    crm: "",
    marketing: "Describe how the AI should talk. An instruction only takes effect after a developer approves it.",
    developer: "Read the instructions submitted by marketing. Approved ones apply to the AI.",
  },
  policyChannel: "Channel",
  policyAllChannels: "All channels",
  policyText: "Instruction text",
  policyPlaceholder: "For example: when asked about prices, first clarify the need, then hand over to an operator.",
  policySubmit: { crm: "", marketing: "Submit for approval", developer: "" },
  policySubmitted: "Instruction submitted for approval",
  policyEmpty: "No instructions",
  policyEmptyText: {
    crm: "",
    marketing: "Submit your first instruction with the form above.",
    developer: "Nothing to review yet.",
  },
  policyStatus: { pending: "Pending", approved: "Approved", rejected: "Rejected" },
  approve: "Approve",
  reject: "Reject",
  approved: "Instruction approved",
  rejected: "Instruction rejected",
  pendingCount: (n) => `${n} awaiting review`,
  minutesShort: "min",
};

export function copyFor(locale: string): Copy {
  const l = locale.toLowerCase();
  if (l.startsWith("ru")) return ru;
  if (l.startsWith("en")) return en;
  return uz;
}
