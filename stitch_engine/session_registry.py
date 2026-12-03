"""stitch_engine/session_registry.py"""
from __future__ import annotations

import asyncio
import logging
import secrets
import tempfile
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional, TYPE_CHECKING

from django.conf import settings
from .connector import DuckDB_Connector

if TYPE_CHECKING:
    from .autopsy import Snapshot

logger = logging.getLogger(__name__)


@dataclass
class SessionRecord:
    session_id: str
    channel_name: str
    tmp_dir: Path
    connector: DuckDB_Connector
    snapshots: dict[str, 'Snapshot'] = field(default_factory=dict)
    sqlite_count: int = 0
    log_count: int = 0
    last_active: datetime = field(default_factory=lambda: datetime.now(timezone.utc))


class SessionRegistry:
    """Process-level singleton that tracks all active sessions."""

    def __init__(self):
        self._sessions: dict[str, SessionRecord] = {}
        self._lock = asyncio.Lock()

    def create(self, channel_name: str) -> SessionRecord:
        """Create a new session, allocate tmp dir and DuckDB connection."""
        session_id = secrets.token_hex(16)
        upload_root = getattr(settings, 'SESSION_UPLOAD_ROOT', Path('session_uploads'))
        Path(upload_root).mkdir(parents=True, exist_ok=True)
        tmp_dir = Path(tempfile.mkdtemp(dir=upload_root))

        connector = DuckDB_Connector()
        connector.create_session(session_id, str(tmp_dir))

        record = SessionRecord(
            session_id=session_id,
            channel_name=channel_name,
            tmp_dir=tmp_dir,
            connector=connector,
        )
        self._sessions[session_id] = record
        logger.info('Session created: %s', session_id)
        return record

    def get(self, session_id: str) -> Optional[SessionRecord]:
        return self._sessions.get(session_id)

    def touch(self, session_id: str) -> None:
        rec = self._sessions.get(session_id)
        if rec:
            rec.last_active = datetime.now(timezone.utc)

    def terminate(self, session_id: str) -> None:
        rec = self._sessions.pop(session_id, None)
        if rec is None:
            return
        try:
            rec.connector.close_session(session_id)
        except Exception:
            pass
        try:
            import shutil
            shutil.rmtree(rec.tmp_dir, ignore_errors=True)
        except Exception:
            pass
        logger.info('Session terminated: %s', session_id)

    def sweep(self) -> None:
        """Remove sessions inactive for >= SESSION_TIMEOUT_SECONDS."""
        timeout = getattr(settings, 'SESSION_TIMEOUT_SECONDS', 1800)
        now = datetime.now(timezone.utc)
        stale = [
            sid for sid, rec in self._sessions.items()
            if (now - rec.last_active).total_seconds() >= timeout
        ]
        for sid in stale:
            logger.info('Sweeping stale session: %s', sid)
            self.terminate(sid)


# Process-level singleton
registry = SessionRegistry()
