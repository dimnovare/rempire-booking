/**
 * Renat's questions page (/ru/q/<token>), in plain Russian.
 *
 * Set 5, 21.12.2026 (Dim: «a questions site he can fill with data and mark
 * complete; the messages are very long and he will lose track»): what Renat
 * does and answers before the move, each with its date (the switch night
 * 02→03.01.2027, docs/switch-night.md). Same link as before; sets 1–4 are in
 * git history and their answers stay in qa_answers under their old ids.
 * docs/questions-for-renat.ru.md keeps the same list.
 *
 * A task is done when its «done» field holds its first option; a question
 * without one is done once its first field is answered (isDone below).
 * `steps` fold open under «Как сделать»; `copy` is a text he forwards, with
 * a copy button. Logins and passwords are never asked here: the WhatsApp
 * values go to Dim in person.
 *
 * Each field saves on its own («jan_shifts.done»…). The page sends one field
 * at a time; every change is logged (qa_answer_log), so a later addition
 * never loses what was written first.
 *
 * Content and checks only, so the page can import it; the database side is
 * src/lib/owner-qa.ts.
 */

export type Field =
  | { id: string; kind: "one" | "many"; label: string; options: string[] }
  | { id: string; kind: "text"; label: string; rows?: number }
  | { id: string; kind: "money"; label: string; hint: string };

/**
 * `due`: by when, as Renat reads it. `link`: a page of ours to read first,
 * opened in a new tab (a path on the same site). `steps`: how to do it.
 * `copy`: a text to forward as it is.
 */
export type Question = {
  id: string;
  title: string;
  due?: string;
  lead: string;
  link?: { href: string; text: string };
  steps?: string[];
  copy?: string;
  fields: Field[];
};

export const TITLE = "Перед переездом записи";

export const INTRO =
  "Ренат, здесь всё, что нужно от тебя до переезда записи в новую программу: в ночь со 2 на 3 января. " +
  "Салон закрыт 3 и 4 января, с 5 января работаем в новой. У каждого пункта срок. " +
  "Сделал — отметь «Сделано». Всё сохраняется само, Дима видит. Логины и пароли здесь не пиши.";

const SAT_TEXT =
  "Ребята, сегодня ночью запись переезжает из Altegio в нашу новую программу. После закрытия салона, пожалуйста, " +
  "ничего не меняйте в Altegio: ни новых записей, ни переносов, ни отмен. Все записи с 3 января переедут сами. " +
  "Завтра утром пришлю, как войти в новое приложение.";

const SUN_TEXT = [
  "Доброе утро! Запись теперь в новой программе, Altegio больше не используем.",
  "",
  "1. Откройте на телефоне staff.rempire.ee",
  "2. Войдите через Google (ваши gmail уже добавлены) или по коду на e-mail.",
  "3. Установите приложение на экран и разрешите уведомления.",
  "4. Проверьте свои записи на январь: все ли на месте, верное ли время и услуга. Если что-то не так — кнопка «Сообщить о проблеме» в приложении или напишите мне.",
  "",
  "Ваша личная ссылка для записи — поставьте в свой Instagram и давайте клиентам:",
  "Ренат — https://booking.rempire.ee/?b=renat",
  "Валентин — https://booking.rempire.ee/?b=valentin",
  "Милена — https://booking.rempire.ee/?b=milena",
  "Евгений — https://booking.rempire.ee/?b=jevgeni",
  "Слава — https://booking.rempire.ee/?b=slava",
  "",
  "Тестовое приложение, которое было на телефоне раньше, можно удалить.",
].join("\n");

