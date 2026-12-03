"""stitch_engine/nl_translator.py"""
from __future__ import annotations
from dataclasses import dataclass
from typing import Optional
from .connector import SchemaInfo

@dataclass
class TranslationResult:
    sql: Optional[str] = None
    error: Optional[str] = None
    @property
    def success(self) -> bool:
        return self.sql is not None
