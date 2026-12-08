import clubMenu from '../../../backend/app/club_menu.json';
import presentation from './presentation.json';

export const ORDER_SECTIONS = [
  { id: 'kitchen', title: 'Гулиани', categories: presentation.categories },
  ...clubMenu.map(({ id, title, categories }) => ({
    id,
    title: id === 'club-drinks' ? 'Напитки' : title,
    categories: categories.map((category) => category.title),
  })),
];

const entries = ORDER_SECTIONS.flatMap(({ id, categories }) =>
  categories.map((category) => [category, id]),
);
const sectionByCategory = new Map(entries);
const categoryOrder = new Map(entries.map(([category], index) => [category, index]));
const packshotsByCategory = new Map(
  clubMenu.flatMap(({ categories }) =>
    categories.map(({ title, items }) => {
      const packshots = new Map();
      const names = items.map(([name]) => name);
      for (const [name, note, , photo] of items) {
        const catalogName = names.indexOf(name) === names.lastIndexOf(name) ? name : `${name} (${note})`;
        packshots.set(catalogName, photo);
      }
      return [title, packshots];
    }),
  ),
);

export function orderSection(category) {
  return sectionByCategory.get(category) ?? 'other';
}

export function categoryRank(category) {
  return categoryOrder.get(category) ?? categoryOrder.size;
}

export function defaultPackshot(item) {
  return packshotsByCategory.get(item.category)?.get(item.name);
}
