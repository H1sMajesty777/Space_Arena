import { useRef, useState } from 'react';
import { MenuBrand } from '../../components/SiteBrand';
import { PUBLIC_KITCHEN_HOURS } from '../../config/menu';
import { DISHES } from './content';
import { images } from './images';
import { HeadlineWord } from './AnimatedText';
import { MENU_SECTIONS } from './menu-sections';
import { REDUCED_MOTION } from './usePublicMotion';

const dishesById = new Map(DISHES.map((dish) => [dish.id, dish]));
const normalize = (value) => value.toLocaleLowerCase('ru').replaceAll('ё', 'е');
const photoDirections = [
  [-80, 0],
  [80, 0],
  [0, -70],
  [0, 70],
  [-75, -55],
  [75, -55],
  [-75, 55],
  [75, 55],
];

function PhotoScatter({ photos, categoryIndex }) {
  if (!photos.length) return null;

  let seed = categoryIndex * 97 + 13;
  const random = (min, max) => {
    seed = (seed * 16807) % 2147483647;
    return min + (seed / 2147483647) * (max - min);
  };
  const rowHeight = 0.4;
  const height = Math.ceil(photos.length / 2) * rowHeight + 0.1;

  return (
    <div className="scatter" style={{ aspectRatio: (1 / height).toFixed(3) }}>
      {photos.map((id, index) => {
        const dish = dishesById.get(id);
        const alone = photos.length % 2 === 1 && index === photos.length - 1;
        const left = alone ? 27 : (index % 2) * 52 + random(-2, 2);
        const top = ((Math.floor(index / 2) * rowHeight + random(-0.02, 0.04)) / height) * 100;
        const rotation = random(-9, 9);
        const [x, y] = photoDirections[Math.floor(random(0, photoDirections.length))];

        return (
          <figure
            className="pic"
            data-photo-tilt=""
            key={id}
            style={{
              left: `${left}%`,
              top: `${top}%`,
              width: '46%',
              '--r': `${rotation}deg`,
              '--fx': `${x}vw`,
              '--fy': `${y}vh`,
              '--d': `${(index * 0.12).toFixed(2)}s`,
            }}
          >
            <img src={images[id]} alt={dish.name} loading="lazy" />
            <figcaption>
              {dish.name} · {dish.price} ₽
            </figcaption>
          </figure>
        );
      })}
    </div>
  );
}

