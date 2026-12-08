"""Создание таблиц и совместимое обновление базы предыдущей версии."""

import json
from collections import Counter
from pathlib import Path

from sqlalchemy import select, text, update
from sqlalchemy.dialects.postgresql import insert

from .club_settings import CLUB_SETTINGS
from .config import settings
from .database import Base, SessionLocal, engine
from .models import AdminUser, ClubTable, MenuItem
from .security import password_hash


LEGACY_BORJOMI = {
    "Боржоми Energia яблоко-фейхоа": "Боржоми яблоко-фейхоа",
    "Боржоми Energia оригинальный": "Боржоми классика",
    "Боржоми Energia вишня": "Боржоми вишня",
    "Боржоми Energia цитрусовый микс": "Боржоми цитрусовый",
}


async def initialize_database():
    seed = json.loads((Path(__file__).parent / "menu_seed.json").read_text(encoding="utf-8"))
    # ADD COLUMN IF NOT EXISTS сохраняет уже созданные заказы и позиции.
    migrations = [
        "ALTER TABLE orders ADD COLUMN IF NOT EXISTS table_id INTEGER REFERENCES tables(id)",
        "ALTER TABLE orders ADD COLUMN IF NOT EXISTS session_id VARCHAR(64)",
        "ALTER TABLE orders ADD COLUMN IF NOT EXISTS served_at TIMESTAMPTZ",
        "ALTER TABLE orders ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ",
        "ALTER TABLE tables ADD COLUMN IF NOT EXISTS bar_flagged BOOLEAN NOT NULL DEFAULT FALSE",
        "ALTER TABLE pcs ADD COLUMN IF NOT EXISTS banner_report JSON",
        "ALTER TABLE pcs ADD COLUMN IF NOT EXISTS first_seen TIMESTAMPTZ",
        "ALTER TABLE pcs ADD COLUMN IF NOT EXISTS agent_snapshot JSON",
        "ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS role VARCHAR(12) NOT NULL DEFAULT 'admin'",
        "CREATE INDEX IF NOT EXISTS ix_orders_open_table ON orders (table_id) WHERE paid_at IS NULL AND status <> 'cancelled'",
        "CREATE INDEX IF NOT EXISTS ix_orders_session_id ON orders(session_id)",
        "ALTER TABLE orders ADD COLUMN IF NOT EXISTS visit_id VARCHAR(64) REFERENCES guest_visits(id)",
        "CREATE INDEX IF NOT EXISTS ix_orders_visit_id ON orders(visit_id)",
        "CREATE INDEX IF NOT EXISTS ix_guest_visits_open_table ON guest_visits (table_id) WHERE ended_at IS NULL",
        # Архивируем только старую выданную историю, которая уже исчезла из гостевого интерфейса.
        "ALTER TABLE orders ADD COLUMN IF NOT EXISTS billing_archived BOOLEAN",
        """
        UPDATE orders
        SET billing_archived = (
            status = 'served'
            AND COALESCE(served_at, created_at) <= NOW() - INTERVAL '15 minutes'
            AND NOT EXISTS (
                SELECT 1 FROM guest_visits
                WHERE guest_visits.id = orders.visit_id
                  AND ended_at IS NULL AND expires_at > NOW()
            )
        )
        WHERE billing_archived IS NULL
        """,
        "ALTER TABLE orders ALTER COLUMN billing_archived SET DEFAULT FALSE, ALTER COLUMN billing_archived SET NOT NULL",
        "INSERT INTO tables (number, active, version) SELECT DISTINCT table_number, TRUE, 1 FROM orders ON CONFLICT (number) DO NOTHING",
        "UPDATE orders SET table_id = tables.id FROM tables WHERE orders.table_number = tables.number AND orders.table_id IS NULL",
        "ALTER TABLE order_items ADD COLUMN IF NOT EXISTS image_url VARCHAR(255)",
        "ALTER TABLE order_items ADD COLUMN IF NOT EXISTS removed_ingredients JSON NOT NULL DEFAULT '[]'",
        "ALTER TABLE order_items ADD COLUMN IF NOT EXISTS temperature VARCHAR(12)",
        "ALTER TABLE orders ADD COLUMN IF NOT EXISTS pc_number INTEGER",
        "ALTER TABLE orders ADD COLUMN IF NOT EXISTS guest_key_hash VARCHAR(64)",
        "CREATE INDEX IF NOT EXISTS ix_orders_guest_key_hash ON orders (guest_key_hash)",
        "ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS category VARCHAR(100) NOT NULL DEFAULT 'Меню'",
        "ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS image_url VARCHAR(255)",
        "ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS is_hit BOOLEAN",
        "ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS all_day BOOLEAN NOT NULL DEFAULT FALSE",
        "ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS removable_ingredients JSON NOT NULL DEFAULT '[]'",
        "ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS temperature_options JSON NOT NULL DEFAULT '[]'",
        "ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE",
        "CREATE TABLE IF NOT EXISTS catalog_imports (name VARCHAR(80) PRIMARY KEY)",
    ]
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
        for statement in migrations:
            await connection.execute(text(statement))
        table_numbers = [*CLUB_SETTINGS["space_room_tables"], *CLUB_SETTINGS["playstation_tables"]]
        await connection.execute(
            insert(ClubTable)
            .values([{"number": number} for number in table_numbers])
            .on_conflict_do_nothing(index_elements=[ClubTable.number])
        )
        await connection.execute(
            text("""
                UPDATE menu_items
                SET is_hit = COALESCE(btrim(image_url) <> '', FALSE)
                    AND name = ANY(CAST(:hit_names AS VARCHAR[]))
                WHERE is_hit IS NULL
            """),
            {"hit_names": [item["name"] for item in seed if item.get("is_hit")]},
        )
        await connection.execute(text(
            "ALTER TABLE menu_items ALTER COLUMN is_hit SET DEFAULT FALSE, ALTER COLUMN is_hit SET NOT NULL"
        ))

    async with SessionLocal() as session:
        await configure_staff(session)

        existing = (await session.scalars(select(MenuItem))).all()
        if not existing:
            session.add_all(MenuItem(**item) for item in seed)
        else:
            # Обогащаем только записи старой версии; изменения бармена не заменяем.
            by_name = {item["name"]: item for item in seed}
            for item in existing:
                sample = by_name.get(item.name)
                if sample and item.sort_order == 0:
                    item.all_day = sample["all_day"]
                    item.sort_order = sample["sort_order"]
                    if item.category == "Меню":
                        item.category = sample["category"]
        await import_club_menu(session, existing)
        await session.commit()


