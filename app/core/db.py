from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from sqlalchemy.orm import DeclarativeBase
from app.core.config import settings

from sqlalchemy import event

engine = create_async_engine(
    settings.DATABASE_URL,
    echo=False,
    connect_args={"check_same_thread": False},
    # The production VPS is small (2GB RAM, shared with other apps). Bound
    # the pool so homepage bursts cannot spawn an unbounded set of SQLite
    # connections/threads, each carrying its own page cache.
    pool_size=5,
    max_overflow=5,
    pool_timeout=10,
    pool_recycle=1800,
)

# SQLite optimization: WAL Mode
@event.listens_for(engine.sync_engine, "connect")
def set_sqlite_pragma(dbapi_connection, connection_record):
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA journal_mode=WAL")
    cursor.execute("PRAGMA synchronous=NORMAL")
    cursor.execute("PRAGMA cache_size=-16000") # 16MB cache per connection
    cursor.execute("PRAGMA mmap_size=67108864") # 64MB memory-mapped I/O
    cursor.execute("PRAGMA temp_store=MEMORY")
    cursor.execute("PRAGMA busy_timeout=5000") # 5s busy timeout
    cursor.close()

SessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autoflush=False,
    autocommit=False,
)

class Base(DeclarativeBase):
    pass

# Dependency
async def get_db():
    async with SessionLocal() as db:
        try:
            yield db
        finally:
            await db.close()
