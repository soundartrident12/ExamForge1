import asyncio
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy import text
from config import settings

async def check_db():
    engine = create_async_engine(settings.database_url)
    async with engine.connect() as conn:
        result = await conn.execute(text("""
            SELECT column_name, is_nullable, column_default
            FROM information_schema.columns
            WHERE table_name = 'video_generations'
            ORDER BY ordinal_position
        """))
        for row in result:
            print(row)
    await engine.dispose()

asyncio.run(check_db())