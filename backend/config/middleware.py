"""Fail-closed Cache-Control middleware for Django Ninja API endpoints."""
from django.utils.cache import patch_vary_headers

# Endpoints that must NEVER be cached by shared caches, CDNs, or browsers.
_SENSITIVE_PREFIXES = (
    "/api/accounts/",
    "/api/admin/",
    "/api/auth/",
    "/api/bug-reports",
    "/api/roles/",
    "/api/registrations/",
    "/api/certificates/",
    "/api/notifications",
    "/api/media/private",
    "/api/events/managed",
    "/api/events/eligible-communities",
    "/api/communities/directory/",
    "/api/events/by-slug/",
    "/api/health",
)


class ApiCacheControlMiddleware:
    """Enforce strict public vs. private cache separation on /api/ responses.

    - Only anonymous GET/HEAD 200 responses that explicitly opt in with
      `Cache-Control: public, ...` (and are not under sensitive prefixes)
      keep their public caching header, with `Vary: Authorization`.
    - All other /api/ responses (authenticated requests, sensitive endpoints,
      mutations, errors, or endpoints without an explicit public opt-in) are
      forced to `Cache-Control: private, no-store`, `Pragma: no-cache`, and
      `Vary: Authorization, Cookie`.
    """

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)

        path = request.path or ""
        if not path.startswith("/api/"):
            return response

        is_safe_method = request.method in ("GET", "HEAD")
        has_auth = bool(
            request.headers.get("Authorization")
            or request.COOKIES.get("sessionid")
            or getattr(getattr(request, "user", None), "is_authenticated", False)
            or getattr(request, "auth", None)
        )
        cc = (response.get("Cache-Control") or "").lower()
        is_explicit_public = "public" in cc and "no-store" not in cc
        is_sensitive_path = any(path.startswith(prefix) for prefix in _SENSITIVE_PREFIXES)

        if (
            is_safe_method
            and response.status_code == 200
            and not has_auth
            and is_explicit_public
            and not is_sensitive_path
        ):
            patch_vary_headers(response, ("Authorization",))
            return response

        response["Cache-Control"] = "private, no-store"
        response["Pragma"] = "no-cache"
        patch_vary_headers(response, ("Authorization", "Cookie"))
        return response