export function PublicMenu({ hidden, header }) {
  const [search, setSearch] = useState('');
  const [onlyAllDay, setOnlyAllDay] = useState(false);
  const bar = useRef(null);
  const query = normalize(search.trim());
  const sections = MENU_SECTIONS.map((section) => {
    const categories = section.categories.map((category, index) => {
      const allDay = Boolean(section.allDay || category.allDay);
      const items = category.items.map(([name, note, price, photo]) => ({
        name,
        note,
        price,
        photo,
        visible:
          (!onlyAllDay || allDay) &&
          normalize(`${name} ${note} ${price} ₽ ${category.title} ${section.title}`).includes(
            query,
          ),
      }));
      return {
        ...category,
        allDay,
        id: `${section.id}-${index}`,
        index,
        items,
        visible: items.some((item) => item.visible),
      };
    });
    const columns =
      section.id === 'club-drinks'
        ? [
            categories.filter(({ title }) => title !== 'Энергетики'),
            categories.filter(({ title }) => title === 'Энергетики'),
          ]
        : [categories];
    return { ...section, columns, visible: categories.some((category) => category.visible) };
  });

  function scrollToMenuBlock(id) {
    const block = document.getElementById(id);
    const safeTop = parseFloat(getComputedStyle(header.current).top) || 0;
    const stickyBar =
      getComputedStyle(bar.current).position === 'sticky' ? bar.current.offsetHeight : 0;
    const offset = header.current.offsetHeight + safeTop + stickyBar + 12;
    window.scrollTo({
      top: window.scrollY + block.getBoundingClientRect().top - offset,
      behavior: matchMedia(REDUCED_MOTION).matches ? 'instant' : 'smooth',
    });
  }

  return (
    <main id="menuv" className={query ? 'searching' : undefined} hidden={hidden}>
      <section className="mh w">
        <MenuBrand src={images.logo} />
        <h1 className="sp gr" aria-label="Меню">
          <HeadlineWord text="Меню" />
        </h1>
        <img
          className="fd a"
          src={images.hachapuriImeretian}
          alt=""
          loading="lazy"
          data-p=".12"
          draggable={false}
        />
        <img
          className="fd b"
          src={images.plov}
          alt=""
          loading="lazy"
          data-p="-.1"
          draggable={false}
        />
        <img
          className="fd c"
          src={images.caesar}
          alt=""
          loading="lazy"
          data-p=".08"
          draggable={false}
        />
      </section>

      <div className="bar" ref={bar}>
        <div className="w">
          <div className="chs public-menu-search-row">
            <input
              id="q"
              type="search"
              placeholder="Поиск по меню…"
              aria-label="Поиск по меню"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <button
              type="button"
              className={onlyAllDay ? 'on' : undefined}
              aria-pressed={onlyAllDay}
              onClick={() => setOnlyAllDay((current) => !current)}
            >
              Только 24/7
            </button>
          </div>
          <nav className="chs public-menu-section-links" aria-label="Разделы меню">
            {sections.map(({ id, title, visible }) => (
              <button
                type="button"
                key={id}
                hidden={!visible}
                onClick={() => scrollToMenuBlock(id)}
              >
                {title}
              </button>
            ))}
          </nav>
        </div>
      </div>

      <div className="w">
        {sections.map(({ id, title, visible, allDay, columns }) => (
          <section
            className="public-menu-section"
            id={id}
            key={id}
            hidden={!visible}
            aria-labelledby={`${id}-heading`}
          >
            <header className="public-menu-section-heading">
              <h2 id={`${id}-heading`}>{title}</h2>
              {id === 'guliani-menu' && <p>Кухня {PUBLIC_KITCHEN_HOURS}</p>}
            </header>
            <nav className="chs public-menu-category-links" aria-label={`Категории: ${title}`}>
              {columns.flat().map((category) => (
                <button
                  type="button"
                  key={category.id}
                  hidden={!category.visible}
                  onClick={() => scrollToMenuBlock(category.id)}
                >
                  {category.title}
                </button>
              ))}
            </nav>
            <div className="mg">
              {columns.map((column, index) => (
                <div
                  className="public-menu-column"
                  key={index}
                  hidden={!column.some((category) => category.visible)}
                >
                  {column.map((category) => (
                    <div
                      className="mc"
                      id={category.id}
                      key={category.id}
                      hidden={!category.visible}
                    >
                      <section
                        className="ms gl rv"
                        data-g=""
                        style={{ '--d': `${(category.index % 2) * 0.1}s` }}
                      >
                        <div className="mh2">
                          <h3>{category.title}</h3>
                          {category.allDay && !allDay && <em>24/7</em>}
                        </div>
                        <ul>
                          {category.items.map(({ name, note, price, photo, visible }) => (
                            <li key={`${name}|${note}`} hidden={!visible}>
                              {photo && (
                                <img
                                  className="public-menu-packshot"
                                  src={images[photo] ?? `/${photo}`}
                                  alt=""
                                  width="60"
                                  height="60"
                                  loading="lazy"
                                />
                              )}
                              <div>
                                <b>{name}</b>
                                {note && <small>{note}</small>}
                              </div>
                              <s />
                              <span>{price} ₽</span>
                            </li>
                          ))}
                        </ul>
                      </section>
                      <PhotoScatter photos={category.photos ?? []} categoryIndex={category.index} />
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </section>
        ))}
        <p
          className="no2"
          id="no"
          role="status"
          hidden={sections.some((section) => section.visible)}
        >
          Ничего не найдено
        </p>
      </div>
    </main>
  );
}
