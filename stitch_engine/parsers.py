"""
stitch_engine/parsers.py
Owns: Log_Parser class, Pretty_Printer class, LogRecord dataclass.

Responsibilities:
- Parse raw .log file text into a list of LogRecord instances.
- Format a list of LogRecord instances back into canonical log-file text.
- Never raise on malformed input; always return one LogRecord per non-empty line.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path
from typing import Optional


@dataclass
class LogRecord:
    """A single parsed line from a .log file.

    Fields:
        timestamp: ISO 8601 timestamp string, or None if the line was unparseable.
        severity:  One of DEBUG / INFO / WARN / ERROR / FATAL / UNPARSED.
        user_id:   Extracted user_id value, or None if absent or unparseable.
        message:   Free-text message field, or the raw line text for UNPARSED records.
    """
    timestamp: Optional[str]
    severity: str
    user_id: Optional[str]
    message: str

    def is_parsed(self) -> bool:
        """Return True if this record was successfully parsed (not UNPARSED)."""
        return self.severity != 'UNPARSED'


# Valid severity levels in ascending order of severity
VALID_SEVERITIES: tuple[str, ...] = ('DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL')

# TODO: implement Log_Parser, Pretty_Printer
