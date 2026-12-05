import { ZONES } from './zones.js';

const zoneImages = Object.fromEntries(
  ZONES.flatMap(({ photos }) => [
    ...photos.map(([id]) => [id, `/assets/zones/${id}.webp`]),
    [`${photos[0][0]}-thumb`, `/assets/zones/${photos[0][0]}-thumb.webp`],
  ]),
);

export const imagePaths = {
  logo: '/assets/logo.png',
  symbol: '/assets/symbol.png',
  priceBg: '/assets/bg.webp',
  priceBgMobile: '/assets/bg-mobile.webp',
  ...zoneImages,
  caesar: '/assets/dishes/caesar.jpg',
  shawarma: '/assets/dishes/shawarma.jpg',
  hachapuriImeretian: '/assets/dishes/hachapuriImeretian.jpg',
  borscht: '/assets/dishes/borscht.jpg',
  shrimp: '/assets/dishes/shrimp.jpg',
  plov: '/assets/dishes/plov.jpg',
  lambRack: '/assets/dishes/lambRack.jpg',
  halibut: '/assets/dishes/halibut.jpg',
  burger: '/assets/dishes/burger.jpg',
  hachapuriAdjar: '/assets/dishes/hachapuriAdjar.jpg',
  mezze: '/assets/dishes/mezze.jpg',
  eggplantSalad: '/assets/dishes/eggplantSalad.jpg',
  sulguni: '/assets/dishes/sulguni.jpg',
  lulaKebab: '/assets/dishes/lulaKebab.jpg',
  pumpkinSoup: '/assets/dishes/pumpkinSoup.jpg',
  chickenPastry: '/assets/dishes/chickenPastry.jpg',
  trifle: '/assets/dishes/trifle.jpg',
  beefSandwich: '/assets/dishes/beefSandwich.jpg',
  pizza: '/assets/dishes/pizza.jpg',
  chickenSkewer: '/assets/dishes/chickenSkewer.jpg',
  ciabatta: '/assets/dishes/ciabatta.jpg',
  hotdog: '/assets/dishes/hotdog.jpg',
  kyiv: '/assets/dishes/kyiv.jpg',
  cake: '/assets/dishes/cake.jpg',
};
