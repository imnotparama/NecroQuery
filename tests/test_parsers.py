"""
Tests for stitch_engine/parsers.py

Property tests:
- P1: Log_Parser line-count invariant (Task 2.5)
- P2: Log round-trip fidelity (Task 2.6)

Unit tests (Task 2.7):
- Edge cases for Log_Parser and Pretty_Printer
"""
import pytest
from hypothesis import given, settings, HealthCheck
from hypothesis import strategies as st
from hypothesis.strategies import composite

from stitch_engine.parsers import Log_Parser, Pretty_Printer, LogRecord, VALID_SEVERITIES

parser = Log_Parser()
printer = Pretty_Printer()


# ---------------------------------------------------------------------------
# Hypothesis strategies
# ---------------------------------------------------------------------------

@composite
def log_record_strategy(draw) -> LogRecord:
    """Generate a valid (parseable) LogRecord with a known-good timestamp."""
    timestamp = '2024-01-15T12:34:56Z'
    severity = draw(st.sampled_from(list(VALID_SEVERITIES)))
    user_id = draw(st.one_of(
        st.none(),
        st.text(
            alphabet=st.characters(whitelist_categories=('Lu', 'Ll', 'Nd')),
            min_size=1, max_size=20,
        ),
    ))
    # Messages must be non-empty, single-line, and strip-safe so the round-trip
    # (format → parse) can reconstruct them exactly.
    message = draw(
        st.text(
            alphabet=st.characters(
                whitelist_categories=('Lu', 'Ll', 'Nd', 'Zs', 'Po', 'Pd'),
            ),
            min_size=1, max_size=200,
        )
        .map(str.strip)
        .filter(lambda s: len(s) > 0 and '\n' not in s)
    )
    return LogRecord(timestamp=timestamp, severity=severity, user_id=user_id, message=message)


# ---------------------------------------------------------------------------
# P1: line-count invariant (Task 2.5)
# **Validates: Requirements 14.2**
# Feature: necroquery, Property 1: log parse line count invariant
# ---------------------------------------------------------------------------

@given(st.text(min_size=1, max_size=10_000).filter(lambda s: s.strip()))
@settings(max_examples=100, suppress_health_check=[HealthCheck.too_slow])
def test_p1_one_record_per_line(text: str):
    """P1: parse() returns exactly one LogRecord per non-empty input line."""
    non_empty_lines = [l for l in text.splitlines() if l.strip()]
    records = parser.parse(text)
    assert len(records) == len(non_empty_lines), (
        f"Expected {len(non_empty_lines)} records for {len(non_empty_lines)} "
        f"non-empty lines, got {len(records)}"
    )


# ---------------------------------------------------------------------------
# P2: round-trip fidelity (Task 2.6)
# **Validates: Requirements 3.7, 14.3**
# Feature: necroquery, Property 2: log round-trip fidelity
# ---------------------------------------------------------------------------

@given(st.lists(log_record_strategy(), min_size=0, max_size=50))
@settings(max_examples=100, suppress_health_check=[HealthCheck.too_slow])
def test_p2_round_trip_fidelity(records: list):
    """P2: parse(format(records)) reproduces the same records field-for-field."""
    if not records:
        assert parser.parse(printer.format(records)) == []
        return

    formatted = printer.format(records)
    reparsed = parser.parse(formatted)

    assert len(reparsed) == len(records), (
        f"Round-trip produced {len(reparsed)} records, expected {len(records)}"
    )
    for i, (orig, rep) in enumerate(zip(records, reparsed)):
        assert orig.timestamp == rep.timestamp, f"Row {i}: timestamp mismatch"
        assert orig.severity == rep.severity, f"Row {i}: severity mismatch"
        assert orig.user_id == rep.user_id, f"Row {i}: user_id mismatch"
        assert orig.message == rep.message, f"Row {i}: message mismatch"


# ---------------------------------------------------------------------------
# Unit tests — Task 2.7
# ---------------------------------------------------------------------------

