"""stitch_engine/autopsy.py"""
from __future__ import annotations

import logging
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Optional

from .connector import DuckDB_Connector, SchemaInfo

logger = logging.getLogger(__name__)


@dataclass
class Snapshot:
    name: str
    created_at: datetime
    schema: dict
    log_counts: dict


@dataclass
class DiffEntry:
    kind: str
    label: str
    detail: Optional[str] = None
    is_spike: bool = False


@dataclass
class AutopsyDiff:
    error_spikes: list[DiffEntry] = field(default_factory=list)
    added_tables: list[DiffEntry] = field(default_factory=list)
    removed_tables: list[DiffEntry] = field(default_factory=list)
    column_changes: list[DiffEntry] = field(default_factory=list)
    log_deltas: list[DiffEntry] = field(default_factory=list)


NAME_PATTERN = re.compile(r'^[A-Za-z0-9_-]{1,64}$')


class Autopsy_Tool:
    def __init__(self):
        self._store: dict[str, dict[str, Snapshot]] = {}

    def save_snapshot(self, session_id: str, name: str, connector: DuckDB_Connector) -> Snapshot:
        if not NAME_PATTERN.match(name):
            raise ValueError(f'Invalid snapshot name: {name!r}')

        schemas = connector.get_schema(session_id)
        schema_dict = {}
        for si in schemas:
            schema_dict[si.namespace] = {
                t.name: [(c.name, c.type) for c in t.columns]
                for t in si.tables
            }

        log_counts: dict[str, dict[str, int]] = {}
        try:
            conn = connector._connections.get(session_id)
            if conn:
                schemas_result = conn.execute("SELECT schema_name FROM information_schema.schemata").fetchall()
                for (schema_name,) in schemas_result:
                    if schema_name in ('main', 'information_schema', 'pg_catalog'):
                        continue
                    if schema_name not in schema_dict:
                        try:
                            rows = conn.execute(
                                f'SELECT severity, COUNT(*) FROM "{schema_name}".log_entries GROUP BY severity'
                            ).fetchall()
                            log_counts[schema_name] = {row[0]: row[1] for row in rows}
                        except Exception:
                            pass
        except Exception:
            pass

        snap = Snapshot(name=name, created_at=datetime.now(timezone.utc),
                        schema=schema_dict, log_counts=log_counts)
        if session_id not in self._store:
            self._store[session_id] = {}
        self._store[session_id][name] = snap
        return snap

    def get_snapshot(self, session_id: str, name: str) -> Optional[Snapshot]:
        return self._store.get(session_id, {}).get(name)

    def diff(self, snapshot_a: Snapshot, snapshot_b: Snapshot) -> AutopsyDiff:
        result = AutopsyDiff()
        all_ns = set(snapshot_a.schema) | set(snapshot_b.schema)
        for ns in all_ns:
            tables_a = snapshot_a.schema.get(ns, {})
            tables_b = snapshot_b.schema.get(ns, {})
            all_tables = set(tables_a) | set(tables_b)
            for table in all_tables:
                if table not in tables_a:
                    result.added_tables.append(DiffEntry(kind='added_table', label=f'{ns}.{table}'))
                elif table not in tables_b:
                    result.removed_tables.append(DiffEntry(kind='removed_table', label=f'{ns}.{table}'))
                else:
                    cols_a = {c[0]: c[1] for c in tables_a[table]}
                    cols_b = {c[0]: c[1] for c in tables_b[table]}
                    for col in set(cols_a) | set(cols_b):
                        if col not in cols_a:
                            result.column_changes.append(DiffEntry(kind='added_column', label=f'{ns}.{table}.{col}'))
                        elif col not in cols_b:
                            result.column_changes.append(DiffEntry(kind='removed_column', label=f'{ns}.{table}.{col}'))
                        elif cols_a[col] != cols_b[col]:
                            result.column_changes.append(DiffEntry(kind='type_changed', label=f'{ns}.{table}.{col}', detail=f'{cols_a[col]} \u2192 {cols_b[col]}'))

        all_views = set(snapshot_a.log_counts) | set(snapshot_b.log_counts)
        for view in all_views:
            severities = set(snapshot_a.log_counts.get(view, {})) | set(snapshot_b.log_counts.get(view, {}))
            for sev in severities:
                cnt_a = snapshot_a.log_counts.get(view, {}).get(sev, 0)
                cnt_b = snapshot_b.log_counts.get(view, {}).get(sev, 0)
                delta = cnt_b - cnt_a
                if delta != 0:
                    is_spike = sev in ('ERROR', 'FATAL') and delta > 10
                    entry = DiffEntry(kind='log_delta', label=f'{view}.{sev}',
                                     detail=f'{cnt_a} \u2192 {cnt_b} (\u0394{delta:+d})', is_spike=is_spike)
                    if is_spike:
                        result.error_spikes.append(entry)
                    else:
                        result.log_deltas.append(entry)
        return result


autopsy_tool = Autopsy_Tool()
