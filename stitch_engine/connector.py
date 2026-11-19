"""
stitch_engine/connector.py
Owns: DuckDB_Connector class, Query_Sanitizer class, QueryResult dataclass,
      SanitizationResult dataclass, SchemaInfo dataclass.

Responsibilities:
- Create and manage per-session read-only in-memory DuckDB connections.
- Mount SQLite files as namespaced DuckDB views.
- Register parsed LogRecord lists as queryable DuckDB views.
- Sanitize all SQL before execution (disallowed keywords + path traversal).
- Execute sanitized queries with timeout and row-count enforcement.
"""
from __future__ import annotations

import logging
import re
from dataclasses import dataclass, field
from enum import Enum
from typing import Any, Optional

import duckdb
from django.conf import settings

from .parsers import LogRecord

logger = logging.getLogger(__name__)

class SanitizationStatus(Enum):
    """Binary result of Query_Sanitizer.sanitize()."""
    ALLOWED = 'allowed'
    REJECTED = 'rejected'


@dataclass
class SanitizationResult:
    """Result returned by Query_Sanitizer.sanitize().

    Attributes:
        status:  ALLOWED or REJECTED — always one of these two, never any other value.
        reason:  Human-readable rejection reason, or None when status is ALLOWED.
        offset:  Character offset within the query where the offending token was found,
                 or None when status is ALLOWED.
    """
    status: SanitizationStatus
    reason: Optional[str] = None
    offset: Optional[int] = None

    @property
    def is_allowed(self) -> bool:
        return self.status == SanitizationStatus.ALLOWED

    @property
    def is_rejected(self) -> bool:
        return self.status == SanitizationStatus.REJECTED


@dataclass
class ColumnInfo:
    """Metadata for a single column in a SQLite table."""
    name: str
    type: str


@dataclass
class TableInfo:
    """Metadata for a single table in a SQLite namespace."""
    name: str
    columns: list[ColumnInfo] = field(default_factory=list)


@dataclass
class SchemaInfo:
    """Metadata for one mounted SQLite file (one namespace).

    Attributes:
        namespace:  The DuckDB namespace (filename stem, e.g. 'store').
        tables:     All tables extracted from this SQLite file.
        file_path:  Absolute path to the uploaded SQLite file on disk
                    (server-side only — never sent to the browser).
    """
    namespace: str
    tables: list[TableInfo] = field(default_factory=list)
    file_path: str = ''

    def table_names(self) -> list[str]:
        return [t.name for t in self.tables]


@dataclass
class QueryResult:
    """Result of a DuckDB query execution.

    Attributes:
        columns:      Ordered list of column names.
        rows:         List of rows; each row is a list of values aligned with columns.
        total_rows:   Total rows in the full result set (may exceed len(rows) if truncated).
        truncated:    True when the result was capped at QUERY_MAX_ROWS.
        duration_ms:  Query wall-clock time in milliseconds.
        error:        Error message string, or None on success.
    """
    columns: list[str] = field(default_factory=list)
    rows: list[list[Any]] = field(default_factory=list)
    total_rows: int = 0
    truncated: bool = False
    duration_ms: float = 0.0
    error: Optional[str] = None

    @property
    def success(self) -> bool:
        return self.error is None


# TODO: implement Query_Sanitizer, DuckDB_Connector