class TestLogParserEdgeCases:

    def test_empty_file_returns_empty_list_with_warning(self, tmp_path):
        """Empty file → empty list + non-None warning."""
        p = tmp_path / "empty.log"
        p.write_text("")
        records, warning = parser.parse_file(p)
        assert records == []
        assert warning is not None
        assert len(warning) > 0

    def test_whitespace_only_file_returns_empty_list_with_warning(self, tmp_path):
        """Whitespace-only file → empty list + non-None warning."""
        p = tmp_path / "ws.log"
        p.write_text("   \n\n\t\n")
        records, warning = parser.parse_file(p)
        assert records == []
        assert warning is not None

    def test_all_five_valid_severities_parse_correctly(self):
        """All five severity levels produce a LogRecord with the correct severity field."""
        for sev in VALID_SEVERITIES:
            records = parser.parse(f"2024-01-15T12:34:56Z [{sev}] test message")
            assert len(records) == 1, f"Expected 1 record for severity {sev}"
            assert records[0].severity == sev

    def test_unparsed_record_carries_raw_line_as_message(self):
        """Lines that don't match the format → severity='UNPARSED', message=raw line."""
        raw = "this is not a valid log line"
        records = parser.parse(raw)
        assert len(records) == 1
        assert records[0].severity == "UNPARSED"
        assert records[0].message == raw
        assert records[0].timestamp is None
        assert records[0].user_id is None

    def test_user_id_is_none_when_field_absent(self):
        """Log lines without a user_id= token → LogRecord.user_id is None."""
        records = parser.parse("2024-01-15T12:34:56Z [INFO] server started")
        assert len(records) == 1
        assert records[0].user_id is None

    def test_user_id_extracted_when_present(self):
        """Log lines with user_id=<val> → user_id field populated, stripped from message."""
        records = parser.parse("2024-01-15T12:34:56Z [ERROR] user_id=42 checkout failed")
        assert len(records) == 1
        assert records[0].user_id == "42"
        assert records[0].message == "checkout failed"

    def test_multiple_lines_produce_multiple_records(self):
        """Two non-empty lines → two records."""
        text = "2024-01-15T12:34:56Z [DEBUG] msg1\n2024-01-15T12:34:57Z [WARN] msg2"
        assert len(parser.parse(text)) == 2

    def test_blank_lines_are_skipped(self):
        """Blank lines between valid log lines are not counted as records."""
        text = "2024-01-15T12:34:56Z [INFO] a\n\n\n2024-01-15T12:34:57Z [INFO] b"
        assert len(parser.parse(text)) == 2

    def test_parse_never_raises_on_arbitrary_input(self):
        """parse() must never raise on any string input."""
        for bad in ["", "\x00", "\xff" * 100, "☃" * 1000, "SELECT * FROM foo"]:
            try:
                parser.parse(bad)
            except Exception as exc:
                pytest.fail(f"parse() raised on {bad!r}: {exc}")

    def test_parse_file_missing_file_returns_error(self, tmp_path):
        """parse_file on a non-existent path returns an error string."""
        records, warning = parser.parse_file(tmp_path / "nonexistent.log")
        assert records == []
        assert warning is not None


class TestPrettyPrinter:

    def test_empty_list_returns_empty_string(self):
        """format([]) → ''."""
        assert printer.format([]) == ""

    def test_format_with_user_id(self):
        """Record with user_id → 'timestamp [SEVERITY] user_id=<val> message'."""
        r = LogRecord("2024-01-15T12:34:56Z", "ERROR", "42", "checkout failed")
        assert printer.format([r]) == "2024-01-15T12:34:56Z [ERROR] user_id=42 checkout failed"

    def test_format_without_user_id(self):
        """Record without user_id → 'timestamp [SEVERITY] message'."""
        r = LogRecord("2024-01-15T12:34:56Z", "INFO", None, "server started")
        assert printer.format([r]) == "2024-01-15T12:34:56Z [INFO] server started"

    def test_format_unparsed_emits_raw_message(self):
        """UNPARSED record → just the raw message, no timestamp/severity wrapper."""
        r = LogRecord(None, "UNPARSED", None, "raw garbage line")
        assert printer.format([r]) == "raw garbage line"

    def test_format_multiple_records_joined_by_newline(self):
        """Multiple records are joined with a single newline."""
        r1 = LogRecord("2024-01-15T12:34:56Z", "INFO", None, "first")
        r2 = LogRecord("2024-01-15T12:34:57Z", "WARN", None, "second")
        result = printer.format([r1, r2])
        lines = result.splitlines()
        assert len(lines) == 2
        assert "first" in lines[0]
        assert "second" in lines[1]
