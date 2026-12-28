"""Supabase PostgreSQL Row-Level Security (RLS) and privilege-revocation helpers."""
import logging

from django.db import connections

logger = logging.getLogger(__name__)


def enable_rls_on_public_tables(using: str = "default") -> list[str]:
    """Enable RLS and revoke anon/authenticated grants on all public schema objects (PostgreSQL only).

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

        # Revoke default Supabase PostgREST grants from anon/authenticated roles if present.
        cursor.execute(
            """
            SELECT rolname
            FROM pg_roles
            WHERE rolname IN ('anon', 'authenticated')
            ORDER BY rolname;
            """
        )
        restricted_roles = [row[0] for row in cursor.fetchall()]
        if restricted_roles:
            roles_sql = ", ".join(conn.ops.quote_name(r) for r in restricted_roles)
            cursor.execute(f"REVOKE ALL ON ALL TABLES IN SCHEMA public FROM {roles_sql};")
            cursor.execute(f"REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM {roles_sql};")
            cursor.execute(
                f"ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM {roles_sql};"
            )
            cursor.execute(
                f"ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM {roles_sql};"
            )
            # Detect accidental permissive RLS policies exposed to anon/authenticated.
            cursor.execute(
                """
                SELECT tablename, policyname
                FROM pg_policies
                WHERE schemaname = 'public'
                  AND (roles @> ARRAY['anon']::name[] OR roles @> ARRAY['authenticated']::name[]);
                """
            )
            exposed_policies = cursor.fetchall()
            for table_name, policy_name in exposed_policies:
                logger.warning(
                    "Potentially exposed RLS policy on public.%s: %s",
                    table_name,
                    policy_name,
                )

    if updated_tables:
        logger.info("Enabled Supabase RLS on public tables: %s", ", ".join(updated_tables))
    return updated_tables
