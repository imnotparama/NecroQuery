# Design Document

## Overview

NecroQuery is a full-stack web application that acts as a "data time-machine": it stitches together SQLite relational databases and unstructured Unix server log files so a developer can query both sources simultaneously using standard SQL or plain English. The application targets developers debugging production incidents who need to correlate database state with raw log evidence without switching tools.

The system is composed of four distinct layers:

1. **Django ASGI backend** — serves HTTP REST endpoints, WebSocket connections via Django Channels, and an MCP-compatible HTTP bridge. All cross-source SQL execution runs inside an in-process DuckDB instance per session.
2. **`stitch_engine/` application module** — the core business logic layer containing the five named components: `Log_Parser`, `Pretty_Printer`, `DuckDB_Connector`, `Query_Sanitizer`, `NL_Translator`, and `Autopsy_Tool`.
3. **Vanilla JavaScript / HTML5 frontend** — a Win95/CRT-themed windowing UI with no external JavaScript or CSS framework dependencies.
4. **Demo Mode fixture** — a pre-bundled SQLite file and log file representing an e-commerce checkout crash scenario, loaded on demand.

The design prioritises isolation (each WebSocket connection owns exactly one DuckDB connection and one temporary file directory), read-only enforcement (DuckDB connections are opened with `read_only=True` and a minimal approved-extension list), and observability (a live Heartbeat_Monitor pushes metrics over the same WebSocket channel used for query results).

---

## Architecture

### High-Level Deployment Topology

```mermaid
graph TD
    Browser["Browser (Vanilla JS / HTML5)"]
    ASGI["Django ASGI (Uvicorn / Daphne)"]
    HTTP["HTTP Views (REST + MCP)"]
    WS["WebSocket Consumer (Django Channels)"]
    SE["stitch_engine/"]
    DDB["DuckDB (in-process, per-session)"]
    TmpFS["Tmp Directory (per-session, 128-bit random)"]
    Redis["Redis (Channel Layer)"]
    NL["NL_Translator (LLM API call)"]

    Browser -- "HTTP REST / MCP" --> ASGI
    Browser -- "WS ws://..." --> ASGI
    ASGI --> HTTP
    ASGI --> WS
    WS --> Redis
    HTTP --> SE
    WS --> SE
    SE --> DDB
    SE --> TmpFS
    SE --> NL
```

### Request Flow — Query Execution

```mermaid
sequenceDiagram
    participant B as Browser
    participant WS as SessionConsumer
    participant QS as Query_Sanitizer
    participant DC as DuckDB_Connector
    participant HM as Heartbeat_Monitor

    B->>WS: {"type": "query", "sql": "SELECT ..."}
    WS->>QS: sanitize(sql)
    alt rejected
        QS-->>WS: SanitizationResult(rejected, reason)
        WS-->>B: {"type": "error", "message": "..."}
    else allowed
        QS-->>WS: SanitizationResult(allowed)
        WS->>DC: execute(sql, session_id)
        DC-->>WS: QueryResult(rows, columns, duration_ms)
        WS->>HM: record_query(duration_ms, row_count)
        HM-->>WS: HeartbeatUpdate(metrics)
        WS-->>B: {"type": "result", "rows": [...], "columns": [...]}
        WS-->>B: {"type": "heartbeat", "metrics": {...}}
    end
```

### Session Lifecycle State Machine

```mermaid
stateDiagram-v2
    [*] --> Connecting: WebSocket connect
    Connecting --> Active: Files uploaded / Demo loaded
    Active --> Active: Query / upload / snapshot
    Active --> Terminated: Tab close (disconnect event)
    Active --> Terminated: 30-min inactivity timeout
    Terminated --> [*]: Tmp files deleted ≤ 5 s
```

### Project Directory Layout

```
NecroQuery/
├── manage.py
├── requirements.txt
├── necroquery/                  # Django project package
│   ├── settings.py
│   ├── asgi.py                  # ASGI entrypoint — routes HTTP + WS
│   ├── urls.py
│   └── routing.py               # Django Channels URL routing
├── stitch_engine/               # Core Django app
│   ├── __init__.py
│   ├── apps.py
│   ├── parsers.py               # Log_Parser, Pretty_Printer
│   ├── connector.py             # DuckDB_Connector, Query_Sanitizer
│   ├── nl_translator.py         # NL_Translator
│   ├── autopsy.py               # Autopsy_Tool
│   ├── consumers.py             # Django Channels WebSocket consumer
│   ├── views.py                 # REST + MCP HTTP views
│   ├── session_registry.py      # In-process session store
│   └── urls.py
├── frontend/                    # Static assets — no build step
│   ├── index.html
│   ├── css/
│   │   ├── win95.css            # Win95 chrome, bevelled borders, taskbar
│   │   ├── crt.css              # CRT scanline overlay
│   │   └── grid.css             # Result spreadsheet grid
│   └── js/
│       ├── window_manager.js    # Draggable/minimisable window system
│       ├── taskbar.js           # Bottom taskbar management
│       ├── upload_window.js     # Stitch_Upload_Window logic
│       ├── query_terminal.js    # Query_Terminal split-pane
│       ├── autopsy_window.js    # Autopsy_Window diff UI
│       ├── heartbeat_monitor.js # Oscilloscope line graph widget
│       ├── ws_client.js         # WebSocket message dispatcher
│       └── export.js            # CSV and rollback SQL export
├── demo_assets/                 # Pre-bundled Demo Mode files
│   ├── store.sqlite
│   └── payment_gateway.log
└── tests/
    ├── test_parsers.py          # Hypothesis PBT for Log_Parser, Pretty_Printer
    ├── test_sanitizer.py        # Hypothesis PBT for Query_Sanitizer
    ├── test_connector.py        # Unit tests for DuckDB_Connector
    ├── test_autopsy.py          # Unit tests for Autopsy_Tool
    ├── test_nl_translator.py    # Unit tests for NL_Translator
    ├── test_mcp.py              # Integration tests for MCP_Bridge endpoints
    └── conftest.py
```

