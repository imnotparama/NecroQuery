"""
stitch_engine/autopsy.py
Owns: Autopsy_Tool class, Snapshot dataclass, DiffEntry dataclass, AutopsyDiff dataclass.

Responsibilities:
- Save named snapshots of session schema metadata and log severity counts.
- Diff two snapshots to produce a structured AutopsyDiff.
- Identify error spikes (severity count delta > +10).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Optional

from .connector import SchemaInfo

# TODO: implement Autopsy_Tool, Snapshot, DiffEntry, AutopsyDiff
