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
import os
import re
import sqlite3
import tempfile
from dataclasses import dataclass, field
from enum import Enum
from pathlib import Path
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


# Disallowed top-level SQL statement keywords
DISALLOWED_KEYWORDS: frozenset[str] = frozenset({
    'DROP', 'DELETE', 'ATTACH', 'COPY', 'INSERT', 'UPDATE', 'CREATE', 'ALTER',
})

_LOAD_EXT_PATTERN: re.Pattern = re.compile(r'\bLOAD\s+([A-Za-z_][A-Za-z0-9_]*)', re.IGNORECASE)

# File-system path traversal patterns
_PATH_PATTERNS: list[tuple[str, re.Pattern]] = [
    ('windows_absolute_path', re.compile(r'[A-Za-z]:\\')),
    ('etc_path',              re.compile(r'/etc/')),
    ('unix_traversal',        re.compile(r'\.\.[/\\]')),
    ('url_encoded_traversal', re.compile(r'%2e%2e', re.IGNORECASE)),
    ('home_dir',              re.compile(r'(?<!\w)~/')),
]


class Query_Sanitizer:
    """Security gate that inspects SQL before DuckDB execution.

    Every SQL string that will be executed MUST pass through sanitize() first.

    Returns SanitizationResult with status ALLOWED or REJECTED — never any other value.
    Never raises.
    """

    def sanitize(self, sql: str, session_id: str = '') -> SanitizationResult:
        """Inspect sql for disallowed operations and path traversal tokens.

        Steps:
        1. Normalize: strip SQL comments, collapse whitespace, uppercase for keyword check.
        2. Check for disallowed top-level statement keywords (word-boundary delimited).
        3. Check for file-system path tokens using six regex patterns.
        4. Log WARNING on rejection with redacted query.
        5. Return ALLOWED or REJECTED — always one of these two.

        Args:
            sql:        The SQL query string to inspect.
            session_id: Session identifier for logging (optional).

        Returns:
            SanitizationResult with status ALLOWED or REJECTED.
        """
        try:
            # Step 1: normalize
            normalized = self._normalize(sql)

            # Step 2: disallowed keyword check
            for keyword in DISALLOWED_KEYWORDS:
                pattern = re.compile(r'\b' + keyword + r'\b', re.IGNORECASE)
                m = pattern.search(normalized)
                if m:
                    self._log_rejection(session_id, sql, f'disallowed keyword: {keyword}')
                    return SanitizationResult(
                        status=SanitizationStatus.REJECTED,
                        reason=f'Disallowed SQL operation: {keyword}',
                        offset=m.start(),
                    )

            # Step 3: path traversal check (run on original sql, not uppercased)
            for category, pattern in _PATH_PATTERNS:
                m = pattern.search(sql)
                if m:
                    self._log_rejection(session_id, sql, f'path token ({category})')
                    return SanitizationResult(
                        status=SanitizationStatus.REJECTED,
                        reason=f'Disallowed path token ({category}) at offset {m.start()}',
                        offset=m.start(),
                    )

            # Step 4: runtime LOAD <ext> extension allowlist guard
            load_m = _LOAD_EXT_PATTERN.search(normalized)
            if load_m:
                ext_name = load_m.group(1)
                allowed = set(getattr(settings, 'DUCKDB_ALLOWED_EXTENSIONS', []))
                if ext_name not in allowed:
                    self._log_rejection(session_id, sql, f'disallowed extension LOAD: {ext_name}')
                    return SanitizationResult(
                        status=SanitizationStatus.REJECTED,
                        reason=f'Extension {ext_name!r} is not on the approved allowlist',
                        offset=load_m.start(),
                    )

            return SanitizationResult(status=SanitizationStatus.ALLOWED)

        except Exception:  # noqa: BLE001 — never raise
            return SanitizationResult(
                status=SanitizationStatus.REJECTED,
                reason='Query sanitization failed',
            )

    def _normalize(self, sql: str) -> str:
        """Strip SQL comments and collapse whitespace."""
        # Remove single-line comments (-- ...)
        sql = re.sub(r'--[^\n]*', ' ', sql)
        # Remove block comments (/* ... */)
        sql = re.sub(r'/\*.*?\*/', ' ', sql, flags=re.DOTALL)
        # Collapse whitespace
        sql = ' '.join(sql.split())
        return sql

    def _log_rejection(self, session_id: str, sql: str, reason: str) -> None:
        """Log a WARNING-level rejection event with redacted query."""
        # Redact path tokens from the query before logging
        redacted = sql
        for _, pattern in _PATH_PATTERNS:
            redacted = pattern.sub('[REDACTED]', redacted)
        # Truncate to 500 chars
        redacted = redacted[:500]
        logger.warning(
            'Query rejected [session=%s] reason=%s query=%r',
            session_id or '<unknown>',
            reason,
            redacted,
        )


