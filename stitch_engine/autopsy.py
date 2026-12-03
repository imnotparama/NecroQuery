"""stitch_engine/autopsy.py"""
from __future__ import annotations
from dataclasses import dataclass, field
from datetime import datetime
from .connector import SchemaInfo

@dataclass
class Snapshot:
    name: str
    timestamp: datetime
    schemas: list[SchemaInfo] = field(default_factory=list)
    log_severity_counts: dict[str, dict[str, int]] = field(default_factory=dict)

@dataclass
class DiffEntry:
    category: str
    item_name: str
    detail: str = ''

@dataclass
class AutopsyDiff:
    snapshot_a_name: str
    snapshot_b_name: str
    added_items: list[DiffEntry] = field(default_factory=list)
    removed_items: list[DiffEntry] = field(default_factory=list)
    changed_items: list[DiffEntry] = field(default_factory=list)
    error_spikes: list[DiffEntry] = field(default_factory=list)
    log_deltas: dict[tuple[str, str], int] = field(default_factory=dict)
