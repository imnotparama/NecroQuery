"""
Django Channels WebSocket URL routing.
"""
from django.urls import path
from stitch_engine import consumers

websocket_urlpatterns = [
    path('ws/session/', consumers.SessionConsumer.as_asgi()),
]
