"""Supabase PostgreSQL Row-Level Security (RLS) enforcement helpers."""
import logging

from django.db import connections

logger = logging.getLogger(__name__)


def enable_rls_on_public_tables(using: str = "default") -> list[str]:
    """Enable RLS on all public schema tables lacking it (PostgreSQL only).

    Keeps default-deny for Supabase PostgREST `anon` and `authenticated` roles
    since Django connects via the `postgres` role / service role.
    """
    conn = connections[using]
    if conn.vendor != "postgresql":
        return []

    updated_tables: list[str] = []
    with conn.cursor() as cursor:
        cursor.execute(
            """
            SELECT c.relname
            FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public'
              AND c.relkind IN ('r', 'p')
              AND NOT c.relrowsecurity
            ORDER BY c.relname;
            """
        )
        tables = [row[0] for row in cursor.fetchall()]

        for table_name in tables:
            quoted = conn.ops.quote_name(table_name)
            cursor.execute(f'ALTER TABLE "public".{quoted} ENABLE ROW LEVEL SECURITY;')
            updated_tables.append(table_name)

    if updated_tables:
        logger.info("Enabled Supabase RLS on public tables: %s", ", ".join(updated_tables))
    return updated_tables