---

## Components and Interfaces

### `stitch_engine/parsers.py` — Log_Parser and Pretty_Printer

`Log_Parser` converts raw `.log` file text into a list of `LogRecord` dataclass instances. `Pretty_Printer` performs the inverse operation.

**Parsing algorithm:**

Each non-empty line is matched against the following compiled regular expression:

```
^(?P<timestamp>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)
\s+
(?P<severity>DEBUG|INFO|WARN|ERROR|FATAL)
(?:\s+user_id=(?P<user_id>\S+))?
\s+
(?P<message>.+)$
```

Lines that do not match are recorded as `LogRecord(timestamp=None, severity="UNPARSED", user_id=None, message=<raw_line>)`.

**Public interface:**

```python
@dataclass
class LogRecord:
    timestamp: Optional[str]   # ISO 8601 string or None for UNPARSED
    severity:  str              # DEBUG | INFO | WARN | ERROR | FATAL | UNPARSED
    user_id:   Optional[str]   # None when field is absent
    message:   str

class Log_Parser:
    def parse(self, text: str) -> list[LogRecord]:
        """Return one LogRecord per non-empty line. Never raises; UNPARSED on no-match."""

    def parse_file(self, path: Path) -> tuple[list[LogRecord], Optional[str]]:
        """Read a .log file. Returns (records, warning_message).
        warning_message is non-None when the file has zero parseable lines."""

class Pretty_Printer:
    def format(self, records: list[LogRecord]) -> str:
        """Reconstruct canonical log text from a LogRecord list.
        UNPARSED records are emitted verbatim (message field only).
        Records with user_id:  '<timestamp> [<severity>] user_id=<user_id> <message>'
        Records without user_id: '<timestamp> [<severity>] <message>'"""
```

### `stitch_engine/connector.py` — DuckDB_Connector and Query_Sanitizer

`DuckDB_Connector` manages per-session in-process DuckDB connections. `Query_Sanitizer` enforces read-only semantics and blocks path traversal before any SQL reaches the engine.

**DuckDB_Connector public interface:**

```python
@dataclass
class QueryResult:
    columns:     list[str]
    rows:        list[tuple]
    duration_ms: float
    truncated:   bool          # True when row count exceeded 10,000
    total_rows:  int

@dataclass
class SchemaInfo:
    namespace:  str            # filename stem (e.g. "store")
    tables:     dict[str, list[tuple[str, str]]]  # {table: [(col, type), ...]}

class DuckDB_Connector:
    def create_session(self, session_id: str, tmp_dir: Path) -> None:
        """Open an in-memory DuckDB connection for the session.
        Configured with read_only=True equivalent settings and approved extensions only."""

    def attach_sqlite(self, session_id: str, file_path: Path, namespace: str) -> SchemaInfo:
        """ATTACH sqlite file under the given namespace alias.
        Replaces an existing namespace if one already exists."""

    def register_log_view(self, session_id: str, records: list[LogRecord], view_name: str) -> None:
        """Register a DuckDB view named '<view_name>.log_entries' from a LogRecord list."""

    def execute(self, session_id: str, sql: str) -> QueryResult:
        """Execute a sanitised SQL statement. Enforces 30-second timeout.
        Returns at most 10,000 rows; sets QueryResult.truncated if more exist."""

    def get_schema(self, session_id: str) -> list[SchemaInfo]:
        """Return schema metadata for all attached SQLite namespaces in the session."""

    def close_session(self, session_id: str) -> None:
        """Close the DuckDB connection and release all resources for the session."""
```

**Query_Sanitizer public interface:**

