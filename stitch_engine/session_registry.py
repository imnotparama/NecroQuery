"""stitch_engine/session_registry.py"""
from __future__ import annotations
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import TYPE_CHECKING
from .connector import DuckDB_Connector

if TYPE_CHECKING:
    from .autopsy import Snapshot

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

_sessions: dict[str, SessionRecord] = {}
