import asyncio
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy import text
from config import settings

async def fix_migration():
    engine = create_async_engine(settings.database_url)
    async with engine.connect() as conn:
        # Check current state
        result = await conn.execute(text("""
            SELECT column_name, is_nullable, column_default
            FROM information_schema.columns
            WHERE table_name = 'video_generations' AND column_name = 'subtitles_enabled'
        """))
        row = result.fetchone()
        print(f"Current state: {row}")
        
        if row and row[1] == 'NO' and row[2] is None:
            print("Applying migration: ALTER COLUMN subtitles_enabled SET DEFAULT FALSE")
            await conn.execute(text("""
                ALTER TABLE video_generations 
                ALTER COLUMN subtitles_enabled SET DEFAULT FALSE
            """))
            await conn.commit()
            print("Migration applied successfully")
        else:
            print("No migration needed")
        
        # Verify the fix
        result = await conn.execute(text("""
            SELECT column_name, is_nullable, column_default
            FROM information_schema.columns
            WHERE table_name = 'video_generations' AND column_name = 'subtitles_enabled'
        """))
        row = result.fetchone()
        print(f"After fix: {row}")
    
    await engine.dispose()

asyncio.run(fix_migration())