```python
from enum import Enum

class SanitizationStatus(Enum):
    ALLOWED  = "allowed"
    REJECTED = "rejected"

@dataclass
class SanitizationResult:
    status:  SanitizationStatus
    reason:  Optional[str]   # Human-readable rejection explanation
    offset:  Optional[int]   # Character offset of offending token (path traversal cases)

DISALLOWED_KEYWORDS = frozenset({
    "DROP", "DELETE", "ATTACH", "COPY", "INSERT", "UPDATE", "CREATE", "ALTER"
})

PATH_TRAVERSAL_PATTERNS = [
    r"[A-Za-z]:\\",     # Windows absolute path
    r"/etc/",           # Unix absolute sensitive path
    r"\.\./",           # Unix relative traversal
    r"\.\.[\\]",        # Windows relative traversal
    r"%2e%2e",          # URL-encoded traversal
    r"~/",              # Home-directory shorthand
]

class Query_Sanitizer:
    def sanitize(self, sql: str) -> SanitizationResult:
        """Inspect sql for disallowed top-level keywords and path traversal tokens.
        Returns ALLOWED or REJECTED with a reason. Logs WARNING on rejection."""
```

**Security constraints enforced at connection creation:**

- `duckdb.connect(database=':memory:')` — never connects to a persistent file.
- Approved extension allowlist stored in `settings.DUCKDB_ALLOWED_EXTENSIONS`; defaults to `['sqlite', 'json']`.
- No `httpfs`, `fts`, `excel`, or any extension providing network or file-write access is loaded.
- The `sqlite` extension is loaded read-only; `ATTACH` SQL is generated internally only during `attach_sqlite()` and is never accepted from the user.

### `stitch_engine/nl_translator.py` — NL_Translator

`NL_Translator` calls an external LLM API (configurable via `settings.NL_TRANSLATOR_BACKEND`) with the current session schema as context and returns a `SELECT`-only SQL query.

```python
@dataclass
class TranslationResult:
    sql:    Optional[str]   # None on failure
    error:  Optional[str]   # Non-None when SQL could not be produced

class NL_Translator:
    def translate(
        self,
        prompt:    str,
        schema:    list[SchemaInfo],
        log_views: list[str],
    ) -> TranslationResult:
        """Build a prompt containing all table/view/column names from the session,
        call the configured LLM backend, and return the extracted SQL.
        Returns TranslationResult(sql=None, error=<reason>) when no valid SQL
        can be determined from the prompt."""
```

The system prompt sent to the LLM includes:
- A schema summary listing every namespace, table, and column.
- A list of registered log view names (e.g. `payment_gateway.log_entries`).
- Explicit instruction to produce only a `SELECT` statement.
- Instruction that the query must reference only the provided names.

### `stitch_engine/autopsy.py` — Autopsy_Tool

```python
@dataclass
class Snapshot:
    name:        str
    created_at:  datetime
    schema:      dict[str, dict[str, list[tuple[str, str]]]]
    # {namespace: {table: [(col, type), ...]}}
    log_counts:  dict[str, dict[str, int]]
    # {filename: {severity: count}}

@dataclass
class DiffEntry:
    kind:      str    # "added_table" | "removed_table" | "added_column" |
                      # "removed_column" | "type_changed" | "log_delta"
    label:     str
    detail:    Optional[str]
    is_spike:  bool   # True when log_delta > +10

@dataclass
class AutopsyDiff:
    error_spikes: list[DiffEntry]
    added_tables:    list[DiffEntry]
    removed_tables:  list[DiffEntry]
    column_changes:  list[DiffEntry]
    log_deltas:      list[DiffEntry]

class Autopsy_Tool:
    def save_snapshot(self, session_id: str, name: str, connector: DuckDB_Connector) -> Snapshot:
        """Capture current session schema and log severity counts into a Snapshot.
        Name must be 1-64 chars, [A-Za-z0-9_-] only."""

    def diff(self, snapshot_a: Snapshot, snapshot_b: Snapshot) -> AutopsyDiff:
        """Compute a structured diff between two snapshots.
        Error spikes (log_delta > +10) are separated into their own list."""

    def get_snapshot(self, session_id: str, name: str) -> Optional[Snapshot]:
        """Retrieve a named snapshot for the session, or None if it does not exist."""
```

### `stitch_engine/session_registry.py` — Session Management

Sessions are tracked in a process-level `SessionRegistry` singleton. Each entry maps a WebSocket `channel_name` (provided by Django Channels) to a `SessionRecord`.

```python
@dataclass
class SessionRecord:
    session_id:   str            # UUID4
    channel_name: str            # Django Channels consumer channel
    tmp_dir:      Path           # Cryptographically random 128-bit subdirectory
    connector:    DuckDB_Connector
    snapshots:    dict[str, Snapshot]
    sqlite_count: int            # Upload count guards (max 5 per type)
    log_count:    int
    last_active:  datetime

class SessionRegistry:
    def create(self, channel_name: str) -> SessionRecord: ...
    def get(self, session_id: str) -> Optional[SessionRecord]: ...
    def touch(self, session_id: str) -> None: ...  # Update last_active
    def terminate(self, session_id: str) -> None: ...  # Close DDB, delete tmp_dir
```

A background `asyncio` task runs every 60 seconds to sweep sessions inactive for ≥ 30 minutes.

---

## Data Models

### `LogRecord` Field Types