async def claim_catalog_import(session, name):
    return await session.scalar(text("""
        INSERT INTO catalog_imports (name) VALUES (:name)
        ON CONFLICT DO NOTHING
        RETURNING name
    """), {"name": name})


async def import_club_menu(session, existing):
    initial_import = await claim_catalog_import(session, "club-drinks-and-snacks-v1")
    photo_import = await claim_catalog_import(session, "club-drinks-and-snacks-photos-v2")
    if not (initial_import or photo_import):
        return

    sections = json.loads((Path(__file__).parent / "club_menu.json").read_text(encoding="utf-8"))
    existing_by_key = {(item.category, item.name): item for item in existing}
    position = 1000
    for section in sections:
        for category in section["categories"]:
            title = category["title"]
            counts = Counter(row[0] for row in category["items"])
            for name, note, price, photo in category["items"]:
                position += 1
                if counts[name] > 1:
                    name, note = f"{name} ({note})", ""
                item = existing_by_key.get((title, name))
                legacy_name = LEGACY_BORJOMI.get(name)
                legacy_item = (
                    existing_by_key.get(("Газированные напитки", legacy_name))
                    if photo_import and legacy_name and item is None
                    else None
                )
                if legacy_item is not None:
                    item = legacy_item
                    if not item.is_archived:
                        item.name = name
                        item.category = title
                        item.description = note
                if item is None and (initial_import or legacy_name):
                    session.add(MenuItem(
                        name=name,
                        category=title,
                        description=note or None,
                        image_url=photo,
                        price=price,
                        all_day=section["allDay"],
                        sort_order=position,
                    ))
                elif item is not None and photo_import and not item.is_archived:
                    if not item.image_url or item.image_url.lstrip("/").startswith("assets/packshots/"):
                        item.image_url = photo
                    if title == "Чипсы" and item.description in (None, "", "Чёрная упаковка"):
                        item.description = note


async def configure_staff(session):
    await session.execute(update(AdminUser).where(
        AdminUser.role == "bar", AdminUser.username != settings.bar_username,
    ).values(is_active=False))
    accounts = [(settings.admin_username, settings.admin_password, "admin")]
    if settings.bar_username and settings.bar_password and settings.bar_username != settings.admin_username:
        accounts.append((settings.bar_username, settings.bar_password, "bar"))
    else:
        await session.execute(update(AdminUser).where(AdminUser.role == "bar").values(is_active=False))

    for username, password, role in accounts:
        user = await session.scalar(select(AdminUser).where(AdminUser.username == username))
        if user is None:
            session.add(AdminUser(username=username, password_hash=password_hash.hash(password), role=role))
        elif role == "bar" or user.role != role:
            # A change of role or staff credentials replaces the previous account secret.
            if user.role != role or not password_hash.verify(password, user.password_hash):
                user.password_hash = password_hash.hash(password)
            user.role = role
            user.is_active = True
