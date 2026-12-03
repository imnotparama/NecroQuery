"""
NecroQuery Django settings.
"""
from pathlib import Path
import os

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = os.environ.get(
    'DJANGO_SECRET_KEY',
    'necroquery-dev-secret-key-change-in-production'
)

DEBUG = os.environ.get('DEBUG', 'True') == 'True'

ALLOWED_HOSTS = ['*']

INSTALLED_APPS = [
    'django.contrib.contenttypes',
    'django.contrib.staticfiles',
    'channels',
    'stitch_engine',
]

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

ASGI_APPLICATION = 'necroquery.asgi.application'

CHANNEL_LAYERS = {
    'default': {
        'BACKEND': 'channels.layers.InMemoryChannelLayer',
    }
}

DATABASES = {}

STATIC_URL = '/static/'
STATIC_ROOT = BASE_DIR / 'staticfiles'
STATICFILES_DIRS = [BASE_DIR / 'frontend']
STORAGES = {
    'default': {'BACKEND': 'django.core.files.storage.FileSystemStorage'},
    'staticfiles': {'BACKEND': 'whitenoise.storage.CompressedManifestStaticFilesStorage'},
}

DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'

USE_TZ = True

# NecroQuery-specific settings
DUCKDB_ALLOWED_EXTENSIONS: list[str] = []
NL_TRANSLATOR_BACKEND = 'openai'
NL_TRANSLATOR_MODEL = os.environ.get('NL_TRANSLATOR_MODEL', 'gpt-4o-mini')
NL_TRANSLATOR_API_KEY = os.environ.get('OPENAI_API_KEY', '')
SESSION_UPLOAD_ROOT = BASE_DIR / 'session_uploads'
SESSION_TIMEOUT_SECONDS = 1800  # 30 minutes
QUERY_MAX_ROWS = 10_000
QUERY_TIMEOUT_SECONDS = 30
MAX_UPLOAD_SIZE_BYTES = 100 * 1024 * 1024  # 100 MB
MAX_SQLITE_FILES_PER_SESSION = 5
MAX_LOG_FILES_PER_SESSION = 5