export const QUESTIONS: Question[] = [
  {
    id: "jan_shifts",
    title: "Смены на январь",
    due: "до воскресенья 27.12",
    lead:
      "Попроси барберов заполнить в Altegio весь январь: рабочие дни, часы, выходные, отпуска. " +
      "28.12 мы перенесём это в новую программу: из Altegio смены сами не выгружаются.",
    fields: [{ id: "done", kind: "one", label: "Январь заполнен?", options: ["Сделано", "Не успеваем — напишу Диме"] }],
  },
  {
    id: "wa_number",
    title: "WhatsApp: номер магазина",
    due: "до воскресенья 27.12",
    lead:
      "Коды и напоминания клиентам будут приходить в WhatsApp с номера магазина (тот, что на rempireshop.com), " +
      "а если не дошло — SMS, как сейчас. Для этого на номере не должно быть приложения WhatsApp.",
    fields: [
      { id: "app", kind: "one", label: "На номере магазина сейчас:", options: ["WhatsApp там нет", "Стоит WhatsApp", "Стоит WhatsApp Business", "Не знаю"] },
      { id: "path", kind: "one", label: "Если стоит:", options: ["Удалю там WhatsApp (переписка пропадёт)", "Возьму для записи отдельную SIM-карту", "Обсудим с Димой"] },
    ],
  },
  {
    id: "gmaps",
    title: "Google Карты",
    due: "до понедельника 28.12",
    lead: "Добавь rempireshopinfo@gmail.com менеджером профиля салона. Тогда в ночь переезда мы сами поставим в Картах ссылку на новую запись.",
    steps: [
      "Войди в свой Google-аккаунт и найди в Google «REMPIRE Mardi 1».",
      "У карточки салона: ⋮ → «Настройки профиля компании» → «Пользователи и доступ» (People and access).",
      "«Добавить» → rempireshopinfo@gmail.com → доступ «Менеджер» → «Пригласить».",
    ],
    fields: [{ id: "done", kind: "one", label: "Добавил?", options: ["Сделано", "Не нашёл, как — помогите"] }],
  },
  {
    id: "wa_setup",
    title: "WhatsApp: настройка, около часа",
    due: "до вторника 29.12",
    lead:
      "Лучше с компьютера, из твоего Facebook: Диму Meta в бизнес-аккаунт не пускает. Под рукой: телефон магазина " +
      "(придёт код), карта фирмы, данные Rempire OÜ. В конце будут три значения: передай их Диме лично, при встрече " +
      "(10 минут, ты сам вставишь их на его компьютере). Здесь, в мессенджере и на фото их не пиши: значения 2 и 3 — как пароль. " +
      "Не успеешь — не страшно: запись работает с SMS, WhatsApp включим в январе.",
    steps: [
      "business.facebook.com → войди своим Facebook → выбери портфолио REMPIRE (если его нет — «Создать», Rempire OÜ, Mardi 1, Tallinn).",
      "developers.facebook.com → «Мои приложения» → «Создать приложение» → тип «Бизнес» (Business) → название «REMPIRE Booking» → портфолио REMPIRE. В приложении: «Добавить продукт» → WhatsApp → «Настроить».",
      "WhatsApp → «Настройка API» (API Setup) → «Добавить номер телефона»: номер магазина, имя «REMPIRE», категория — салон красоты. Введи код из SMS или звонка. «Идентификатор номера телефона» (Phone number ID) — это ЗНАЧЕНИЕ 1.",
      "Оплата: WhatsApp Manager → «Способы оплаты» (Payment settings) → карта фирмы. Meta берёт плату за каждое отправленное сообщение.",
      "Шаблоны: WhatsApp Manager → «Шаблоны сообщений» → «Создать», два шаблона, у каждого языки русский, эстонский, английский.\n" +
        "а) Категория «Аутентификация» (Authentication), имя rempire_code, кнопка «Копировать код», включить «Не сообщайте этот код» и «Код действует 10 минут». Текст Meta пишет сама.\n" +
        "б) Категория «Служебные» (Utility), имя rempire_reminder, без ссылки. Примеры для проверки: 17.11, 12:00, Renat. Тексты:\n" +
        "ru: Напоминаем о записи в REMPIRE {{1}} в {{2}}, барбер {{3}}. До встречи!\n" +
        "et: Meeldetuletus: sinu aeg salongis REMPIRE {{1}} kell {{2}}, meister {{3}}. Kohtumiseni!\n" +
        "en: Reminder: your visit to REMPIRE on {{1}} at {{2}} with {{3}}. See you soon!\n" +
        "Meta проверяет шаблоны до суток.",
      "Ключ: business.facebook.com → Настройки компании → Пользователи → «Системные пользователи» → «Добавить»: имя booking, роль «Администратор» → «Назначить активы»: приложение REMPIRE Booking и аккаунт WhatsApp, полный доступ → «Создать маркер» (Generate token): приложение REMPIRE Booking, срок «Никогда», разрешения whatsapp_business_messaging и whatsapp_business_management. Это ЗНАЧЕНИЕ 2, показывается один раз.",
      "developers.facebook.com → REMPIRE Booking → «Настройки приложения» → «Основное» (App settings → Basic) → «Секрет приложения» → «Показать» — это ЗНАЧЕНИЕ 3. Там же в поле «Политика конфиденциальности»: https://booking.rempire.ee/privacy",
      "Если Meta попросит подтвердить компанию (Rempire OÜ, регистрационный код) — можно позже, работает и без этого.",
    ],
    fields: [
      { id: "done", kind: "one", label: "Готово?", options: ["Сделано — договорюсь с Димой о встрече", "Застрял — написал ниже", "Сделаю в январе"] },
      { id: "note", kind: "text", label: "Где застрял (без значений 1–3)", rows: 2 },
    ],
  },
  {
    id: "panel_check",
    title: "Проверь новую программу",
    due: "30–31.12",
    lead:
      "29.12 вечером Дима пришлёт ссылку. Вход: staff.rempire.ee → твоя почта → код из письма. " +
      "Ошибки напиши ниже до 31.12 — исправим до переезда.",
    fields: [
      { id: "seen", kind: "many", label: "Проверил:", options: ["Цены", "Услуги", "Барберы", "Часы работы салона", "Смены на январь"] },
      { id: "done", kind: "one", label: "Итог:", options: ["Всё верно", "Нашёл ошибки — написал ниже"] },
      { id: "note", kind: "text", label: "Что поправить" },
    ],
  },
  {
    id: "sat_text",
    title: "Текст барберам перед переездом",
    due: "суббота 02.01, до закрытия",
    lead: "Отправь барберам этот текст. После закрытия в Altegio ничего не менять.",
    copy: SAT_TEXT,
    fields: [{ id: "done", kind: "one", label: "Отправил?", options: ["Отправил"] }],
  },
  {
    id: "sun_text",
    title: "Текст барберам в воскресенье",
    due: "воскресенье 03.01, утром",
    lead: "Когда Дима напишет, что переезд прошёл, отправь барберам этот текст. В нём личная ссылка каждого.",
    copy: SUN_TEXT,
    fields: [{ id: "done", kind: "one", label: "Отправил?", options: ["Отправил"] }],
  },
  {
    id: "social",
    title: "Instagram и Facebook",
    due: "воскресенье 03.01",
    lead:
      "Не раньше 3 января: до переезда клиенты ещё записываются в Altegio. Сейчас обе ссылки ведут на rempire.ee, " +
      "там будут новые кнопки, но прямая ссылка на запись быстрее.",
    steps: [
      "Instagram: «Редактировать профиль» → «Ссылки» → «REMPIRE book appointment» → адрес https://booking.rempire.ee. Ссылку на магазин не трогай.",
      "Facebook, страница REMPIRE: кнопка под обложкой «Связаться с нами» → «Изменить кнопку» → «Забронировать» (Book now) → ссылка на сайт → https://booking.rempire.ee",
    ],
    fields: [{ id: "done", kind: "one", label: "Поменял?", options: ["Сделано", "Не получилось — помогите"] }],
  },
  {
    id: "renewals",
    title: "Подписки и домен",
    due: "до 02.02 и 04.02",
    lead: "После переезда Altegio нужен только для просмотра старых записей.",
    steps: [
      "До 02.02 — отменить продление Altegio.",
      "До 04.02 — продлить домен rempire.ee (Zone.ee). Без него не будет ни сайта, ни записи, ни почты rempire.ee.",
      "Isolta — отменить за месяц до продления (дата в её последнем счёте).",
    ],
    fields: [{ id: "done", kind: "one", label: "Все три сделаны?", options: ["Сделано", "Ещё не всё"] }],
  },
];

