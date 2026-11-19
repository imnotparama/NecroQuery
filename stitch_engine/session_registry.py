"""
stitch_engine/session_registry.py
Owns: SessionRegistry singleton, SessionRecord dataclass.

Responsibilities:
- Create, retrieve, touch, and terminate sessions.
- Each session owns a DuckDB connection, a tmp directory, and a snapshots dict.
- Background asyncio sweep terminates sessions inactive for >= 30 minutes.
- Termination deletes the tmp directory within 5 seconds.
"""
from __future__ import annotations

import asyncio
import shutil
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from django.conf import settings

from .connector import DuckDB_Connector

# TODO: implement SessionRegistry, SessionRecord
