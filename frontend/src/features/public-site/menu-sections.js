import clubMenu from '../../../../backend/app/club_menu.json';
import { MENU } from './content';

export const MENU_SECTIONS = [
  { id: 'guliani-menu', title: 'Меню Гулиани', categories: MENU },
  ...clubMenu,
];
