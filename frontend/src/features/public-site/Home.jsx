import { ClubMap } from './ClubMap';
import { contacts } from './contacts';
import { images } from './images';
import { Prices } from './Prices';
import { Zones } from './Zones.jsx';
import { AnimatedNumber, HeadlineWord } from './AnimatedText';
import { PUBLIC_KITCHEN_HOURS } from '../../config/menu';
import { SiteBrand } from '../../components/SiteBrand';

function ClubOrbit() {
  return (
    <div className="art" aria-hidden="true">
      <i className="rg" />
      <i className="rg" />
      <div className="orbit-scale" />
      <div className="sym">
        <SiteBrand src={images.symbol} />
      </div>
    </div>
  );
}

function Hero({ booking }) {
  return (
    <>
      <section className="w hero">
        <div className="hero-copy">
          <p className="eb">Компьютерный клуб</p>
          <h1 className="sp" aria-label="SPACE ARENA">
            <HeadlineWord text="SPACE" />
            <br />
            <span className="ac">
              <HeadlineWord text="ARENA" start={5} />
            </span>
          </h1>
          <p className="lead rv" style={{ '--d': '0.35s' }}>
            ПК с&nbsp;RTX&nbsp;5070 и&nbsp;5070&nbsp;Ti, комнаты с&nbsp;PS5&nbsp;Pro
            и&nbsp;грузинская кухня Guliani.
          </p>
          <div className="act rv" style={{ '--d': '0.5s' }}>
            <a className="btn hero-booking" data-m="" {...booking}>
              Забронировать
            </a>
            <a className="btn o" href="#prices" data-m="">
              Тарифы
            </a>
            <a className="btn o" href="#menu" data-m="">
              Меню
            </a>
          </div>
          <a className="hero-address" href="#contacts">
            <span>{contacts.address} ↗</span>
            <span>{contacts.hours}</span>
          </a>
        </div>
        <ClubOrbit />
      </section>
      <div className="w stats">
        <div className="rv">
          <b>
            <AnimatedNumber value={500} /> Гц
          </b>
          <span>OLED-мониторы</span>
        </div>
        <div className="rv" style={{ '--d': '0.1s' }}>
          <a href="#zones">
            <b>
              <AnimatedNumber value={9} /> зон
            </b>
            <span>Посмотреть залы ↓</span>
          </a>
        </div>
        <div className="rv" style={{ '--d': '0.2s' }}>
          <b>
            <AnimatedNumber value={65} />″ 4K
          </b>
          <span>ТВ для PlayStation</span>
        </div>
        <div className="rv" style={{ '--d': '0.3s' }}>
          <b>Logitech</b>
          <span>Периферия для ПК</span>
        </div>
      </div>
      <div className="tk" aria-hidden="true">
        <div className="tk-track">
          {[0, 1].map((copy) => (
            <span className="tk-copy" key={copy}>
              PLAY BEYOND LIMITS<i>✦</i>
              <b>SPACE ARENA</b>
              <i>✦</i>YOUR GAME. YOUR RULES.<i>✦</i>
            </span>
          ))}
        </div>
      </div>
    </>
  );
}

function Contacts({ booking, phone, telegram }) {
  const { latitude, longitude } = contacts.coordinates;
  const directions = `https://yandex.ru/maps/?rtext=~${latitude},${longitude}&rtt=auto`;

  return (
    <section className="club-location" id="contacts" aria-labelledby="location-title">
      <ClubMap />
      <div className="location-layout w">
        <h2 id="location-title">Как <span>добраться</span></h2>
        <div className="location-info">
          <span className="location-metro">Метро Раменки</span>
          <h3>{contacts.address}</h3>
          <p>Москва · {contacts.hours}</p>
          <a className="btn" href={directions} target="_blank" rel="noopener">
            Построить маршрут ↗
          </a>
          <div className="location-links">
            <a href={phone}>{contacts.phone}</a>
            <a href={telegram} target="_blank" rel="noopener">
              Telegram ↗
            </a>
            <a {...booking}>Забронировать</a>
          </div>
        </div>
      </div>
    </section>
  );
}

export function Home({ hidden, booking, phone, telegram }) {
  return (
    <main id="home" hidden={hidden}>
      <Hero booking={booking} />
      <Zones booking={booking} />

      <Prices />

      <section className="s w">
        <div className="mt gl rv" id="mtz">
          <p className="eb">by Guliani · кухня {PUBLIC_KITCHEN_HOURS}</p>
          <h2 className="gr">Меню</h2>
          <p>
            Грузинская кухня, мангал, бургеры, пицца и десерты — заказывай, не отрываясь от игры.
          </p>
          <div>
            <a className="btn" href="#menu" data-m="">
              Открыть меню ✦
            </a>
          </div>
          <img
            className="fd a"
            src={images.shrimp}
            alt=""
            loading="lazy"
            decoding="async"
            data-p=".1"
            draggable={false}
          />
          <img
            className="fd b"
            src={images.halibut}
            alt=""
            loading="lazy"
            decoding="async"
            data-p="-.08"
            draggable={false}
          />
          <img
            className="fd c"
            src={images.shawarma}
            alt=""
            loading="lazy"
            decoding="async"
            data-p=".15"
            draggable={false}
          />
        </div>
      </section>

      <Contacts booking={booking} phone={phone} telegram={telegram} />
    </main>
  );
}
