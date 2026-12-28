"""Django settings for Passiffy backend (Django 6.1 + Django Ninja + Supabase PostgreSQL)."""
from datetime import timedelta
import os
from pathlib import Path

import dj_database_url
from django.core.exceptions import ImproperlyConfigured
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = BASE_DIR.parent

# Load root .env first, then optional backend/.env override
load_dotenv(PROJECT_ROOT / ".env")
load_dotenv(BASE_DIR / ".env")


def _get_bool(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _get_list(name: str, default: str = "") -> list[str]:
    raw = os.getenv(name, default)
    return [item.strip() for item in raw.split(",") if item.strip()]


# Brand & App Identity
APP_NAME = os.getenv("APP_NAME", "Passiffy")
DEFAULT_PROD_FRONTEND_ORIGIN = "https://passiffy.vercel.app"
DEFAULT_PROD_BACKEND_HOST = "passiffy-backend.onrender.com"
DEFAULT_PROD_BACKEND_HOSTS = ("evento-qpyi.onrender.com", DEFAULT_PROD_BACKEND_HOST)

# Core Security
DEBUG = _get_bool("DJANGO_DEBUG", default=False)

FRONTEND_URL = os.getenv(
    "FRONTEND_URL",
    "http://localhost:3000" if DEBUG else DEFAULT_PROD_FRONTEND_ORIGIN,
)

_DEV_FALLBACK_SECRET = "django-insecure-passiffy-dev-key-change-in-production"
_raw_secret_key = os.getenv("DJANGO_SECRET_KEY", "").strip()
if not DEBUG:
    if (
        not _raw_secret_key
        or _raw_secret_key.startswith("django-insecure-")
        or len(_raw_secret_key) < 50
    ):
        raise ImproperlyConfigured(
            "DJANGO_SECRET_KEY must be set to a random string of at least 50 characters when DJANGO_DEBUG=false."
        )
    SECRET_KEY = _raw_secret_key
else:
    SECRET_KEY = _raw_secret_key or _DEV_FALLBACK_SECRET

_default_allowed_hosts = (
    "localhost,127.0.0.1,testserver"
    if DEBUG
    else ",".join(DEFAULT_PROD_BACKEND_HOSTS)
)
ALLOWED_HOSTS = _get_list("DJANGO_ALLOWED_HOSTS", _default_allowed_hosts)
RENDER_EXTERNAL_HOSTNAME = os.getenv("RENDER_EXTERNAL_HOSTNAME", "").strip()
if RENDER_EXTERNAL_HOSTNAME and RENDER_EXTERNAL_HOSTNAME not in ALLOWED_HOSTS:
    ALLOWED_HOSTS.append(RENDER_EXTERNAL_HOSTNAME)

if not DEBUG:
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    SECURE_SSL_REDIRECT = _get_bool("DJANGO_SECURE_SSL_REDIRECT", default=True)
    SECURE_HSTS_SECONDS = int(os.getenv("DJANGO_SECURE_HSTS_SECONDS", "31536000"))
    SECURE_HSTS_INCLUDE_SUBDOMAINS = True
    SECURE_HSTS_PRELOAD = True
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SESSION_COOKIE_HTTPONLY = True
    SECURE_CONTENT_TYPE_NOSNIFF = True
    X_FRAME_OPTIONS = "DENY"
    SECURE_REFERRER_POLICY = "strict-origin-when-cross-origin"
else:
    X_FRAME_OPTIONS = "DENY"
    SECURE_CONTENT_TYPE_NOSNIFF = True

# Rate Limiting
RATELIMIT_ENABLED = _get_bool("RATELIMIT_ENABLED", default=True)
TRUSTED_PROXY_COUNT = int(os.getenv("TRUSTED_PROXY_COUNT", "1"))

# Application Definition
INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "corsheaders",
    "ninja_jwt",
    "core.apps.CoreConfig",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "config.middleware.ApiCacheControlMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "config.wsgi.application"

# Database — Supabase PostgreSQL via DATABASE_URL, SQLite fallback for local dev/tests
DATABASE_URL = os.getenv("DATABASE_URL", "").strip()
DB_CONN_MAX_AGE = int(os.getenv("DB_CONN_MAX_AGE", "0"))

if DATABASE_URL:
    db_config = dj_database_url.parse(
        DATABASE_URL,
        conn_max_age=DB_CONN_MAX_AGE,
        ssl_require=True,
    )
    # Required when running behind Supabase PgBouncer transaction pooling on Vercel
    db_config["DISABLE_SERVER_SIDE_CURSORS"] = True
    # Validate persistent connections when DB_CONN_MAX_AGE > 0 (e.g., Render + Session pooler)
    db_config["CONN_HEALTH_CHECKS"] = DB_CONN_MAX_AGE > 0
    DATABASES = {"default": db_config}
else:
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": BASE_DIR / "db.sqlite3",
        }
    }

# Thread-safe in-process caches separated so catalog traffic can never evict rate-limit keys.
CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
        "LOCATION": "passiffy-public-catalog",
        "TIMEOUT": 60,
        "OPTIONS": {"MAX_ENTRIES": 500},
    },
    "ratelimit": {
        "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
        "LOCATION": "passiffy-ratelimit",
        "TIMEOUT": 900,
        "OPTIONS": {"MAX_ENTRIES": 10000},
    },
}

# Custom User Model
AUTH_USER_MODEL = "core.Profile"

# Password Validation
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

# Internationalization
LANGUAGE_CODE = "en-us"
TIME_ZONE = "Asia/Kolkata"
USE_I18N = True
USE_TZ = True