| Field       | Python Type       | Nullable | Notes                                          |
|-------------|-------------------|----------|------------------------------------------------|
| `timestamp` | `str`             | Yes      | ISO 8601 string; `None` for UNPARSED lines     |
| `severity`  | `str`             | No       | One of `DEBUG INFO WARN ERROR FATAL UNPARSED`  |
| `user_id`   | `str`             | Yes      | Present only when `user_id=<val>` in log line  |
| `message`   | `str`             | No       | Free-text; raw line for UNPARSED records       |

### `Snapshot` Storage

Snapshots are stored in memory within the `SessionRecord.snapshots` dict keyed by name. They are not persisted to disk or database — they exist only for the duration of the session.

### DuckDB View Schema for Log Files

Each uploaded `.log` file is registered as a DuckDB view following this schema:

| Column      | DuckDB Type | Nullable | Source                              |
|-------------|-------------|----------|-------------------------------------|
| `timestamp` | `VARCHAR`   | Yes      | Parsed ISO 8601 string              |
| `severity`  | `VARCHAR`   | No       | Parsed severity or `'UNPARSED'`     |
| `user_id`   | `VARCHAR`   | Yes      | Parsed field; NULL when absent      |
| `message`   | `VARCHAR`   | No       | Parsed message text                 |

The view is named `<filename_stem>.log_entries`, e.g. `payment_gateway.log_entries`.

### SQLite Namespace Scheme

Each attached SQLite file is given an alias equal to its filename stem. DuckDB then exposes all tables as `<alias>.<table_name>`. Two files `store.sqlite` and `audit.sqlite` produce `store.users`, `store.orders`, `audit.change_log`, etc.

This is implemented via:
```sql
ATTACH '/tmp/<session_uuid>/<alias>.sqlite' AS <alias> (READ_ONLY);
```

### WebSocket Message Envelope

All WebSocket messages are JSON objects with a `type` discriminator field:

**Client → Server:**
```json
{ "type": "upload_complete" }
{ "type": "query",    "sql": "<string>" }
{ "type": "nl_query", "prompt": "<string>" }
{ "type": "confirm_nl", "sql": "<string>" }
{ "type": "save_snapshot", "name": "<string>" }
{ "type": "diff_snapshots", "a": "<name>", "b": "<name>" }
{ "type": "demo_mode" }
```

**Server → Client:**
```json
{ "type": "schema_update",  "schema": [...] }
{ "type": "result",         "columns": [...], "rows": [...], "truncated": bool, "total_rows": int }
{ "type": "nl_preview",     "sql": "<string>" }
{ "type": "error",          "message": "<string>" }
{ "type": "heartbeat",      "metrics": { "last_query_ms": float, "rows_stitched": int, "error_count": int, "parser_health": "GREEN"|"AMBER"|"RED", "history": [float, ...] } }
{ "type": "snapshot_saved", "name": "<string>" }
{ "type": "diff_result",    "diff": { ... } }
```

---

## API Endpoint Design

### HTTP REST Endpoints (`stitch_engine/views.py`)

| Method | Path                        | Description                                              |
|--------|-----------------------------|----------------------------------------------------------|
| POST   | `/api/upload/`              | Upload one file to an existing session (multipart/form-data). Returns schema update or error. |
| GET    | `/api/sessions/<id>/schema/`| Return full schema summary for a session.               |
| GET    | `/api/mcp/tool-schema`      | Return MCP tool definition object (Requirement 7.1).    |
| POST   | `/api/mcp/query`            | Accept `{prompt, session_id?}`, run NL→SQL→execute pipeline, return `{sql, result?}`. |

### MCP Tool Schema Response (`GET /api/mcp/tool-schema`)

```json
{
  "name": "necroquery_nl_to_sql",
  "description": "Translate a plain-English question into a DuckDB SQL SELECT query and optionally execute it against an active NecroQuery session.",
  "inputSchema": {
    "type": "object",
    "properties": {
      "prompt":     { "type": "string",  "description": "Plain-English question about the data" },
      "session_id": { "type": "string",  "description": "Active NecroQuery session identifier (optional)" }
    },
    "required": ["prompt"]
  },
  "outputSchema": {
    "type": "object",
    "properties": {
      "sql":    { "type": "string", "description": "Generated DuckDB-compatible SQL SELECT query" },
      "result": {
        "type": "object",
        "description": "Query execution result (only present when session_id was provided)",
        "properties": {
          "columns": { "type": "array",  "items": { "type": "string" } },
          "rows":    { "type": "array",  "items": { "type": "array"  } }
        }
      }
    },
    "required": ["sql"]
  }
}
```

### MCP Query Endpoint — HTTP Status Code Matrix (`POST /api/mcp/query`)

| Condition                          | HTTP Status | Response body field |
|------------------------------------|-------------|---------------------|
| Success, no session_id             | 200         | `{"sql": "..."}` |
| Success, with session_id           | 200         | `{"sql": "...", "result": {...}}` |
| Missing or blank `prompt`          | 400         | `{"error": "prompt is required"}` |
| session_id not found               | 404         | `{"error": "session not found"}` |
| NL_Translator could not produce SQL| 422         | `{"error": "<translator reason>"}` |
| Query_Sanitizer rejects generated SQL| 422       | `{"error": "<sanitizer reason>"}` |

