import { useState } from 'react';
import { PRICES, TARIFF_DAYS, TARIFF_PERIODS } from './content';
import { images } from './images';
import { AnimatedNumber } from './AnimatedText';

const backdrop = {
  '--price-backdrop': `url("${images.priceBg}")`,
  '--price-backdrop-mobile': `url("${images.priceBgMobile}")`,
};

const clubTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Moscow',
  weekday: 'short',
  hour: 'numeric',
  hourCycle: 'h23',
});

function getDefaultTariff() {
  const parts = clubTime.formatToParts(new Date());
  const weekday = parts.find(({ type }) => type === 'weekday').value;
  const hour = Number(parts.find(({ type }) => type === 'hour').value);
  const isWeekend = weekday === 'Sat' || weekday === 'Sun' || (weekday === 'Fri' && hour >= 18);

  return isWeekend ? 'weekend' : 'weekday';
}

export function Prices() {
  const [mode, setMode] = useState(getDefaultTariff);

  return (
    <section className="s w" id="prices">
      <p className="eb">02 / Прайс-лист</p>
      <h2 className="rv">
        Тарифы <span className="gr">клуба</span>
      </h2>
      <div className="tabs rv" data-day={mode} role="group" aria-label="Дни тарифа">
        <i aria-hidden="true" />
        {Object.entries(TARIFF_DAYS).map(([key, label]) => (
          <button
            key={key}
            className={key === mode ? 'on' : undefined}
            type="button"
            aria-pressed={key === mode}
            onClick={() => setMode(key)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="tm">
        <span>День · 10:00 – 18:00</span>
        <span>Ночь · 23:00 – 09:00</span>
      </div>
      <div className="pp rv" id="pp" style={backdrop}>
        <div id="rows" key={mode}>
          {PRICES.map((row, index) => (
            <div className="row" key={row.name} style={{ '--i': index }}>
              <div className="rn">
                <h3>{row.name}</h3>
                <p>{row.specs}</p>
              </div>
              {row[mode].map((price, column) => (
                <div className="pc" key={TARIFF_PERIODS[column]}>
                  <i>{TARIFF_PERIODS[column]}</i>
                  <AnimatedNumber value={price} rubles />
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
      <p className="pn">
        Будний тариф — с ПН 00:00 по ПТ 18:00 · Периферия Logitech во всех PC-зонах
      </p>
    </section>
  );
}
