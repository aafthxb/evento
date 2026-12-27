"""Root URL configuration for Passiffy (Django Admin + Django Ninja API)."""
from django.conf import settings
from django.conf.urls.static import static
from django.contrib import admin
from django.urls import path
from ninja import NinjaAPI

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

api = NinjaAPI(
    title=f"{settings.APP_NAME} API",
    version="1.0.0",
    description="Campus Event Management & Attendance Platform API",
)


@api.get("/health", tags=["System"])
def health(request):
    return {"status": "ok", "app": settings.APP_NAME}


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