### WebSocket Endpoint

```
ws://<host>/ws/session/
```

One WebSocket connection per browser tab. Django Channels routes the connection to `SessionConsumer`. On connect, a new `SessionRecord` is created. On disconnect, the session is terminated within 5 seconds.

---

## Frontend Architecture

### Win95 Windowing System (`window_manager.js`)

The windowing system manages a set of `WindowState` objects keyed by window ID. Each window is a `<div>` with the class `win95-window`, positioned `absolute` within the `#desktop` container.

**Window state:**
```javascript
{
  id:       String,
  title:    String,
  el:       HTMLElement,
  zIndex:   Number,     // assigned from a monotonically incrementing counter
  minimised: Boolean,
  position: { x, y },
  size:     { w, h }
}
```

**Dragging implementation:**
- `mousedown` on the title bar begins drag; stores offset between cursor and window top-left.
- `mousemove` on `document` updates `style.left` and `style.top`.
- Viewport clamping: `x = clamp(x, 0, viewportW - windowW)`, `y = clamp(y, 0, viewportH - titleBarH)`.
- `mouseup` ends drag.

**Z-index management:**
- A module-level counter `topZ` starts at 100.
- On any `mousedown` targeting a window (not just the title bar), `topZ++` is assigned to that window and all other windows keep their current values.
- This ensures the clicked window is always on top without needing to reorder the DOM.

**Viewport boundary enforcement (Requirement 10.7):**
- Minimum `y` is 0 (title bar stays visible at top).
- Maximum `y` is `window.innerHeight - 32` (32px ≈ title bar height).
- Minimum `x` is 0.
- Maximum `x` is `window.innerWidth - titleBarWidth`.

### Taskbar (`taskbar.js`)

The taskbar is a fixed-position `<div id="taskbar">` at `bottom: 0`. It holds a button per open (or minimised) window. Each button shows the window title. Clicking a minimised window's button restores it to its last position and size; clicking an already-visible window's button minimises it (toggles).

### CRT Scanline Overlay (`crt.css`)

The CRT effect is a fixed-position pseudo-element layered above all content:

```css
body::after {
  content: "";
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 9999;
  background: repeating-linear-gradient(
    to bottom,
    transparent 0px,
    transparent 2px,
    rgba(0, 0, 0, 0.08) 2px,
    rgba(0, 0, 0, 0.08) 4px
  );
}
```

This renders a subtle horizontal line pattern across the entire viewport without blocking mouse events (`pointer-events: none`).

### Win95 Panel Chrome (`win95.css`)

Bevelled borders use the classic four-corner CSS box-shadow trick:

```css
.win95-window {
  background: #c0c0c0;
  border: 2px solid;
  border-color: #ffffff #808080 #808080 #ffffff;
  box-shadow: 1px 1px 0 #dfdfdf inset, -1px -1px 0 #404040 inset;
}

.win95-title-bar {
  background: linear-gradient(to right, #000080, #1084d0);
  color: #ffffff;
  font-family: "Courier New", monospace;
  padding: 2px 4px;
  user-select: none;
}
```

### Heartbeat Monitor (`heartbeat_monitor.js`)

The oscilloscope line graph is drawn on a `<canvas>` element. On each `heartbeat` WebSocket message:
1. Append the new `last_query_ms` value to a circular buffer of length 60.
2. Clear the canvas.
3. Draw the line by mapping buffer index to x-coordinate and execution time to y-coordinate (y-axis origin at bottom, 0 ms at baseline).
4. Points for errored queries are drawn in `#ff4444`; normal points in `#00ff00` (CRT green).

The "rows stitched" counter and error counter are plain `<span>` elements updated on each heartbeat message.

Parser health is a coloured `<div>` badge: `#00aa00` (GREEN), `#ff9900` (AMBER), `#cc0000` (RED).

### Query_Terminal Split Pane (`query_terminal.js`)

The terminal pane is split vertically: the top half holds a `<textarea>` for SQL or plain-English input, and the bottom half holds the results grid. A mode toggle button switches between SQL and NL modes. In NL mode, submitting the prompt triggers an `nl_query` WebSocket message; on receiving `nl_preview`, the generated SQL is shown in an editable `<div contenteditable>` with a "Confirm" button that sends `confirm_nl`.

The results grid is a standard HTML `<table>` styled as a retro Win95 spreadsheet. For large result sets (> 10,000 rows), a yellow notice banner is prepended showing the total row count.

**Export (`export.js`):**
- CSV export: builds a Blob using RFC 4180 encoding, creates an `<a download>` element, and calls `.click()` to trigger the browser download dialog.
- Rollback SQL export: iterates result rows, escaping string values by doubling single quotes, and constructs one `INSERT INTO <table> (...) VALUES (...)` statement per row.

