import { describe, expect, it } from "vitest";
import uz from "@/messages/uz.json";
import ru from "@/messages/ru.json";
import en from "@/messages/en.json";

// The order header's rating countdown wraps a time in a sentence that says
// "left" itself. With the 2-hour window the time carries hours, and the
// "… qoldi" form of it read "Mijoz baholashi uchun 1 soat 26 daqiqa qoldi
// qoldi". The header takes the bare form (hoursBare / minutesBare).
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k]));
const LEFT_WORD = { uz: /qoldi/gi, ru: /осталось/gi, en: /\bleft\b/gi } as const;

describe("rating countdown sentence", () => {
  for (const [lang, m] of Object.entries({ uz, ru, en }) as [keyof typeof LEFT_WORD, typeof uz][]) {
    it(`says "left" once in ${lang}`, () => {
      const ex = m.marketplace.orderExtras;
      const r = m.marketplace.orderDetail.rating;
      for (const time of [fill(ex.hoursBare, { h: 1, m: 26 }), fill(ex.minutesBare, { m: 40 })]) {
        for (const tpl of [r.clientLeft, r.sellerLeft]) {
          const text = fill(tpl, { time });
          expect(text.match(LEFT_WORD[lang])?.length, text).toBe(1);
        }
      }
    });
  }
});
