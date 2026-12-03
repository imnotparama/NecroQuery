"""NecroQuery Django settings."""
from pathlib import Path
import os

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = os.environ.get('DJANGO_SECRET_KEY', 'necroquery-dev-secret-key-change-in-production')

DEBUG = os.environ.get('DEBUG', 'True') == 'True'

ALLOWED_HOSTS = ['*']

IS_VERCEL = os.environ.get('VERCEL') == '1'

INSTALLED_APPS = [
    'django.contrib.contenttypes',
    'django.contrib.staticfiles',
    'stitch_engine',
]

# Only load channels when not on Vercel serverless (channels needs ASGI event loop)
if not IS_VERCEL:
    INSTALLED_APPS.insert(2, 'channels')

MIDDLEWARE = [
    'django.middleware.security.SecurityMiddleware',
    'whitenoise.middleware.WhiteNoiseMiddleware',
    'django.middleware.common.CommonMiddleware',
]

ROOT_URLCONF = 'necroquery.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [BASE_DIR / 'frontend'],
        'APP_DIRS': False,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.request',
            ],
        },
    },
]

WSGI_APPLICATION = 'necroquery.wsgi.application'
ASGI_APPLICATION = 'necroquery.asgi.application'

CHANNEL_LAYERS = {
    'default': {
        'BACKEND': 'channels.layers.InMemoryChannelLayer',
    }
}

DATABASES = {}

# Static files
STATIC_URL = '/static/'
STATIC_ROOT = BASE_DIR / 'staticfiles'
STATICFILES_DIRS = [BASE_DIR / 'frontend']

# Use simple compressed storage — no filename hashing so index.html refs work
WHITENOISE_USE_FINDERS = True
STORAGES = {
    'default': {'BACKEND': 'django.core.files.storage.FileSystemStorage'},
    'staticfiles': {'BACKEND': 'whitenoise.storage.CompressedStaticFilesStorage'},
}

DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'
USE_TZ = True

# NecroQuery-specific settings
DUCKDB_ALLOWED_EXTENSIONS: list[str] = []
NL_TRANSLATOR_BACKEND = os.environ.get(
    'NL_TRANSLATOR_BACKEND',
    'openai' if os.environ.get('OPENAI_API_KEY') else 'mock',
)
NL_TRANSLATOR_MODEL = os.environ.get('NL_TRANSLATOR_MODEL', 'gpt-4o-mini')
NL_TRANSLATOR_API_KEY = os.environ.get('OPENAI_API_KEY', '')

# On Vercel, only /tmp is writable
if IS_VERCEL:
    SESSION_UPLOAD_ROOT = Path('/tmp/necroquery_sessions')
else:
    SESSION_UPLOAD_ROOT = BASE_DIR / 'session_uploads'

SESSION_TIMEOUT_SECONDS = 1800
QUERY_MAX_ROWS = 10_000
QUERY_TIMEOUT_SECONDS = 30
MAX_UPLOAD_SIZE_BYTES = 100 * 1024 * 1024
MAX_SQLITE_FILES_PER_SESSION = 5
MAX_LOG_FILES_PER_SESSION = 5
