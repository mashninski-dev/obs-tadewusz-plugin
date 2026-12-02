// Гадзіннік Twitch. Пасля абнаўлення Windows сінхранізацыя часу можа выключыцца, і гадзіннік камп’ютара
// разыходзіцца з Twitch на дзясяткі секунд. Тады час пакупкі з Twitch нельга параўноўваць з мясцовым напрамую:
// пакупка выглядае «з будучыні» і адхіляецца, а межы раўнда і паўзы зрушваюцца.
// Адхіленне мераецца па пазнаках часу Twitch: `message_timestamp` у EventSub і загаловак `Date` у адказах Helix.

/** Разыходжанне меншае за гэта лічым шумам (сетка, акругленне `Date` да секунды). */
const NOISE_MS = 1000;

export class TwitchClock {
  constructor({ now = Date.now, keep = 8 } = {}) {
    this.now = now;
    this.keep = keep;
    this.samples = [];
  }

  /**
   * Пазнака часу Twitch (мс), атрыманая толькі што. Затрымка дастаўкі і акругленне робяць замер толькі
   * меншым за сапраўднае адхіленне, таму бярэцца найбольшы з апошніх замераў.
   */
  observe(serverMs) {
    if (!Number.isFinite(serverMs)) return;
    this.samples.push(serverMs - this.now());
    if (this.samples.length > this.keep) this.samples.shift();
  }

  /** На колькі мс гадзіннік Twitch наперадзе мясцовага (адмоўнае — ззаду). */
  skew() {
    if (!this.samples.length) return 0;
    const value = Math.max(...this.samples);
    return Math.abs(value) < NOISE_MS ? 0 : Math.round(value);
  }
}
