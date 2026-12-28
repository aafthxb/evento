"""Root URL configuration for Passiffy (Django Admin + Django Ninja API)."""
from pathlib import Path

from django.conf import settings
from django.conf.urls.static import static
from django.contrib import admin
from django.http import FileResponse, Http404
from django.urls import path
from ninja import NinjaAPI
from ninja.errors import HttpError

from core.routers.accounts import router as accounts_router
from core.routers.admin_logs import router as admin_logs_router
from core.routers.attendance import router as attendance_router
from core.routers.auth import router as auth_router
from core.routers.bug_reports import router as bug_reports_router
from core.routers.communities import router as communities_router
from core.routers.events import router as events_router
from core.routers.notifications import router as notifications_router
from core.routers.registrations import router as registrations_router
from core.routers.reports import router as reports_router
from core.routers.roles import router as roles_router
from core.services.security import unsign_private_media_token

api = NinjaAPI(
    title=f"{settings.APP_NAME} API",
    version="1.0.0",
    description="Campus Event Management & Attendance Platform API",
)


@api.get("/health", tags=["System"])
def health(request):
    return {"status": "ok", "app": settings.APP_NAME}


@api.get("/media/private", tags=["Media"])
def serve_private_media(request, token: str):
    """Serve private local media assets strictly via time-limited signed tokens."""
    rel_path = unsign_private_media_token(token)
    if not rel_path:
        raise HttpError(403, "Invalid or expired media link.")
    media_root = Path(settings.MEDIA_ROOT).resolve()
    target = (media_root / rel_path.lstrip("/")).resolve()
    try:
        target.relative_to(media_root)
    except ValueError:
        raise HttpError(403, "Invalid media path.")
    if not target.is_file():
        raise Http404("File not found.")
    ctype = {
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
        ".webp": "image/webp",
    }.get(target.suffix.lower(), "application/octet-stream")
    resp = FileResponse(target.open("rb"), content_type=ctype)
    resp["Cache-Control"] = "private, no-store"
    resp["X-Content-Type-Options"] = "nosniff"
    return resp


api.add_router("/accounts", accounts_router)
api.add_router("/admin", admin_logs_router)
api.add_router("/auth", auth_router)
api.add_router("/communities", communities_router)
api.add_router("/roles", roles_router)
api.add_router("/events", events_router)
api.add_router("/", notifications_router)
api.add_router("/", bug_reports_router)
api.add_router("/", registrations_router)
api.add_router("/", attendance_router)
api.add_router("/", reports_router)

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/", api.urls),
]

if settings.DEBUG:
    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