# Static & Media Files
STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
STORAGES = {
    "default": {
        "BACKEND": "django.core.files.storage.FileSystemStorage",
    },
    "staticfiles": {
        "BACKEND": "whitenoise.storage.CompressedStaticFilesStorage",
    },
}
MEDIA_URL = "/media/"
MEDIA_ROOT = BASE_DIR / "media"
# Allow slightly oversized JSON/base64 avatar requests to reach router validators
# so clients receive a clean JSON 413 instead of Django's raw RequestDataTooBig HTML 400.
DATA_UPLOAD_MAX_MEMORY_SIZE = 5 * 1024 * 1024

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# CORS & CSRF — pinned strictly to configured origins (no wildcards in production)
_default_cors_origins = (
    "http://localhost:3000,http://127.0.0.1:3000"
    if DEBUG
    else DEFAULT_PROD_FRONTEND_ORIGIN
)
_raw_cors_origins = _get_list("CORS_ALLOWED_ORIGINS", _default_cors_origins)
CORS_ALLOWED_ORIGINS = [origin for origin in _raw_cors_origins if "*" not in origin]
CORS_ALLOWED_ORIGIN_REGEXES = _get_list("CORS_ALLOWED_ORIGIN_REGEXES", "")
CORS_ALLOW_CREDENTIALS = True

_default_csrf_origins = (
    "http://localhost:3000,http://127.0.0.1:3000"
    if DEBUG
    else ",".join(
        [
            DEFAULT_PROD_FRONTEND_ORIGIN,
            *(f"https://{host}" for host in DEFAULT_PROD_BACKEND_HOSTS),
        ]
    )
)
CSRF_TRUSTED_ORIGINS = _get_list("CSRF_TRUSTED_ORIGINS", _default_csrf_origins)
if RENDER_EXTERNAL_HOSTNAME:
    _render_origin = f"https://{RENDER_EXTERNAL_HOSTNAME}"
    if _render_origin not in CSRF_TRUSTED_ORIGINS:
        CSRF_TRUSTED_ORIGINS.append(_render_origin)

# JWT Configuration (django-ninja-jwt)
_raw_jwt_secret = os.getenv("JWT_SECRET_KEY", "").strip()
if not DEBUG:
    _candidate_jwt = _raw_jwt_secret or SECRET_KEY
    if (
        not _candidate_jwt
        or _candidate_jwt.startswith("django-insecure-")
        or len(_candidate_jwt) < 32
    ):
        raise ImproperlyConfigured(
            "JWT_SECRET_KEY must be a strong random secret when DJANGO_DEBUG=false."
        )
    JWT_SECRET_KEY = _candidate_jwt
else:
    JWT_SECRET_KEY = _raw_jwt_secret or SECRET_KEY

JWT_ACCESS_TOKEN_MINUTES = int(os.getenv("JWT_ACCESS_TOKEN_MINUTES", "60"))
JWT_REFRESH_TOKEN_DAYS = int(os.getenv("JWT_REFRESH_TOKEN_DAYS", "14"))

NINJA_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(minutes=JWT_ACCESS_TOKEN_MINUTES),
    "REFRESH_TOKEN_LIFETIME": timedelta(days=JWT_REFRESH_TOKEN_DAYS),
    "ROTATE_REFRESH_TOKENS": False,
    "BLACKLIST_AFTER_ROTATION": False,
    "ALGORITHM": "HS256",
    "SIGNING_KEY": JWT_SECRET_KEY,
    "AUTH_HEADER_TYPES": ("Bearer",),
    "USER_ID_FIELD": "id",
    "USER_ID_CLAIM": "user_id",
}

# Signup Policy (Disabled by default; accounts are provisioned by HOD, Principal, or Admin)
ALLOW_OPEN_SIGNUP = _get_bool("ALLOW_OPEN_SIGNUP", default=False)
ALLOWED_SIGNUP_DOMAINS = [d.lower().lstrip("@") for d in _get_list("ALLOWED_SIGNUP_DOMAINS", "")]

# Supabase Storage
SUPABASE_URL = os.getenv("SUPABASE_URL", "")
SUPABASE_ANON_KEY = os.getenv("SUPABASE_ANON_KEY", "")
SUPABASE_SERVICE_ROLE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")
SUPABASE_PUBLIC_BUCKET = os.getenv("SUPABASE_PUBLIC_BUCKET", "passiffy-public")
SUPABASE_PRIVATE_BUCKET = os.getenv("SUPABASE_PRIVATE_BUCKET", "passiffy-private")
SUPABASE_AVATAR_DB_FALLBACK = _get_bool("SUPABASE_AVATAR_DB_FALLBACK", default=True)

# Email Delivery (Resend default + SMTP fallback)
EMAIL_PROVIDER = os.getenv("EMAIL_PROVIDER", "resend").strip().lower()
ENABLE_NON_AUTH_EMAILS = _get_bool("ENABLE_NON_AUTH_EMAILS", default=False)
RESEND_API_KEY = os.getenv("RESEND_API_KEY", "")
DEFAULT_FROM_EMAIL = os.getenv("DEFAULT_FROM_EMAIL", f"{APP_NAME} <noreply@passiffy.local>")
EMAIL_BACKEND = os.getenv(
    "DJANGO_EMAIL_BACKEND",
    "django.core.mail.backends.console.EmailBackend"
    if DEBUG
    else "django.core.mail.backends.smtp.EmailBackend",
)
EMAIL_HOST = os.getenv("EMAIL_HOST", "")
EMAIL_PORT = int(os.getenv("EMAIL_PORT", "587"))
EMAIL_HOST_USER = os.getenv("EMAIL_HOST_USER", "")
EMAIL_HOST_PASSWORD = os.getenv("EMAIL_HOST_PASSWORD", "")
EMAIL_USE_TLS = _get_bool("EMAIL_USE_TLS", default=True)