---

## Security Architecture

### Layered Defence Model

```
Browser input
     │
     ▼
[1] Query_Sanitizer.sanitize()
     │  — Keyword blocklist (DROP, DELETE, ATTACH, …)
     │  — Path traversal regex scan
     │  — Log WARNING + redact on reject
     ▼
[2] DuckDB_Connector.execute()
     │  — read_only=True connection flag
     │  — 30-second query timeout
     │  — Only approved extensions loaded
     ▼
[3] In-memory DuckDB engine
     │  — No persistent file writes
     │  — SQLite files mounted READ ONLY via ATTACH
     ▼
[4] File system isolation
     — Session tmp dir: /tmp/<128-bit random>/
     — Absolute paths never sent to browser
     — Files deleted ≤ 5 s after session termination
```

### File Upload Validation Sequence

On receiving a file upload the backend enforces these checks in order, returning the first failure encountered:

1. Extension check — must be `.sqlite`, `.db`, or `.log`.
2. Size check — must be ≤ 100 MB.
3. File count check — ≤ 5 SQLite files and ≤ 5 log files per session.
4. File content check — SQLite files are opened with `sqlite3` to verify the magic bytes before passing to DuckDB.

Uploaded files are written to `{session.tmp_dir}/{secrets.token_hex(16)}_{original_filename}`. The randomised prefix prevents filename-based guessing.

### DuckDB Extension Allowlist

The approved extension allowlist is defined in `settings.py`:

```python
DUCKDB_ALLOWED_EXTENSIONS = ["sqlite", "json"]
```

Any runtime attempt to load an extension not in this list is intercepted in `DuckDB_Connector` before the DuckDB `LOAD` call is made, and an error is returned. The connection configuration explicitly avoids enabling `httpfs`, `fts`, or `excel`.

---

## Error Handling

### Backend Error Categories

| Category | Handler | Response |
|----------|---------|----------|
| File too large | `views.py` upload view | HTTP 400 / WS `error` message with filename and size |
| Unsupported extension | `views.py` upload view | HTTP 400 / WS `error` message with extension |
| File count limit | `views.py` upload view | HTTP 400 / WS `error` message stating which type limit |
| Corrupt SQLite | `DuckDB_Connector.attach_sqlite` | WS `error` message; previously loaded schemas unaffected |
| SQL sanitizer rejection | `Query_Sanitizer.sanitize` | WS `error` with disallowed keyword or path token |
| SQL syntax error | `DuckDB_Connector.execute` | WS `error` with DuckDB syntax error message |
| Missing table/view | `DuckDB_Connector.execute` | WS `error` naming the missing object |
| Query timeout (30 s) | `DuckDB_Connector.execute` | WS `error` stating timeout; session remains active |
| NL translation failure | `NL_Translator.translate` | WS `error` identifying unresolvable part of prompt |
| Missing Snapshot for diff | `Autopsy_Tool.diff` | WS `error` naming the missing snapshot |
| Demo asset load failure | `views.py` demo view | WS `error`; session not created |

### Frontend Error Rendering

All `{"type": "error"}` WebSocket messages are rendered inline in the active window's error zone — a styled `<div class="win95-error-banner">` that appears below the input field and above the results grid. Errors do not remove previously loaded schemas or results from the UI.

---

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Log parse line count invariant

*For any* non-empty string of at most 10,000 characters treated as a single log line, `Log_Parser.parse()` SHALL return exactly one `LogRecord`.

**Validates: Requirements 14.2**

### Property 2: Log round-trip fidelity

*For any* list of up to 1,000 valid `LogRecord` instances (where each record has a non-None timestamp, a known severity, and a non-empty message), passing the list through `Pretty_Printer.format()` and then `Log_Parser.parse()` SHALL produce a second list whose records have identical `timestamp`, `severity`, `user_id`, and `message` field values in the same order as the originals.

**Validates: Requirements 3.7, 14.3**

### Property 3: Sanitizer always returns a binary result

*For any* SQL string of at most 10,000 characters, `Query_Sanitizer.sanitize()` SHALL return a `SanitizationResult` whose `status` field is exactly one of `SanitizationStatus.ALLOWED` or `SanitizationStatus.REJECTED`, with no other values possible.

**Validates: Requirements 14.4**

### Property 4: Disallowed keywords are always rejected

*For any* SQL query string that contains at least one token from the disallowed-keyword set (`DROP`, `DELETE`, `ATTACH`, `COPY`, `INSERT`, `UPDATE`, `CREATE`, `ALTER`) as a word-boundary-delimited token (case-insensitive), `Query_Sanitizer.sanitize()` SHALL return `SanitizationStatus.REJECTED`.

**Validates: Requirements 4.2, 14.5**

### Property 5: Safe queries are always allowed

