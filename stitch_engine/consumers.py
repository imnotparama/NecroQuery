"""
stitch_engine/consumers.py
Owns: SessionConsumer (Django Channels WebSocket consumer).

Responsibilities:
- Accept WebSocket connections and allocate a Session via SessionRegistry.
- Terminate the Session on disconnect.
- Dispatch incoming message types to the appropriate stitch_engine handlers.
- Push query results, heartbeat metrics, schema updates, and errors back to the client.
"""
from __future__ import annotations

import json
import logging

from channels.generic.websocket import AsyncWebsocketConsumer

from .session_registry import SessionRegistry

logger = logging.getLogger(__name__)

# TODO: implement SessionConsumer


class SessionConsumer(AsyncWebsocketConsumer):
    """Placeholder — full implementation in Task 9."""

    async def connect(self):
        await self.accept()

    async def disconnect(self, code):
        pass

    async def receive(self, text_data=None, bytes_data=None):
        pass
