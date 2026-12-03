"""necroquery/wsgi.py — WSGI entry point for Vercel deployment"""
import os
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'necroquery.settings')

from django.core.wsgi import get_wsgi_application
application = get_wsgi_application()
app = application  # Vercel looks for 'app'
