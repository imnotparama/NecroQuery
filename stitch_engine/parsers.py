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

class Log_Parser:
    """Parses raw log file text into a list of LogRecord instances.

    Guarantees:
    - Never raises on any input.
    - Returns exactly one LogRecord per non-empty, non-whitespace input line.
    - Lines that do not match the canonical format get severity='UNPARSED'.
    """

    _LOG_PATTERN: re.Pattern = re.compile(
        r'^(?P<timestamp>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))'
        r'\s+'
        r'\[(?P<severity>DEBUG|INFO|WARN|ERROR|FATAL)\]'
        r'\s+'
        r'(?:user_id=(?P<user_id>\S+)\s+)?'
        r'(?P<message>.+)$'
    )

    def parse(self, text: str) -> list[LogRecord]:
        """Parse a multi-line string into LogRecord instances.

        Args:
            text: Raw log file content (may contain any number of lines).

        Returns:
            A list with exactly one LogRecord per non-empty, non-whitespace line.
        """
        records: list[LogRecord] = []
        try:
            for line in text.splitlines():
                if not line.strip():
                    continue  # skip empty / whitespace-only lines
                try:
                    m = self._LOG_PATTERN.match(line)
                    if m:
                        records.append(LogRecord(
                            timestamp=m.group('timestamp'),
                            severity=m.group('severity'),
                            user_id=m.group('user_id'),  # None if group absent
                            message=m.group('message').strip(),
                        ))
                    else:
                        records.append(LogRecord(
                            timestamp=None,
                            severity='UNPARSED',
                            user_id=None,
                            message=line,
                        ))
                except Exception:  # noqa: BLE001 — never propagate per spec
                    records.append(LogRecord(
                        timestamp=None,
                        severity='UNPARSED',
                        user_id=None,
                        message=line,
                    ))
        except Exception:  # noqa: BLE001
            pass
        return records

    def parse_file(self, path: Path) -> tuple[list[LogRecord], Optional[str]]:
        """Read a .log file and parse it into LogRecord instances.

        Args:
            path: Filesystem path to the .log file.

        Returns:
            A tuple of (records, warning_or_none).
            warning_or_none is a non-empty string when no parseable lines
            were found (empty file, all-whitespace file); None otherwise.
        """
        try:
            text = path.read_text(encoding='utf-8', errors='replace')
        except OSError as e:
            return [], f'Error reading file: {e}'

        records = self.parse(text)

        if not records:
            return [], f'Warning: no parseable lines found in {path.name}'

        return records, None


class Pretty_Printer:
    """Formats a list of LogRecord instances back into canonical log-file text.

    The output is designed to be re-parseable by Log_Parser.parse() with
    field-for-field identical results (round-trip fidelity property).
    """

    def format(self, records: list[LogRecord]) -> str:
        """Format LogRecord instances as a newline-joined log file string.

        Args:
            records: List of LogRecord instances to format.

        Returns:
            A string with one line per record, suitable for re-parsing by Log_Parser.
        """
        if not records:
            return ''

        lines: list[str] = []
        for record in records:
            if record.severity == 'UNPARSED':
                # UNPARSED records carry the raw line as message
                lines.append(record.message)
            elif record.user_id is not None:
                lines.append(
                    f'{record.timestamp} [{record.severity}] '
                    f'user_id={record.user_id} {record.message}'
                )
            else:
                lines.append(
                    f'{record.timestamp} [{record.severity}] {record.message}'
                )

        return '\n'.join(lines)
