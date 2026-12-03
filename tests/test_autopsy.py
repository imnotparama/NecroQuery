"""Unit tests for stitch_engine/autopsy.py (Task 6.5)."""
import sqlite3
import uuid

import pytest

from stitch_engine.autopsy import Autopsy_Tool
from stitch_engine.connector import DuckDB_Connector
from stitch_engine.parsers import LogRecord


def _make_sqlite(path, ddl: str):
    conn = sqlite3.connect(str(path))
    conn.execute(ddl)
    conn.commit()
    conn.close()


@pytest.fixture
def autopsy_env(tmp_path):
    dc = DuckDB_Connector()
    sid = str(uuid.uuid4())
    dc.create_session(sid, str(tmp_path))
    yield dc, sid, Autopsy_Tool()
    dc.close_session(sid)


class TestAutopsyTool:

    def test_invalid_snapshot_name_chars_rejected(self, autopsy_env):
        dc, sid, tool = autopsy_env
        for bad in ['', 'bad name', 'snap/1', 'snap.v1', 'a@b']:
            with pytest.raises(ValueError):
                tool.save_snapshot(sid, bad, dc)

    def test_snapshot_name_over_64_chars_rejected(self, autopsy_env):
        dc, sid, tool = autopsy_env
        with pytest.raises(ValueError):
            tool.save_snapshot(sid, 'a' * 65, dc)

    def test_missing_snapshot_returns_none(self, autopsy_env):
        _, sid, tool = autopsy_env
        assert tool.get_snapshot(sid, 'does_not_exist') is None

    def test_added_and_removed_tables_and_column_type_changes(self, autopsy_env, tmp_path):
        dc, sid, tool = autopsy_env

        db_a = tmp_path / 'a.sqlite'
        _make_sqlite(db_a, 'CREATE TABLE orders (id INTEGER, amount INTEGER)')
        db_extra = tmp_path / 'old.sqlite'
        _make_sqlite(db_extra, 'CREATE TABLE legacy (id INTEGER)')
        dc.attach_sqlite(sid, str(db_a), 'store')
        dc.attach_sqlite(sid, str(db_extra), 'old')
        snap_a = tool.save_snapshot(sid, 'healthy', dc)

        # Mutate: replace store with altered column type + new table, remove old by closing & recreating
        dc2 = DuckDB_Connector()
        sid2 = str(uuid.uuid4())
        dc2.create_session(sid2, str(tmp_path))
        try:
            db_b = tmp_path / 'b.sqlite'
            conn = sqlite3.connect(str(db_b))
            conn.execute('CREATE TABLE orders (id INTEGER, amount TEXT, retry_count INTEGER)')
            conn.execute('CREATE TABLE audit_events (id INTEGER)')
            conn.commit()
            conn.close()
            dc2.attach_sqlite(sid2, str(db_b), 'store')
            snap_b = tool.save_snapshot(sid2, 'crash', dc2)
        finally:
            dc2.close_session(sid2)

        diff = tool.diff(snap_a, snap_b)
        added_labels = [d.label for d in diff.added_tables]
        removed_labels = [d.label for d in diff.removed_tables]
        col_changes = {(d.kind, d.label) for d in diff.column_changes}

        assert 'store.audit_events' in added_labels
        assert 'old.legacy' in removed_labels
        assert ('added_column', 'store.orders.retry_count') in col_changes
        assert ('type_changed', 'store.orders.amount') in col_changes

    def test_error_spike_threshold_strictly_above_10(self, autopsy_env):
        dc, sid, tool = autopsy_env
        recs_a = [LogRecord('2024-10-01T08:00:00Z', 'ERROR', 'u1', 'err')]
        dc.register_log_view(sid, recs_a, 'gateway')
        snap_a = tool.save_snapshot(sid, 'before', dc)

        # +10 delta (total 11) -> NOT a spike
        dc.register_log_view(sid, recs_a * 11, 'gateway')
        snap_b10 = tool.save_snapshot(sid, 'plus10', dc)
        diff10 = tool.diff(snap_a, snap_b10)
        assert len(diff10.error_spikes) == 0
        assert any(d.label == 'gateway.ERROR' for d in diff10.log_deltas)

        # +11 delta (total 12) -> IS a spike
        dc.register_log_view(sid, recs_a * 12, 'gateway')
        snap_b11 = tool.save_snapshot(sid, 'plus11', dc)
        diff11 = tool.diff(snap_a, snap_b11)
        assert len(diff11.error_spikes) == 1
        assert diff11.error_spikes[0].label == 'gateway.ERROR'
        assert diff11.error_spikes[0].is_spike is True
