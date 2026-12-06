from datetime import datetime
from decimal import Decimal

from sqlalchemy import JSON, BigInteger, Boolean, DateTime, ForeignKey, Index, Integer, Numeric, String, Text, UniqueConstraint, func, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .database import Base


class AdminUser(Base):
    __tablename__ = "admin_users"
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(80), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    role: Mapped[str] = mapped_column(String(12), default="admin", server_default="admin")


class MenuItem(Base):
    __tablename__ = "menu_items"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(160), index=True)
    category: Mapped[str] = mapped_column(String(100), default="Меню")
    image_url: Mapped[str | None] = mapped_column(String(255), nullable=True)
    is_hit: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    all_day: Mapped[bool] = mapped_column(Boolean, default=False)
    removable_ingredients: Mapped[list[str]] = mapped_column(JSON, default=list, server_default=text("'[]'"))
    temperature_options: Mapped[list[str]] = mapped_column(JSON, default=list, server_default=text("'[]'"))
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    price: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    is_available: Mapped[bool] = mapped_column(Boolean, default=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Order(Base):
    __tablename__ = "orders"
    id: Mapped[int] = mapped_column(primary_key=True)
    guest_key_hash: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    table_number: Mapped[int] = mapped_column(Integer, index=True)
    table_id: Mapped[int | None] = mapped_column(ForeignKey("tables.id"), nullable=True)
    session_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    visit_id: Mapped[str | None] = mapped_column(ForeignKey("guest_visits.id"), nullable=True, index=True)
    served_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    paid_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    billing_archived: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    pc_number: Mapped[int | None] = mapped_column(Integer, nullable=True)
    customer_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(24), default="new", index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), index=True)
    items: Mapped[list["OrderItem"]] = relationship(back_populates="order", cascade="all, delete-orphan", lazy="selectin")


class OrderItem(Base):
    __tablename__ = "order_items"
    id: Mapped[int] = mapped_column(primary_key=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id", ondelete="CASCADE"), index=True)
    menu_item_id: Mapped[int | None] = mapped_column(ForeignKey("menu_items.id", ondelete="SET NULL"), nullable=True)
    name: Mapped[str] = mapped_column(String(160))  # immutable name/price snapshot for the receipt
    image_url: Mapped[str | None] = mapped_column(String(255), nullable=True)
    quantity: Mapped[int] = mapped_column(Integer)
    unit_price: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    removed_ingredients: Mapped[list[str]] = mapped_column(JSON, default=list, server_default=text("'[]'"))
    temperature: Mapped[str | None] = mapped_column(String(12), nullable=True)
    order: Mapped[Order] = relationship(back_populates="items")


class ClubTable(Base):
    __tablename__ = "tables"
    id: Mapped[int] = mapped_column(primary_key=True)
    number: Mapped[int] = mapped_column(Integer, unique=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    version: Mapped[int] = mapped_column(Integer, default=1)
    bar_flagged: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))


class ClubPC(Base):
    __tablename__ = "pcs"
    id: Mapped[int] = mapped_column(primary_key=True)
    table_id: Mapped[int] = mapped_column(ForeignKey("tables.id"))
    name: Mapped[str] = mapped_column(String(100))
    secret_hash: Mapped[str] = mapped_column(String(64), unique=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    version: Mapped[int] = mapped_column(Integer, default=1)
    last_seen: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    banner_report: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    first_seen: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    agent_snapshot: Mapped[dict | None] = mapped_column(JSON, nullable=True)


class AgentEvent(Base):
    __tablename__ = "agent_events"
    __table_args__ = (
        UniqueConstraint("pc_id", "event_key"),
        Index("ix_agent_events_pc_recent", "pc_id", "id"),
    )
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    pc_id: Mapped[int] = mapped_column(ForeignKey("pcs.id", ondelete="CASCADE"))
    event_key: Mapped[str] = mapped_column(String(32))
    kind: Mapped[str] = mapped_column(String(32))
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    details: Mapped[dict] = mapped_column(JSON)


class AgentHour(Base):
    __tablename__ = "agent_hours"
    pc_id: Mapped[int] = mapped_column(ForeignKey("pcs.id", ondelete="CASCADE"), primary_key=True)
    bucket: Mapped[datetime] = mapped_column(DateTime(timezone=True), primary_key=True, index=True)
    polls: Mapped[int] = mapped_column(Integer)
    qr_issued: Mapped[int] = mapped_column(Integer)


class GuestVisit(Base):
    __tablename__ = "guest_visits"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    pc_id: Mapped[int] = mapped_column(ForeignKey("pcs.id"), index=True)
    table_id: Mapped[int] = mapped_column(ForeignKey("tables.id"))
    pc_version: Mapped[int] = mapped_column(Integer)
    table_version: Mapped[int] = mapped_column(Integer)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    cart_revision: Mapped[int] = mapped_column(Integer, default=0)
    cart_items: Mapped[list[dict]] = mapped_column(JSON, default=list)
