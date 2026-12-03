"""
Tests for stitch_engine/connector.py

Property tests:
- P3: Sanitizer always returns a binary result (Task 3.8)
- P4: Disallowed keywords always rejected (Task 3.9)
- P5: Safe queries always allowed (Task 3.10)

Unit tests (Task 3.11):
- DuckDB_Connector integration tests
"""
import os
import sqlite3
import uuid

import pytest
import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'necroquery.settings')
django.setup()

from hypothesis import given, settings, HealthCheck
from hypothesis import strategies as st

from stitch_engine.connector import (
    DuckDB_Connector,
    Query_Sanitizer,
    SanitizationStatus,
    DISALLOWED_KEYWORDS,
)

sanitizer = Query_Sanitizer()


# ---------------------------------------------------------------------------
# P3: sanitizer always returns a binary result (Task 3.8)
# **Validates: Requirements 14.4**
# Feature: necroquery, Property 3: sanitizer binary result
# ---------------------------------------------------------------------------

@given(st.text(max_size=10_000))
@settings(max_examples=100, suppress_health_check=[HealthCheck.too_slow])
def test_p3_sanitizer_always_binary(sql: str):
    """P3: sanitize() always returns ALLOWED or REJECTED, nothing else."""
    result = sanitizer.sanitize(sql)
    assert result.status in (SanitizationStatus.ALLOWED, SanitizationStatus.REJECTED), (
        f"Unexpected status {result.status!r} for input {sql[:80]!r}"
    )


# ---------------------------------------------------------------------------
# P4: disallowed keywords always rejected (Task 3.9)
# **Validates: Requirements 4.2, 14.5**
# Feature: necroquery, Property 4: 100% rejection of disallowed queries
# ---------------------------------------------------------------------------

@given(keyword=st.sampled_from(sorted(DISALLOWED_KEYWORDS)))
@settings(max_examples=100, suppress_health_check=[HealthCheck.too_slow])
def test_p4_disallowed_keyword_always_rejected(keyword: str):
    """P4: any SQL containing a disallowed keyword as a word-boundary token is REJECTED."""
    sql = f"{keyword} TABLE test_table"
    result = sanitizer.sanitize(sql)
    assert result.status == SanitizationStatus.REJECTED, (
        f"Expected REJECTED for keyword '{keyword}', got {result.status}"
    )


@given(keyword=st.sampled_from(sorted(DISALLOWED_KEYWORDS)))
@settings(max_examples=50, suppress_health_check=[HealthCheck.too_slow])
def test_p4_lowercase_disallowed_keyword_rejected(keyword: str):
    """P4 variant: lowercase disallowed keywords are also rejected (case-insensitive)."""
    sql = f"{keyword.lower()} TABLE test_table"
    result = sanitizer.sanitize(sql)
    assert result.status == SanitizationStatus.REJECTED, (
        f"Expected REJECTED for lowercase keyword '{keyword.lower()}', got {result.status}"
    )


# ---------------------------------------------------------------------------
# P5: safe queries always allowed (Task 3.10)
# **Validates: Requirements 14.6**
# Feature: necroquery, Property 5: no false positives on clean queries
# ---------------------------------------------------------------------------

_SAFE_ID = st.text(
    alphabet='abcdefghijklmnopqrstuvwxyz_',
    min_size=1, max_size=20,
).filter(lambda s: s[0].isalpha())


@given(table=_SAFE_ID, col=_SAFE_ID)
@settings(max_examples=100, suppress_health_check=[HealthCheck.too_slow])
def test_p5_safe_select_always_allowed(table: str, col: str):
    """P5: SELECT <col> FROM <table> with safe identifiers is always ALLOWED."""
    sql = f"SELECT {col} FROM {table}"
    result = sanitizer.sanitize(sql)
    assert result.status == SanitizationStatus.ALLOWED, (
        f"False positive: '{sql}' was REJECTED — reason: {result.reason!r}"
    )