*For any* SQL query string of at most 10,000 characters that contains none of the disallowed keywords and no file-system path token (no substring matching a Unix path separator `/`, a Windows path separator `\`, or a relative-path prefix `./` or `../`), `Query_Sanitizer.sanitize()` SHALL return `SanitizationStatus.ALLOWED`.

**Validates: Requirements 14.6**

### Property 6: Rollback SQL string values are correctly escaped

*For any* string value that appears as a column value in a query result, the rollback SQL export function SHALL enclose the value in single quotes with every internal single-quote character replaced by two consecutive single quotes, such that re-parsing the generated SQL fragment yields the original string value.

**Validates: Requirements 12.2**

---

## Testing Strategy

### Framework

All tests use `pytest`, `pytest-django`, and `hypothesis` (Requirement 14.1). No other test framework is introduced. The minimum Hypothesis example count is 100 per property test.

### Property-Based Tests (`tests/test_parsers.py`, `tests/test_sanitizer.py`, `tests/test_export.py`)

Each property test is tagged with a comment in the format `# Feature: necroquery, Property <N>: <property_text>`.

**Property 1 — Log parse line count invariant:**

```python
# Feature: necroquery, Property 1: Log parse line count invariant
@given(st.text(min_size=1, max_size=10_000).filter(lambda s: s.strip()))
@settings(max_examples=100)
def test_parse_one_record_per_line(line: str) -> None:
    records = Log_Parser().parse(line)
    assert len(records) == 1
```

**Property 2 — Log round-trip fidelity:**

A custom Hypothesis composite strategy `log_record_strategy()` generates valid `LogRecord` instances with ISO 8601 timestamps, known severity values, optional `user_id` strings (alphanumeric, no whitespace), and non-empty messages that contain no unescapable characters.

```python
# Feature: necroquery, Property 2: Log round-trip fidelity
@given(st.lists(log_record_strategy(), min_size=0, max_size=1_000))
@settings(max_examples=100)
def test_roundtrip_parse_print_parse(records: list[LogRecord]) -> None:
    text   = Pretty_Printer().format(records)
    result = Log_Parser().parse(text)
    assert len(result) == len(records)
    for orig, rt in zip(records, result):
        assert rt.timestamp == orig.timestamp
        assert rt.severity  == orig.severity
        assert rt.user_id   == orig.user_id
        assert rt.message   == orig.message
```

**Property 3 — Sanitizer binary result:**

```python
# Feature: necroquery, Property 3: Sanitizer always returns a binary result
@given(st.text(max_size=10_000))
@settings(max_examples=100)
def test_sanitizer_binary_result(sql: str) -> None:
    result = Query_Sanitizer().sanitize(sql)
    assert result.status in (SanitizationStatus.ALLOWED, SanitizationStatus.REJECTED)
```

**Property 4 — Disallowed keywords always rejected:**

```python
# Feature: necroquery, Property 4: Disallowed keywords are always rejected
DISALLOWED = ["DROP", "DELETE", "ATTACH", "COPY", "INSERT", "UPDATE", "CREATE", "ALTER"]

@given(
    keyword=st.sampled_from(DISALLOWED),
    variant=st.sampled_from(["upper", "lower", "mixed"]),
    padding=st.text(alphabet=st.characters(whitelist_categories=("Zs",)), max_size=10),
)
@settings(max_examples=100)
def test_disallowed_keyword_rejected(keyword: str, variant: str, padding: str) -> None:
    kw = keyword.lower() if variant == "lower" else keyword.capitalize() if variant == "mixed" else keyword
    sql = f"{padding}{kw}{padding}table_name"
    result = Query_Sanitizer().sanitize(sql)
    assert result.status == SanitizationStatus.REJECTED
```

**Property 5 — Safe queries always allowed:**

```python
# Feature: necroquery, Property 5: Safe queries are always allowed
safe_sql_strategy = st.from_regex(
    r"SELECT [a-z][a-z0-9_]* FROM [a-z][a-z0-9_]*", fullmatch=True
)

@given(safe_sql_strategy)
@settings(max_examples=100)
def test_safe_query_allowed(sql: str) -> None:
    result = Query_Sanitizer().sanitize(sql)
    assert result.status == SanitizationStatus.ALLOWED
```

**Property 6 — Rollback SQL string escaping round-trip:**

```python
# Feature: necroquery, Property 6: Rollback SQL string values are correctly escaped
@given(st.text(max_size=1_000))
@settings(max_examples=100)
def test_rollback_sql_escape_roundtrip(value: str) -> None:
    escaped = escape_sql_string(value)   # the export helper function
    # Verify: wrapping in SQL quotes and unescaping via simple SQL parse recovers original
    assert escaped == "'" + value.replace("'", "''") + "'"
```

### Unit Tests

Unit tests cover specific scenarios, edge cases, and integration points that the property tests do not address:

**`test_parsers.py` (example-based):**
- An empty file produces an empty `LogRecord` list and a warning message (Requirement 3.8).
- A file of only whitespace lines produces an empty list and a warning.
- Lines with all five valid severity levels parse correctly.
- `UNPARSED` records carry the raw line text as `message`.
- `user_id` is `NULL` when the field is absent from the line (Requirement 3.5).

**`test_connector.py`:**
- Attaching two SQLite files uses distinct namespaces (`store.<table>`, `audit.<table>`).
- Re-attaching a file with the same filename stem replaces the existing namespace (Requirement 2.6).
- Rows > 10,000 triggers `QueryResult.truncated = True` and returns exactly 10,000 rows.
- A query referencing a non-existent table returns a descriptive error (Requirement 4.6).
- Attempting to load a non-allowlisted extension raises an error (Requirement 5.5).

**`test_autopsy.py`:**
- Snapshot names with invalid characters are rejected.
- Snapshot names > 64 characters are rejected.
- Added table appears in `diff.added_tables`.
- Removed table appears in `diff.removed_tables`.
- Column type change appears in `diff.column_changes`.
- Log delta of exactly +10 is not a spike; delta of +11 is.
- Requesting a diff with a missing snapshot name returns an error (Requirement 8.4).

**`test_nl_translator.py` (mocked LLM):**
- Schema context is included in the outgoing prompt.
- Ambiguous prompt returns `TranslationResult(sql=None, error=<reason>)`.
- LLM returning a non-SELECT statement is handled as a translation failure.

**`test_mcp.py`:**
- `GET /api/mcp/tool-schema` returns valid JSON with `name`, `description`, `inputSchema`, `outputSchema`.
- `POST /api/mcp/query` with a blank `prompt` → HTTP 400.
- `POST /api/mcp/query` with a valid `prompt` and no `session_id` → HTTP 200 with `sql` field.
- `POST /api/mcp/query` with an unknown `session_id` → HTTP 404.
- `POST /api/mcp/query` where NL_Translator fails → HTTP 422.
- MCP endpoint applies Query_Sanitizer before execution (Requirement 7.7).

### Integration Tests

Two integration tests in `test_mcp.py` use Django's `AsyncClient` and a real in-memory DuckDB instance loaded with the demo fixture to verify the full chain `NL_Translator` → `Query_Sanitizer` → `DuckDB_Connector` → HTTP 200 response with both `sql` and `result` fields populated.

---

## Demo Mode Fixture Design

### `demo_assets/store.sqlite`

The SQLite file contains two tables satisfying Requirement 11.5:

**`users`**

| Column       | Type    | Notes                        |
|--------------|---------|------------------------------|
| `id`         | INTEGER | Primary key, 1–100           |
| `email`      | TEXT    | Unique, `user<id>@example.com` |
| `created_at` | TEXT    | ISO 8601 timestamp           |

**`orders`**

| Column       | Type    | Notes                                  |
|--------------|---------|----------------------------------------|
| `id`         | INTEGER | Primary key                            |
| `user_id`    | INTEGER | Foreign key to `users.id`              |
| `status`     | TEXT    | `pending` / `failed` / `completed`     |
| `amount`     | REAL    | 0.01 – 999.99                          |
| `created_at` | TEXT    | ISO 8601 timestamp, after user created_at |

The fixture contains 100 users and 300 orders. Approximately 30 orders have `status = 'failed'`, concentrated around user IDs 11–20 to make the join with error log entries visually dramatic.

### `demo_assets/payment_gateway.log`

The log file contains ≥ 50 `LogRecord` lines, including ≥ 10 with severity `ERROR`, each referencing a `user_id` that matches an `id` present in `store.users` (Requirement 11.6). The narrative arc is a payment gateway crash:

- Lines 1–20: `INFO` — normal checkout flow for various user_ids.
- Lines 21–35: `WARN` — slow response times from payment provider.
- Lines 36–55: `ERROR` — payment gateway timeout errors referencing user_ids 11–20.
- Lines 56–60: `FATAL` — gateway circuit breaker tripped.

Each ERROR line includes a `user_id` from the range 11–20, ensuring a dramatic join when the demo query runs:

```sql
SELECT u.email, u.id, l.timestamp, l.severity, l.message
FROM   store.users   AS u
JOIN   payment_gateway.log_entries AS l  ON l.user_id = CAST(u.id AS VARCHAR)
WHERE  l.severity IN ('ERROR', 'FATAL')
ORDER  BY l.timestamp;
```

This pre-populated query is what Demo Mode injects into the Query_Terminal input field (Requirement 11.4).

### Demo Mode Load Sequence

```mermaid
sequenceDiagram
    participant B as Browser
    participant WS as SessionConsumer
    participant SE as stitch_engine

    B->>WS: {"type": "demo_mode"}
    WS->>SE: load_demo(session_id)
    SE->>SE: copy demo_assets/ to session tmp_dir
    SE->>SE: attach_sqlite(session_id, store.sqlite, "store")
    SE->>SE: parse payment_gateway.log → register view
    SE-->>WS: schema_update + demo_query
    WS-->>B: {"type": "schema_update", "schema": [...]}
    WS-->>B: {"type": "demo_query", "sql": "SELECT u.email ..."}
```

If either asset fails to copy or parse, the session is not created and an error message is returned to the browser (Requirement 11.2).
