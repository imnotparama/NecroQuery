"""
ASGI configuration for NecroQuery.
Routes HTTP traffic to Django and WebSocket traffic to Django Channels.
"""
import os
from django.core.asgi import get_asgi_application
from channels.routing import ProtocolTypeRouter, URLRouter
from channels.auth import AuthMiddlewareStack

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'necroquery.settings')

django_asgi_app = get_asgi_application()

from necroquery import routing  # noqa: E402 — must be after os.environ.setdefault

application = ProtocolTypeRouter({
    'http': django_asgi_app,
    'websocket': AuthMiddlewareStack(
        URLRouter(routing.websocket_urlpatterns)
    ),
})