@given(table=_SAFE_ID, col=_SAFE_ID)
@settings(max_examples=50, suppress_health_check=[HealthCheck.too_slow])
def test_p5_select_with_where_always_allowed(table: str, col: str):
    """P5 variant: SELECT with a simple WHERE clause is also ALLOWED."""
    sql = f"SELECT {col} FROM {table} WHERE {col} IS NOT NULL"
    result = sanitizer.sanitize(sql)
    assert result.status == SanitizationStatus.ALLOWED, (
        f"False positive: '{sql}' was REJECTED — reason: {result.reason!r}"
    )


# ---------------------------------------------------------------------------
# Unit tests — DuckDB_Connector (Task 3.11)
# ---------------------------------------------------------------------------

def _make_sqlite(path, table_name: str, rows: int = 1):
    """Helper: create a minimal SQLite file with one table and <rows> rows."""
    conn = sqlite3.connect(str(path))
    conn.execute(f"CREATE TABLE {table_name} (id INTEGER, name TEXT)")
    for i in range(1, rows + 1):
        conn.execute(f"INSERT INTO {table_name} VALUES ({i}, 'item{i}')")
    conn.commit()
    conn.close()


@pytest.fixture
def dc_session(tmp_path):
    """Fixture: a DuckDB_Connector with one open session."""
    dc = DuckDB_Connector()
    sid = str(uuid.uuid4())
    dc.create_session(sid, str(tmp_path))
    yield dc, sid
    dc.close_session(sid)


class TestDuckDBConnector:

    def test_two_sqlite_files_use_distinct_namespaces(self, dc_session, tmp_path):
        """Two SQLite files attached under different namespaces are independently queryable."""
        dc, sid = dc_session
        db1 = tmp_path / "store.sqlite"
        db2 = tmp_path / "audit.sqlite"
        _make_sqlite(db1, "products")
        _make_sqlite(db2, "events")

        dc.attach_sqlite(sid, str(db1), "store")
        dc.attach_sqlite(sid, str(db2), "audit")

        r1 = dc.execute(sid, "SELECT * FROM store.products")
        r2 = dc.execute(sid, "SELECT * FROM audit.events")

        assert r1.success, f"store.products query failed: {r1.error}"
        assert len(r1.rows) == 1
        assert r2.success, f"audit.events query failed: {r2.error}"
        assert len(r2.rows) == 1

    def test_reattach_same_namespace_replaces_previous(self, dc_session, tmp_path):
        """Re-attaching under the same namespace name drops the old one (replace semantics)."""
        dc, sid = dc_session
        db1 = tmp_path / "store.sqlite"
        db2 = tmp_path / "store2.sqlite"
        _make_sqlite(db1, "v1")
        _make_sqlite(db2, "v2")

        dc.attach_sqlite(sid, str(db1), "store")
        dc.attach_sqlite(sid, str(db2), "store")

        schemas = dc.get_schema(sid)
        store_schemas = [s for s in schemas if s.namespace == "store"]
        # Only one schema entry should exist for the namespace
        assert len(store_schemas) == 1
        # It should reflect the second file (v2 table, not v1)
        assert store_schemas[0].table_names() == ["v2"]

    def test_result_truncated_at_query_max_rows(self, dc_session):
        """Result sets larger than QUERY_MAX_ROWS are truncated to exactly that many rows."""
        dc, sid = dc_session
        conn = dc._get_connection(sid)
        conn.execute("CREATE TABLE big AS SELECT i FROM range(10001) t(i)")

        result = dc.execute(sid, "SELECT i FROM big")

        assert result.success, f"Query failed: {result.error}"
        assert result.truncated is True, "Result should be truncated"
        assert len(result.rows) == 10_000
        assert result.total_rows == 10_001

    def test_nonexistent_table_returns_descriptive_error(self, dc_session):
        """Querying a table that doesn't exist returns a QueryResult with a non-empty error."""
        dc, sid = dc_session
        result = dc.execute(sid, "SELECT * FROM no_such_table_xyz_abc")
        assert not result.success
        assert result.error is not None
        assert len(result.error) > 0

    def test_non_allowlisted_extension_raises_permission_error(self, dc_session):
        """Attempting to load an extension not on the allowlist raises PermissionError."""
        dc, sid = dc_session
        with pytest.raises(PermissionError):
            dc._reject_disallowed_extension("httpfs")

    def test_close_session_removes_connection_and_schema(self, tmp_path):
        """close_session() removes the session from both internal dicts."""
        dc = DuckDB_Connector()
        sid = str(uuid.uuid4())
        dc.create_session(sid, str(tmp_path))
        dc.close_session(sid)
        assert sid not in dc._connections
        assert sid not in dc._schemas

    def test_close_session_is_idempotent(self, tmp_path):
        """Calling close_session() twice on the same session does not raise."""
        dc = DuckDB_Connector()
        sid = str(uuid.uuid4())
        dc.create_session(sid, str(tmp_path))
        dc.close_session(sid)
        dc.close_session(sid)  # second call must not raise

    def test_duplicate_session_creation_raises_value_error(self, tmp_path):
        """Creating two sessions with the same ID raises ValueError."""
        dc = DuckDB_Connector()
        sid = str(uuid.uuid4())
        dc.create_session(sid, str(tmp_path))
        try:
            with pytest.raises(ValueError):
                dc.create_session(sid, str(tmp_path))
        finally:
            dc.close_session(sid)

    def test_get_schema_returns_empty_list_before_any_attach(self, dc_session):
        """get_schema() returns [] when no SQLite files have been attached."""
        dc, sid = dc_session
        assert dc.get_schema(sid) == []

    def test_get_schema_reflects_attached_files(self, dc_session, tmp_path):
        """get_schema() returns one SchemaInfo per attached SQLite file."""
        dc, sid = dc_session
        db = tmp_path / "data.sqlite"
        _make_sqlite(db, "records")
        dc.attach_sqlite(sid, str(db), "data")
        schemas = dc.get_schema(sid)
        assert len(schemas) == 1
        assert schemas[0].namespace == "data"
        assert "records" in schemas[0].table_names()


