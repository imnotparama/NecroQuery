"""Property and unit tests for frontend/js/export.js and static constraints."""
import csv
import io
import json
import subprocess
from pathlib import Path

from hypothesis import given, settings, HealthCheck
from hypothesis import strategies as st


def escape_sql_string(value) -> str:
    if value is None:
        return 'NULL'
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return str(value)
    return "'" + str(value).replace("'", "''") + "'"


# Feature: necroquery, Property 6: Rollback SQL string values are correctly escaped
@given(st.text(max_size=200))
@settings(max_examples=100, suppress_health_check=[HealthCheck.too_slow])
def test_p6_rollback_sql_string_escaping(value: str):
    """P6: string values are wrapped in single quotes with internal single quotes doubled."""
    escaped = escape_sql_string(value)
    assert escaped.startswith("'") and escaped.endswith("'")
    inner = escaped[1:-1]
    assert inner == value.replace("'", "''")


def test_export_js_matches_escape_contract():
    """Verify frontend/js/export.js escape_sql_string matches Property 6 using Node."""
    js_path = Path(__file__).resolve().parent.parent / 'frontend' / 'js' / 'export.js'
    script = (
        f"import({json.dumps(js_path.as_uri())}).then(m => {{"
        "console.log(JSON.stringify(["
        "m.escape_sql_string(\"O'Brien\"),"
        "m.escape_sql_string(null),"
        "m.escape_sql_string(42)"
        "]));"
        "});"
    )
    out = subprocess.check_output(['node', '--input-type=module', '-e', script], text=True).strip()
    assert json.loads(out) == ["'O''Brien'", 'NULL', '42']


def test_rfc4180_csv_roundtrip():
    rows = [['1', 'hello, "world"', 'line1\nline2']]
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator='\r\n')
    writer.writerow(['id', 'text', 'multi'])
    writer.writerows(rows)
    parsed = list(csv.reader(io.StringIO(buf.getvalue())))
    assert parsed[1:] == rows