/** Settled; Renat can object in «decided.remark». */
export const DECIDED: string[] = [
  "Ночь со 2 на 3 января: переносим записи и клиентов из Altegio. Салон закрыт 3 и 4 января, с 5 января работаем в новой программе.",
  "Если запись перестанет работать, тебе и Диме придёт SMS от REMPIRE, и ещё одно, когда заработает. Делать ничего не нужно.",
  "Кнопки записи на rempire.ee и ссылку в Google Картах в ночь переезда меняем мы.",
  "Логины ко всем сервисам Дима отдаст листом при встрече.",
];
export const DECIDED_NOTE: Field = { id: "remark", kind: "text", label: "Если что-то здесь не так, напиши" };

/** After the move, nothing to do now. */
export const LATER: string[] = [
  "Табличка с QR-кодом для записи на ресепшн и визитки со ссылкой — после переезда.",
];

/** Set 4's «what we read ourselves»; none in set 5. */
export const WE_READ: string[] = [];

/** Done: the «done» field holds its first option; without one, the first field is answered. */
export function isDone(q: Question, values: Record<string, Value | undefined>): boolean {
  const done = q.fields.find((f) => f.id === "done");
  if (done && (done.kind === "one" || done.kind === "many")) return values[`${q.id}.done`] === done.options[0];
  return isAnswered(values[`${q.id}.${q.fields[0].id}`]);
}

/** Every field the page may save, by its full key. */
export const FIELDS: ReadonlyMap<string, Field> = new Map([
  ...QUESTIONS.flatMap((q) => q.fields.map((f) => [`${q.id}.${f.id}`, f] as const)),
  [`decided.${DECIDED_NOTE.id}`, DECIDED_NOTE] as const,
]);

const TEXT_MAX = 5000;
const MONEY_MAX = 40;

export type Value = string | string[];

/** The value to store for `field`, or null if the page sent something it never offers. */
export function cleanValue(field: string, value: unknown): Value | null {
  const f = FIELDS.get(field);
  if (!f) return null;
  if (f.kind === "many") {
    if (!Array.isArray(value) || !value.every((v) => typeof v === "string" && f.options.includes(v))) return null;
    return f.options.filter((o) => value.includes(o)); // the page's order, no repeats
  }
  if (typeof value !== "string") return null;
  if (f.kind === "one") return value === "" || f.options.includes(value) ? value : null;
  const max = f.kind === "money" ? MONEY_MAX : TEXT_MAX;
  return value.length <= max ? value : null;
}

export function isAnswered(value: Value | undefined): boolean {
  return Array.isArray(value) ? value.length > 0 : !!value && value.trim() !== "";
}