# ---------------------------------------------------------------------------
# Security & Architecture tests (Tasks 19.4 & 20.3–20.4)
# ---------------------------------------------------------------------------

class TestSecurityAndArchitecture:

    @pytest.mark.parametrize("payload", [
        "SELECT * FROM read_csv('C:\\Windows\\win.ini')",
        "SELECT * FROM read_csv('/etc/passwd')",
        "SELECT * FROM read_csv('../../secret.csv')",
        "SELECT * FROM read_csv('..\\..\\secret.csv')",
        "SELECT * FROM read_csv('%2e%2e/secret.csv')",
        "SELECT * FROM read_csv('~/secret.csv')",
    ])
    def test_all_six_path_traversal_patterns_rejected_and_redacted(self, payload, caplog):
        with caplog.at_level("WARNING", logger="stitch_engine.connector"):
            res = sanitizer.sanitize(payload, session_id="sec-test")
        assert res.status == SanitizationStatus.REJECTED
        assert res.offset is not None
        assert "[REDACTED]" in caplog.text

    def test_runtime_load_non_allowlisted_extension_rejected(self):
        res = sanitizer.sanitize("LOAD httpfs", session_id="sec-test")
        assert res.status == SanitizationStatus.REJECTED
        assert "httpfs" in (res.reason or "")

    def test_no_circular_imports_across_stitch_engine_modules(self):
        import importlib
        for mod in [
            "stitch_engine.parsers",
            "stitch_engine.connector",
            "stitch_engine.nl_translator",
            "stitch_engine.autopsy",
        ]:
            importlib.import_module(mod)

    def test_frontend_has_no_external_cdns(self):
        from pathlib import Path
        frontend_dir = Path(__file__).resolve().parent.parent / "frontend"
        for p in frontend_dir.rglob("*"):
            if p.is_file() and p.suffix in (".html", ".css", ".js"):
                txt = p.read_text(encoding="utf-8")
                assert "https://" not in txt, f"External URL found in {p}"
                assert "http://" not in txt, f"External URL found in {p}"