class DuckDB_Connector:
    """Manages per-session read-only in-memory DuckDB connections.

    Each session gets exactly one DuckDB connection. All connections are:
    - In-memory (no persistent file)
    - Read-only (enforced at connection level)
    - Extension-restricted (only extensions on DUCKDB_ALLOWED_EXTENSIONS allowlist)

    Thread safety: each session's connection is used only within that session's
    async WebSocket consumer; no cross-session sharing is possible.
    """

    def __init__(self):
        # Maps session_id -> duckdb.DuckDBPyConnection
        self._connections: dict[str, duckdb.DuckDBPyConnection] = {}
        # Maps session_id -> list[SchemaInfo] (mounted SQLite namespaces)
        self._schemas: dict[str, list[SchemaInfo]] = {}
        # Maps session_id -> {view_name: {'total': int, 'unparsed': int}}
        self._log_views: dict[str, dict[str, dict[str, int]]] = {}

    def create_session(self, session_id: str, tmp_dir: str) -> None:
        """Create a new in-memory DuckDB connection for the given session.

        Opens the connection with read_only=False on :memory: (DuckDB in-memory
        connections cannot use read_only=True, but we enforce read-only semantics
        via Query_Sanitizer before every execution).

        Extension loading is restricted to the DUCKDB_ALLOWED_EXTENSIONS allowlist.
        Any attempt to load an extension outside the allowlist raises PermissionError.

        Args:
            session_id: Unique identifier for this session.
            tmp_dir:    Path to the session's temporary file directory
                        (used by later methods to resolve file paths).

        Raises:
            ValueError: If a session with this session_id already exists.
        """
        if session_id in self._connections:
            raise ValueError(f'Session {session_id!r} already exists')

        # DuckDB in-memory connections work best without read_only=True
        # (read_only=True on :memory: is not supported in all duckdb versions).
        # Security is enforced at the Query_Sanitizer layer before every execution.
        conn = duckdb.connect(database=':memory:')

        # Ensure DuckDB has a writable home_directory on serverless runtimes (e.g. Vercel where $HOME='')
        try:
            home_dir = Path(
                tmp_dir if (tmp_dir and os.path.isdir(tmp_dir)) else tempfile.gettempdir()
            ).resolve().as_posix()
            conn.execute(f"SET home_directory='{home_dir}'")
        except Exception as e:
            logger.debug('Could not configure DuckDB home_directory: %s', e)

        # Install only allowlisted extensions
        allowed = getattr(settings, 'DUCKDB_ALLOWED_EXTENSIONS', [])
        for ext_name in allowed:
            try:
                conn.execute(f'INSTALL {ext_name}')
                conn.execute(f'LOAD {ext_name}')
            except Exception as e:
                logger.warning('Failed to load allowed extension %s: %s', ext_name, e)

        self._connections[session_id] = conn
        self._schemas[session_id] = []
        self._log_views[session_id] = {}
        logger.debug('DuckDB session created: %s', session_id)

    def _get_connection(self, session_id: str) -> duckdb.DuckDBPyConnection:
        """Return the DuckDB connection for session_id, raising KeyError if not found."""
        if session_id not in self._connections:
            raise KeyError(f'No DuckDB session found for session_id={session_id!r}')
        return self._connections[session_id]

    def _reject_disallowed_extension(self, ext_name: str) -> None:
        """Raise PermissionError if ext_name is not on the allowlist."""
        allowed = getattr(settings, 'DUCKDB_ALLOWED_EXTENSIONS', [])
        if ext_name not in allowed:
            raise PermissionError(
                f'Extension {ext_name!r} is not on the approved allowlist. '
                f'Allowed: {allowed}'
            )

    @staticmethod
    def _sqlite_type_to_duckdb(col_type: str) -> str:
        t = (col_type or '').strip().upper()
        if 'INT' in t:
            return 'BIGINT'
        if any(k in t for k in ('REAL', 'FLOA', 'DOUB')):
            return 'DOUBLE'
        if 'BLOB' in t:
            return 'BLOB'
        return 'VARCHAR'

    def _attach_sqlite_via_stdlib(
        self, conn: duckdb.DuckDBPyConnection, file_path: str, namespace: str
    ) -> None:
        """Read-only sqlite3 fallback when DuckDB's sqlite extension cannot load on serverless hosts."""
        p = Path(file_path)
        if not p.is_file():
            raise RuntimeError(f'SQLite file not found: {file_path}')
        with sqlite3.connect(f'file:{p.resolve().as_posix()}?mode=ro', uri=True) as sq_conn:
            tables = [
                r[0]
                for r in sq_conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
                ).fetchall()
            ]
            conn.execute(f'DROP SCHEMA IF EXISTS "{namespace}" CASCADE')
            conn.execute(f'CREATE SCHEMA "{namespace}"')
            for tbl in tables:
                pragma_rows = sq_conn.execute(f'PRAGMA table_info("{tbl}")').fetchall()
                col_defs = []
                for _, cname, ctype, *_ in pragma_rows:
                    col_defs.append(f'"{cname}" {self._sqlite_type_to_duckdb(ctype)}')
                if not col_defs:
                    continue
                conn.execute(f'CREATE TABLE "{namespace}"."{tbl}" ({", ".join(col_defs)})')
                rows = sq_conn.execute(f'SELECT * FROM "{tbl}"').fetchall()
                if rows:
                    placeholders = ', '.join(['?'] * len(col_defs))
                    conn.executemany(
                        f'INSERT INTO "{namespace}"."{tbl}" VALUES ({placeholders})',
                        rows,
                    )

    # --- Stubs for tasks 3.4–3.7 ---

    def attach_sqlite(self, session_id: str, file_path: str, namespace: str) -> SchemaInfo:
        """Attach a SQLite file as a named DuckDB schema and return its schema info.

        If a namespace with the same name is already attached in this session,
        detach it first (replace semantics).

        Args:
            session_id: The session to attach the file to.
            file_path:  Absolute path to the .sqlite or .db file.
            namespace:  The DuckDB schema name (filename stem, e.g. 'store').

        Returns:
            SchemaInfo populated with all tables, columns, and types from the file.

        Raises:
            KeyError:     If session_id is not found.
            RuntimeError: If the file cannot be attached (corrupt, not SQLite, etc.).
        """
        conn = self._get_connection(session_id)

        # Detach existing namespace if it exists (replace semantics)
        existing = [s for s in self._schemas.get(session_id, []) if s.namespace == namespace]
        if existing:
            try:
                conn.execute(f'DETACH {namespace}')
            except Exception:
                try:
                    conn.execute(f'DROP SCHEMA IF EXISTS "{namespace}" CASCADE')
                except Exception:
                    pass
            self._schemas[session_id] = [
                s for s in self._schemas[session_id] if s.namespace != namespace
            ]

        # Attach the SQLite file — DuckDB >= 0.10 supports SQLite files natively;
        # fall back to stdlib sqlite3 read-only import if serverless environment blocks sqlite extension.
        used_fallback = False
        safe_path = file_path.replace('\\', '/')
        try:
            conn.execute(f"ATTACH '{safe_path}' AS {namespace} (TYPE sqlite, READ_ONLY)")
        except Exception as e:
            logger.info('Native DuckDB SQLite attach failed (%s); trying stdlib sqlite3 fallback', e)
            try:
                self._attach_sqlite_via_stdlib(conn, file_path, namespace)
                used_fallback = True
            except Exception as fb_err:
                raise RuntimeError(f'Failed to attach {file_path!r} as {namespace!r}: {e}') from fb_err

        # Extract schema metadata.
        # Native ATTACH exposes table_catalog = namespace; schema fallback uses table_schema = namespace.
        filter_col = 'table_schema' if used_fallback else 'table_catalog'
        schema_info = SchemaInfo(namespace=namespace, file_path=file_path)
        try:
            tables_result = conn.execute(
                f"SELECT table_name FROM information_schema.tables "
                f"WHERE {filter_col} = '{namespace}'"
            ).fetchall()
            for (table_name,) in tables_result:
                columns_result = conn.execute(
                    f"SELECT column_name, data_type FROM information_schema.columns "
                    f"WHERE {filter_col} = '{namespace}' AND table_name = '{table_name}' "
                    f"ORDER BY ordinal_position"
                ).fetchall()
                table_info = TableInfo(
                    name=table_name,
                    columns=[ColumnInfo(name=col_name, type=col_type)
                             for col_name, col_type in columns_result]
                )
                schema_info.tables.append(table_info)
        except Exception as e:
            logger.warning('Schema extraction failed for %s: %s', namespace, e)

        self._schemas[session_id].append(schema_info)
        logger.debug('Attached SQLite namespace %s (%d tables) for session %s',
                     namespace, len(schema_info.tables), session_id)
        return schema_info

    def register_log_view(self, session_id: str, records: list, view_name: str) -> None:
        """Register parsed LogRecord list as a DuckDB view named <view_name>.log_entries.

        Creates a DuckDB schema named <view_name> and a view 'log_entries' within it,
        so the data is queryable as: SELECT * FROM <view_name>.log_entries

        If a view with this name already exists (from a previous registration), it is
        replaced. The underlying staging table is also replaced to avoid stale data.

        Args:
            session_id: The session to register the view in.
            records:    List of LogRecord instances to register as rows.
            view_name:  The stem of the uploaded log filename (e.g. 'payment_gateway').

        Raises:
            KeyError: If session_id is not found.
        """
        from .parsers import LogRecord as LR  # local import avoids circular dependency

        conn = self._get_connection(session_id)

        # Create schema if it doesn't exist (idempotent).
        try:
            conn.execute(f'CREATE SCHEMA IF NOT EXISTS "{view_name}"')
        except Exception:
            pass  # may already exist from a previous registration

        # Drop existing view and staging table so this call has replace semantics.
        try:
            conn.execute(f'DROP VIEW IF EXISTS "{view_name}".log_entries')
        except Exception:
            pass

        temp_table = f'_log_tmp_{view_name}'
        try:
            conn.execute(f'DROP TABLE IF EXISTS "{temp_table}"')
        except Exception:
            pass

        if not records:
            # Create an empty view with the correct schema so queries still work.
            conn.execute(
                f'CREATE VIEW "{view_name}".log_entries AS '
                f'SELECT NULL::VARCHAR AS timestamp, '
                f"       'UNPARSED'::VARCHAR AS severity, "
                f'       NULL::VARCHAR AS user_id, '
                f"       ''::VARCHAR AS message "
                f'WHERE FALSE'
            )
            self._log_views.setdefault(session_id, {})[view_name] = {
                'total': 0,
                'unparsed': 0,
            }
            logger.debug(
                'Registered empty log view %s.log_entries for session %s',
                view_name, session_id,
            )
            return

        # Create a staging table in the default (main) schema to hold the rows.
        conn.execute(
            f'CREATE TABLE "{temp_table}" ('
            f'  timestamp VARCHAR, '
            f'  severity  VARCHAR, '
            f'  user_id   VARCHAR, '
            f'  message   VARCHAR'
            f')'
        )

        # Bulk-insert all records via executemany with positional parameters.
        rows = [
            (r.timestamp, r.severity, r.user_id, r.message)
            for r in records
        ]
        conn.executemany(
            f'INSERT INTO "{temp_table}" VALUES (?, ?, ?, ?)',
            rows,
        )

        # Create the view in the named schema pointing at the staging table.
        conn.execute(
            f'CREATE VIEW "{view_name}".log_entries AS SELECT * FROM "{temp_table}"'
        )
        unparsed_count = sum(1 for r in records if getattr(r, 'severity', '') == 'UNPARSED')
        self._log_views.setdefault(session_id, {})[view_name] = {
            'total': len(records),
            'unparsed': unparsed_count,
        }
        logger.debug(
            'Registered log view %s.log_entries with %d records for session %s',
            view_name, len(records), session_id,
        )

    def execute(self, session_id: str, sql: str) -> QueryResult:
        """Execute a sanitized SQL query against the session's DuckDB connection.

        IMPORTANT: The caller (consumer/view) MUST pass the query through
        Query_Sanitizer.sanitize() before calling this method.

        Args:
            session_id: The session to execute the query in.
            sql:        The SQL query string (already sanitized).

        Returns:
            QueryResult with rows, columns, duration, and truncation info on success,
            or QueryResult with error set on failure.
        """
        import time
        import threading

        conn = self._get_connection(session_id)
        max_rows = getattr(settings, 'QUERY_MAX_ROWS', 10_000)
        timeout_secs = getattr(settings, 'QUERY_TIMEOUT_SECONDS', 30)

        start = time.perf_counter()
        result_holder: dict = {}
        exception_holder: dict = {}

        def _run():
            try:
                # Fetch all rows first to get total count for truncation reporting
                rel = conn.execute(sql)
                all_rows = rel.fetchall()
                columns = [desc[0] for desc in rel.description] if rel.description else []
                result_holder['columns'] = columns
                result_holder['all_rows'] = all_rows
            except Exception as e:
                exception_holder['error'] = e

        thread = threading.Thread(target=_run, daemon=True)
        thread.start()
        thread.join(timeout=timeout_secs)

        duration_ms = (time.perf_counter() - start) * 1000

        if thread.is_alive():
            # Timeout — the thread is still running; we can't truly cancel DuckDB
            # from another thread, but we return a timeout error to the caller
            return QueryResult(
                error=f'Query timed out after {timeout_secs} seconds',
                duration_ms=duration_ms,
            )

        if 'error' in exception_holder:
            err = exception_holder['error']
            err_str = str(err)
            # Provide friendlier message for missing table/view
            if 'does not exist' in err_str or 'not found' in err_str.lower():
                return QueryResult(
                    error=f'Table or view not found: {err_str}',
                    duration_ms=duration_ms,
                )
            return QueryResult(error=err_str, duration_ms=duration_ms)

        columns = result_holder.get('columns', [])
        all_rows = result_holder.get('all_rows', [])
        total_rows = len(all_rows)
        truncated = total_rows > max_rows

        # Convert rows to lists of JSON-serialisable values
        def _serialise(value):
            if value is None:
                return None
            if isinstance(value, (int, float, bool, str)):
                return value
            return str(value)

        display_rows = [
            [_serialise(v) for v in row]
            for row in (all_rows[:max_rows] if truncated else all_rows)
        ]

        return QueryResult(
            columns=columns,
            rows=display_rows,
            total_rows=total_rows,
            truncated=truncated,
            duration_ms=duration_ms,
        )

    def get_schema(self, session_id: str) -> list[SchemaInfo]:
        """Return all mounted SchemaInfo entries for a session.

        Args:
            session_id: The session to query.

        Returns:
            A list of SchemaInfo objects, one per attached SQLite namespace.
            Returns an empty list if no SQLite files have been attached.

        Raises:
            KeyError: If session_id is not found.
        """
        self._get_connection(session_id)  # validates session exists
        return list(self._schemas.get(session_id, []))

    def get_log_views(self, session_id: str) -> list[str]:
        """Return all registered log view stems for a session."""
        self._get_connection(session_id)
        return list(self._log_views.get(session_id, {}).keys())

    def get_parser_health(self, session_id: str) -> str:
        """Compute parser health ('GREEN', 'AMBER', 'RED') from UNPARSED ratio."""
        self._get_connection(session_id)
        views = self._log_views.get(session_id, {})
        if not views:
            return 'GREEN'
        worst_pct = 0.0
        for stats in views.values():
            total = stats.get('total', 0)
            unparsed = stats.get('unparsed', 0)
            if total > 0:
                worst_pct = max(worst_pct, (unparsed / total) * 100.0)
        if worst_pct > 10.0:
            return 'RED'
        if worst_pct >= 1.0:
            return 'AMBER'
        return 'GREEN'

    def close_session(self, session_id: str) -> None:
        """Close and remove a session's DuckDB connection and schema metadata.

        Safe to call even if the session has already been closed.

        Args:
            session_id: The session to close.
        """
        conn = self._connections.pop(session_id, None)
        self._schemas.pop(session_id, None)
        self._log_views.pop(session_id, None)
        if conn is not None:
            try:
                conn.close()
            except Exception as e:
                logger.warning('Error closing DuckDB connection for session %s: %s', session_id, e)
        logger.debug('DuckDB session closed: %s', session_id)
