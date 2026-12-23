"""Short-TTL versioned cache helpers for public read-only catalog endpoints.

Never store user profiles, auth tokens, permissions, tickets, certificates,
roles, or any private/authenticated response in this cache.
"""
import hashlib
import json
from typing import Any

from django.core.cache import cache

PUBLIC_EVENTS_NAMESPACE = "public_events"
PUBLIC_EVENTS_TTL = 30
PUBLIC_EVENTS_CACHE_CONTROL = "public, max-age=30, stale-while-revalidate=30"

PUBLIC_COMMUNITIES_NAMESPACE = "public_communities"
PUBLIC_COMMUNITIES_TTL = 60
PUBLIC_COMMUNITIES_CACHE_CONTROL = "public, max-age=60, stale-while-revalidate=60"


def _version_key(namespace: str) -> str:
    return f"catalog:{namespace}:v"


def get_catalog_version(namespace: str) -> int:
    key = _version_key(namespace)
    version = cache.get(key)
    if version is None:
        cache.add(key, 1, timeout=None)
        version = cache.get(key) or 1
    return int(version)


def bump_catalog_version(namespace: str) -> None:
    key = _version_key(namespace)
    try:
        cache.incr(key)
    except ValueError:
        current = cache.get(key)
        next_version = (int(current) + 1) if current is not None else 2
        cache.set(key, next_version, timeout=None)


def make_catalog_key(namespace: str, **params: Any) -> str:
    version = get_catalog_version(namespace)
    payload = json.dumps(params, sort_keys=True, default=str)
    digest = hashlib.sha256(payload.encode("utf-8")).hexdigest()[:24]
    return f"catalog:{namespace}:v{version}:{digest}"


def invalidate_public_events_cache() -> None:
    bump_catalog_version(PUBLIC_EVENTS_NAMESPACE)


def invalidate_public_communities_cache() -> None:
    bump_catalog_version(PUBLIC_COMMUNITIES_NAMESPACE)
    # Event summaries embed community_name and community_slug.
    bump_catalog_version(PUBLIC_EVENTS_NAMESPACE)
