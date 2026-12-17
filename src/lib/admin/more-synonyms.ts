/**
 * «Найти раздел» (Dim's review of board 18): what people really type for a
 * page that is not its name, in Russian, Estonian and English. The search
 * looks through all three whatever the panel's language, and a page found
 * by one of these words is shown under «Возможно, вы искали» with the word
 * beside it.
 *
 * Keyed by the page's id in «Ещё»'s list (more/find-list.ts: its address,
 * or «sale» and «language» for the two that open over the page). A word may
 * lead to more than one page («деньги»: «Мои расчёты» and «Счета»); a page
 * the login cannot open is never in its list, so its words find nothing.
 *
 * Plain data: no database, no Next.js.
 */
export type FindWords = { ru: readonly string[]; et: readonly string[]; en: readonly string[] };

export const FIND_SYNONYMS: Readonly<Record<string, FindWords>> = {
  // the money: a barber's own month, and the invoices
  "/b/money": {
    ru: ["деньги", "касса", "оплата", "зарплата", "выплаты", "заработок", "процент"],
    et: ["raha", "kassa", "makse", "palk", "väljamaksed", "teenistus"],
    en: ["money", "cash", "payment", "salary", "payout", "earnings"],
  },
  "/admin/invoices": {
    ru: ["деньги", "касса", "оплата", "счёт", "инвойс", "фактура", "долг"],
    et: ["raha", "kassa", "makse", "arve", "võlg"],
    en: ["money", "cash", "payment", "bill", "invoice", "debt"],
  },
  "/admin/invoices/receivers": { ru: ["плательщик", "фирма", "компания"], et: ["maksja", "firma", "ettevõte"], en: ["payer", "company", "firm"] },
  sale: { ru: ["касса", "продажа", "чек"], et: ["kassa", "müük", "tšekk"], en: ["checkout", "sale", "receipt"] },

  // the salon's page on the booking site
  "/admin/settings/brand": {
    ru: ["фото", "логотип", "лого", "галерея", "картинки", "цвета", "обложка"],
    et: ["foto", "pilt", "logo", "galerii", "värvid"],
    en: ["photo", "picture", "logo", "gallery", "image", "colours"],
  },
  "/admin/settings/contacts": {
    ru: ["адрес", "телефон", "часы работы", "карта", "соцсети"],
    et: ["aadress", "telefon", "lahtiolekuajad", "kaart"],
    en: ["address", "phone", "opening hours", "map", "social"],
  },
  "/admin/settings/online": {
    ru: ["сайт", "бронирование", "виджет", "запись онлайн"],
    et: ["veeb", "broneerimine", "vidin"],
    en: ["website", "booking site", "widget", "book online"],
  },

  // what the salon sends, and what it sent
  "/admin/notifications": {
    ru: ["смс", "sms", "письма", "напоминания", "рассылка", "whatsapp", "вотсап"],
    et: ["sms", "kirjad", "meeldetuletus", "whatsapp"],
    en: ["sms", "text message", "email", "letters", "reminder", "whatsapp"],
  },
  "/admin/messages": {
    ru: ["смс", "sms", "письма", "рассылка", "whatsapp", "вотсап"],
    et: ["sms", "kirjad", "whatsapp"],
    en: ["sms", "text message", "email", "letters", "whatsapp"],
  },
  "/b/more": { ru: ["пуш", "оповещения"], et: ["push", "teavitused"], en: ["push", "alerts"] },

  // the logins
  "/admin/account": {
    ru: ["пароль", "вход", "права", "роли", "логин", "администратор"],
    et: ["parool", "sisselogimine", "õigused", "rollid", "kasutaja"],
    en: ["password", "login", "sign in", "rights", "roles", "permissions", "users"],
  },
  language: { ru: ["русский", "эстонский", "английский"], et: ["eesti", "vene", "inglise"], en: ["russian", "estonian", "english"] },

  // the days off
  "/admin/schedule": {
    ru: ["отпуск", "больничный", "выходной", "смены", "расписание"],
    et: ["puhkus", "haigusleht", "vaba päev", "vahetused", "graafik"],
    en: ["vacation", "sick leave", "day off", "shifts", "rota", "timetable"],
  },
  "/admin/settings/holidays": {
    ru: ["отпуск", "выходной", "нерабочий день", "праздничный"],
    et: ["puhkus", "vaba päev", "riigipüha"],
    en: ["vacation", "day off", "public holiday", "closed day"],
  },

  // the prices
  "/admin/services": { ru: ["цены", "прайс", "стоимость", "стрижка"], et: ["hinnad", "hinnakiri", "lõikus"], en: ["prices", "price list", "cost", "haircut"] },
  "/admin/catalogue": {
    ru: ["цены", "прайс", "товары", "склад", "остатки", "продукция"],
    et: ["hinnad", "hinnakiri", "tooted", "ladu", "laoseis"],
    en: ["prices", "price list", "products", "stock", "inventory"],
  },
  "/admin/invoices/items": { ru: ["цены", "прайс"], et: ["hinnad", "hinnakiri"], en: ["prices", "price list"] },

  // the people
  "/admin/staff": {
    ru: ["мастер", "барбер", "сотрудник", "парикмахер", "персонал", "команда"],
    et: ["meister", "barber", "töötaja", "juuksur", "personal"],
    en: ["master", "barber", "employee", "staff", "team", "stylist"],
  },
  "/admin/clients": { ru: ["база", "покупатели", "гости"], et: ["andmebaas", "kliendibaas"], en: ["customers", "guests", "database"] },
  "/admin": { ru: ["календарь", "расписание", "запись", "визиты"], et: ["kalender", "ajakava", "broneering"], en: ["calendar", "diary", "bookings", "appointments"] },
  "/admin/records": { ru: ["бронирования", "визиты", "список записей"], et: ["broneeringud"], en: ["bookings", "appointments"] },
  "/admin/requests": { ru: ["заявки", "обращения", "ожидание"], et: ["taotlused", "ootelist"], en: ["waitlist", "enquiries"] },

  // the reports
  "/admin/reviews": { ru: ["отзывы", "оценки", "рейтинг", "звёзды"], et: ["tagasiside", "hinnangud", "arvustused"], en: ["reviews", "ratings", "feedback", "stars"] },
  "/admin/changes": {
    ru: ["история", "кто изменил", "журнал изменений", "лог", "аудит"],
    et: ["ajalugu", "kes muutis", "logi", "audit"],
    en: ["history", "who changed", "log", "audit"],
  },
  "/admin/analytics": { ru: ["выручка", "продажи", "статистика", "доход"], et: ["käive", "müük", "statistika", "tulu"], en: ["revenue", "sales", "statistics", "income"] },
  "/admin/invoices/commission": { ru: ["комиссия", "процент барбера"], et: ["komisjon", "vahendustasu"], en: ["commission", "cut"] },
};

/** A page's words in every language, as they are written. */
export function synonymsOf(id: string): string[] {
  const w = FIND_SYNONYMS[id];
  return w ? [...new Set([...w.ru, ...w.et, ...w.en])] : [];
}
