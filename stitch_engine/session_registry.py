"""stitch_engine/session_registry.py"""
from __future__ import annotations

import asyncio
import json
import logging
import secrets
import shutil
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
    # Per-session tracking for Heartbeat_Monitor & serverless rehydration
    query_history: list[float] = field(default_factory=list)
    rows_stitched: int = 0
    error_count: int = 0
    attached_sqlites: list[dict[str, str]] = field(default_factory=list)
    registered_logs: list[dict[str, str]] = field(default_factory=list)
    demo_loaded: bool = False


class SessionRegistry:
    """Process-level singleton that tracks all active sessions."""

    def __init__(self):
        self._sessions: dict[str, SessionRecord] = {}
        self._lock = asyncio.Lock()

    def _upload_root(self) -> Path:
        root = Path(getattr(settings, 'SESSION_UPLOAD_ROOT', Path('session_uploads')))
        root.mkdir(parents=True, exist_ok=True)
        return root

    def _state_file(self, tmp_dir: Path) -> Path:
        return tmp_dir / '.session_state.json'

    def save_state(self, session_id: str) -> None:
        """Persist lightweight session metadata to tmp_dir for serverless continuity."""
        rec = self._sessions.get(session_id)
        if not rec or not rec.tmp_dir.exists():
            return
        try:
            snaps_data = {}
            for name, snap in rec.snapshots.items():
                snaps_data[name] = {
                    'name': snap.name,
                    'created_at': snap.created_at.isoformat(),
                    'schema': snap.schema,
                    'log_counts': snap.log_counts,
                }
            payload = {
                'session_id': rec.session_id,
                'channel_name': rec.channel_name,
                'sqlite_count': rec.sqlite_count,
                'log_count': rec.log_count,
                'query_history': rec.query_history[-60:],
                'rows_stitched': rec.rows_stitched,
                'error_count': rec.error_count,
                'attached_sqlites': rec.attached_sqlites,
                'registered_logs': rec.registered_logs,
                'demo_loaded': rec.demo_loaded,
                'snapshots': snaps_data,
            }
            self._state_file(rec.tmp_dir).write_text(json.dumps(payload), encoding='utf-8')
        except Exception as e:
            logger.debug('Could not persist session state for %s: %s', session_id, e)

    def _rehydrate(self, session_id: str) -> Optional[SessionRecord]:
        """Rehydrate a session from its persisted tmp_dir state if present."""
        root = self._upload_root()
        for candidate in root.iterdir():
            if not candidate.is_dir():
                continue
            sf = self._state_file(candidate)
            if not sf.exists():
                continue
            try:
                data = json.loads(sf.read_text(encoding='utf-8'))
            except Exception:
                continue
            if data.get('session_id') != session_id:
                continue

            connector = DuckDB_Connector()
            connector.create_session(session_id, str(candidate))
            rec = SessionRecord(
                session_id=session_id,
                channel_name=data.get('channel_name', 'http-poll'),
                tmp_dir=candidate,
                connector=connector,
                sqlite_count=data.get('sqlite_count', 0),
                log_count=data.get('log_count', 0),
                query_history=list(data.get('query_history', []))[-60:],
                rows_stitched=data.get('rows_stitched', 0),
                error_count=data.get('error_count', 0),
                attached_sqlites=list(data.get('attached_sqlites', [])),
                registered_logs=list(data.get('registered_logs', [])),
                demo_loaded=bool(data.get('demo_loaded', False)),
            )

            for item in rec.attached_sqlites:
                p = Path(item['path'])
                if p.exists():
                    try:
                        connector.attach_sqlite(session_id, str(p), item['namespace'])
                    except Exception:
                        pass

            if rec.registered_logs:
                from .parsers import Log_Parser
                parser = Log_Parser()
                for item in rec.registered_logs:
                    p = Path(item['path'])
                    if p.exists():
                        recs, _ = parser.parse_file(p)
                        connector.register_log_view(session_id, recs, item['view_name'])

            if data.get('snapshots'):
                from .autopsy import Snapshot
                for sname, sdict in data['snapshots'].items():
                    rec.snapshots[sname] = Snapshot(
                        name=sdict['name'],
                        created_at=datetime.fromisoformat(sdict['created_at']),
                        schema=sdict['schema'],
                        log_counts=sdict['log_counts'],
                    )

            self._sessions[session_id] = rec
            return rec
        return None

    def create(self, channel_name: str, session_id: Optional[str] = None) -> SessionRecord:
        """Create a new session, allocate 128-bit random tmp dir and DuckDB connection."""
        sid = session_id or secrets.token_hex(16)
        upload_root = self._upload_root()
        # Ensure subdirectory has >= 128 bits of cryptographic randomness
        tmp_dir = Path(tempfile.mkdtemp(prefix=f'{secrets.token_hex(16)}_', dir=upload_root))

        connector = DuckDB_Connector()
        connector.create_session(sid, str(tmp_dir))

        record = SessionRecord(
            session_id=sid,
            channel_name=channel_name,
            tmp_dir=tmp_dir,
            connector=connector,
        )
        self._sessions[sid] = record
        self.save_state(sid)
        logger.info('Session created: %s', sid)
        return record

    def get(self, session_id: str) -> Optional[SessionRecord]:
        rec = self._sessions.get(session_id)
        if rec is None and session_id:
            rec = self._rehydrate(session_id)
        return rec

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
