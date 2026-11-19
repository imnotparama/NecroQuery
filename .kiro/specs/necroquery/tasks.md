# Implementation Plan: NecroQuery

## Overview

Implement NecroQuery as a Django ASGI backend with an in-process DuckDB engine, a `stitch_engine/` application module housing all business logic, a Vanilla JavaScript / HTML5 Win95-themed frontend, and a full property-based and integration test suite. Tasks build incrementally: project scaffolding → core backend components → REST and WebSocket endpoints → frontend windows → tests → security hardening → final wiring.

## Tasks

- [ ] 1. Project scaffolding and dependency configuration
  - Create the top-level `NecroQuery/` directory layout as specified in the design: `manage.py`, `requirements.txt`, `necroquery/` project package, `stitch_engine/` app, `frontend/` static assets tree, `demo_assets/`, and `tests/`.
  - Populate `requirements.txt` with pinned dependencies: Django ≥ 4.2, channels, duckdb ≥ 0.10, hypothesis, pytest, pytest-django, and any LLM client library required for `NL_Translator`.
  - Create `necroquery/settings.py` with `INSTALLED_APPS`, `ASGI_APPLICATION`, `CHANNEL_LAYERS` (Redis backend), `DUCKDB_ALLOWED_EXTENSIONS = ["sqlite", "json"]`, and `NL_TRANSLATOR_BACKEND` stub setting.
  - Create `necroquery/asgi.py` routing HTTP and WebSocket traffic, `necroquery/urls.py` including `stitch_engine.urls`, and `necroquery/routing.py` for Django Channels.
  - Create `stitch_engine/__init__.py`, `stitch_engine/apps.py`, and empty placeholder module files: `parsers.py`, `connector.py`, `nl_translator.py`, `autopsy.py`, `consumers.py`, `views.py`, `session_registry.py`, `urls.py`.
  - Create `tests/conftest.py` with `pytest-django` settings fixture and any shared Hypothesis profiles.
  - _Requirements: 13.1, 13.2, 13.3, 13.4, 15.1, 15.2, 15.3, 15.4, 15.5, 16.1, 16.2_

- [ ] 2. `LogRecord` dataclass and `Log_Parser` / `Pretty_Printer` (`parsers.py`)
  - [ ] 2.1 Define the `LogRecord` dataclass with fields `timestamp: Optional[str]`, `severity: str`, `user_id: Optional[str]`, `message: str` as specified in the design data-models table.
    - _Requirements: 3.1, 3.2, 3.5_

  - [ ] 2.2 Implement `Log_Parser.parse(text: str) -> list[LogRecord]`
    - Compile and apply the regex from the design against each non-empty line.
    - Lines that do not match yield a `LogRecord(timestamp=None, severity="UNPARSED", user_id=None, message=<raw_line>)`.
    - Method must never raise; always returns exactly one `LogRecord` per non-empty input line.
    - _Requirements: 3.1, 3.2, 3.5, 14.2_

  - [ ] 2.3 Implement `Log_Parser.parse_file(path: Path) -> tuple[list[LogRecord], Optional[str]]`
    - Reads the file, calls `parse()`, and returns a non-None warning string when zero parseable (non-whitespace) lines are found.
    - _Requirements: 3.8_

  - [ ] 2.4 Implement `Pretty_Printer.format(records: list[LogRecord]) -> str`
    - Emits one line per record using the two format templates from the design (with/without `user_id`).
    - `UNPARSED` records are emitted as the raw `message` field only.
    - _Requirements: 3.4_

  - [ ]* 2.5 Write property test for `Log_Parser` line-count invariant (Property 1)
    - **Property 1: Log parse line count invariant**
    - For any non-empty string of at most 10,000 characters treated as a single log line, `Log_Parser().parse(line)` returns exactly one `LogRecord`.
    - Use `@given(st.text(min_size=1, max_size=10_000).filter(lambda s: s.strip()))` as shown in the design testing strategy.
    - **Validates: Requirements 14.2**

  - [ ]* 2.6 Write property test for log round-trip fidelity (Property 2)
    - **Property 2: Log round-trip fidelity**
    - Define `log_record_strategy()` composite strategy generating valid `LogRecord` instances.
    - For any list of up to 1,000 valid `LogRecord` instances, `Log_Parser().parse(Pretty_Printer().format(records))` produces a list with identical `timestamp`, `severity`, `user_id`, and `message` fields in the same order.
    - **Validates: Requirements 3.7, 14.3**

  - [ ]* 2.7 Write unit tests for `parsers.py` edge cases
    - Empty file → empty list + warning (Requirement 3.8).
    - Whitespace-only file → empty list + warning.
    - All five valid severity levels parse correctly with correct field extraction.
    - `UNPARSED` record carries raw line as `message`.
    - `user_id` is `None` when field is absent (Requirement 3.5).
    - _Requirements: 3.1, 3.2, 3.4, 3.5, 3.8_

- [ ] 3. `DuckDB_Connector` and `Query_Sanitizer` (`connector.py`)
  - [ ] 3.1 Define `SanitizationStatus` enum, `SanitizationResult` dataclass, `QueryResult` dataclass, and `SchemaInfo` dataclass as specified in the design interfaces.
    - _Requirements: 4.3, 14.4_

  - [ ] 3.2 Implement `Query_Sanitizer.sanitize(sql: str) -> SanitizationResult`
    - Check for disallowed top-level keywords (`DROP`, `DELETE`, `ATTACH`, `COPY`, `INSERT`, `UPDATE`, `CREATE`, `ALTER`) as word-boundary-delimited tokens (case-insensitive).
    - Check for file-system path traversal tokens using the six regex patterns from the design.
    - Log a `WARNING`-level rejection event (session-id + redacted query) on every rejection.
    - Return `SanitizationResult(ALLOWED, None, None)` or `SanitizationResult(REJECTED, reason, offset)`.
    - Method must never raise; always returns `ALLOWED` or `REJECTED`.
    - _Requirements: 4.1, 4.2, 4.11, 5.2, 5.3, 14.4_

  - [ ] 3.3 Implement `DuckDB_Connector.create_session(session_id, tmp_dir)`
    - Open an in-memory DuckDB connection (`database=':memory:'`).
    - Load only the extensions on the `DUCKDB_ALLOWED_EXTENSIONS` allowlist; block all others.
    - Store the connection keyed by `session_id`.
    - _Requirements: 1.5, 5.1, 5.5, 15.3_

  - [ ] 3.4 Implement `DuckDB_Connector.attach_sqlite(session_id, file_path, namespace) -> SchemaInfo`
    - Generate and execute the internal `ATTACH ... AS <namespace> (READ_ONLY)` statement.
    - Replace an existing namespace if one with the same stem is already registered.
    - Return `SchemaInfo` with all extracted table names, column names, and types.
    - _Requirements: 2.1, 2.5, 2.6_

  - [ ] 3.5 Implement `DuckDB_Connector.register_log_view(session_id, records, view_name)`
    - Build a DuckDB view named `<view_name>.log_entries` from the `LogRecord` list.
    - Replace the existing view if one with the same name already exists.
    - _Requirements: 3.3, 3.6_

  - [ ] 3.6 Implement `DuckDB_Connector.execute(session_id, sql) -> QueryResult`
    - Enforce a 30-second timeout; cancel and raise on timeout.
    - Return at most 10,000 rows; set `QueryResult.truncated = True` and populate `total_rows` when the result exceeds the limit.
    - Return a descriptive error on missing table/view.
    - _Requirements: 4.3, 4.5, 4.6, 4.9_

  - [ ] 3.7 Implement `DuckDB_Connector.get_schema` and `DuckDB_Connector.close_session`
    - `get_schema` returns all `SchemaInfo` entries for attached SQLite namespaces.
    - `close_session` closes the DuckDB connection and releases all resources.
    - _Requirements: 1.6, 1.7_

  - [ ]* 3.8 Write property test for sanitizer binary result (Property 3)
    - **Property 3: Sanitizer always returns a binary result**
    - For any SQL string of at most 10,000 characters, `Query_Sanitizer().sanitize(sql).status` is exactly one of `SanitizationStatus.ALLOWED` or `SanitizationStatus.REJECTED`.
    - **Validates: Requirements 14.4**

  - [ ]* 3.9 Write property test for disallowed keyword rejection (Property 4)
    - **Property 4: Disallowed keywords are always rejected**
    - Use `@given(keyword=st.sampled_from(DISALLOWED), ...)` strategy from the design.
    - For any SQL query containing a disallowed keyword as a word-boundary-delimited token (case-insensitive), `sanitize()` returns `REJECTED`.
    - **Validates: Requirements 4.2, 14.5**

  - [ ]* 3.10 Write property test for safe query allowance (Property 5)
    - **Property 5: Safe queries are always allowed**
    - Use `safe_sql_strategy = st.from_regex(r"SELECT [a-z][a-z0-9_]* FROM [a-z][a-z0-9_]*", fullmatch=True)`.
    - For any SQL query containing no disallowed keywords and no file-system path token, `sanitize()` returns `ALLOWED`.
    - **Validates: Requirements 14.6**

  - [ ]* 3.11 Write unit tests for `connector.py`
    - Two SQLite files use distinct namespaces (`store.<table>`, `audit.<table>`).
    - Re-attaching same filename stem replaces the namespace (Requirement 2.6).
    - Result set > 10,000 rows → `QueryResult.truncated = True`, exactly 10,000 rows returned (Requirement 4.5).
    - Non-existent table reference → descriptive error naming the missing object (Requirement 4.6).
    - Loading a non-allowlisted extension raises an error (Requirement 5.5).
    - _Requirements: 2.5, 2.6, 4.5, 4.6, 5.5_

- [ ] 4. Checkpoint — parsers and connector
  - Ensure all tests pass for tasks 2 and 3, ask the user if questions arise.

- [ ] 5. `NL_Translator` (`nl_translator.py`)
  - [ ] 5.1 Define `TranslationResult` dataclass with `sql: Optional[str]` and `error: Optional[str]`.
    - _Requirements: 6.1, 6.4_

  - [ ] 5.2 Implement `NL_Translator.translate(prompt, schema, log_views) -> TranslationResult`
    - Build the LLM system prompt: schema summary (all namespaces, tables, columns), list of registered log view names, instruction to produce only a `SELECT` statement referencing only provided names.
    - Call the backend configured by `settings.NL_TRANSLATOR_BACKEND`.
    - Return `TranslationResult(sql=None, error=<reason>)` when no valid SQL can be determined (unrecognised reference, ambiguous intent, or non-SELECT output).
    - _Requirements: 6.1, 6.4, 6.5_

  - [ ]* 5.3 Write unit tests for `nl_translator.py` (mocked LLM)
    - Schema context is included in the outgoing LLM prompt.
    - Ambiguous prompt → `TranslationResult(sql=None, error=<reason>)`.
    - LLM returning a non-SELECT statement → translation failure result.
    - _Requirements: 6.1, 6.4, 6.5_

- [ ] 6. `Autopsy_Tool` (`autopsy.py`)
  - [ ] 6.1 Define `Snapshot`, `DiffEntry`, and `AutopsyDiff` dataclasses as specified in the design.
    - _Requirements: 8.1, 8.2_

  - [ ] 6.2 Implement `Autopsy_Tool.save_snapshot(session_id, name, connector) -> Snapshot`
    - Validate name: 1–64 characters, `[A-Za-z0-9_-]` only; reject otherwise.
    - Capture all SQLite table names, column names, and declared types from the connector.
    - Capture per-severity `LogRecord` counts for each registered log view.
    - _Requirements: 8.1_

  - [ ] 6.3 Implement `Autopsy_Tool.diff(snapshot_a, snapshot_b) -> AutopsyDiff`
    - Compute added tables, removed tables, added columns, removed columns, type-changed columns.
    - Compute per-severity log count deltas `(B − A)` per file.
    - Classify any delta > +10 as an error spike and place it in `AutopsyDiff.error_spikes`.
    - _Requirements: 8.2, 8.5_

  - [ ] 6.4 Implement `Autopsy_Tool.get_snapshot(session_id, name) -> Optional[Snapshot]`
    - Return `None` when the named snapshot does not exist.
    - _Requirements: 8.4_

  - [ ]* 6.5 Write unit tests for `autopsy.py`
    - Snapshot names with invalid characters are rejected.
    - Snapshot names > 64 characters are rejected.
    - Added table → appears in `diff.added_tables`.
    - Removed table → appears in `diff.removed_tables`.
    - Column type change → appears in `diff.column_changes`.
    - Log delta of exactly +10 is not a spike; delta of +11 is (Requirement 8.5).
    - Diff with a missing snapshot name returns an error (Requirement 8.4).
    - _Requirements: 8.1, 8.2, 8.4, 8.5_

- [ ] 7. `SessionRegistry` and session lifecycle (`session_registry.py`)
  - [ ] 7.1 Define `SessionRecord` dataclass with all fields from the design: `session_id`, `channel_name`, `tmp_dir`, `connector`, `snapshots`, `sqlite_count`, `log_count`, `last_active`.
    - _Requirements: 1.1, 1.5_

  - [ ] 7.2 Implement `SessionRegistry.create(channel_name) -> SessionRecord`
    - Generate a UUID4 `session_id`.
    - Create the per-session `tmp_dir` using `secrets.token_hex(16)` as a subdirectory name (≥ 128 bits of randomness).
    - Call `DuckDB_Connector.create_session()` and bind the connection to the record.
    - Ensure no two entries share the same `channel_name`.
    - _Requirements: 1.1, 1.5, 5.4_

  - [ ] 7.3 Implement `SessionRegistry.get`, `SessionRegistry.touch`, and `SessionRegistry.terminate`
    - `terminate` closes the DuckDB connection and deletes `tmp_dir` within 5 seconds of the call.
    - `touch` updates `last_active` to the current UTC time.
    - _Requirements: 1.6, 1.7_

  - [ ] 7.4 Implement the background inactivity sweep task
    - Run as an `asyncio` task every 60 seconds.
    - Terminate any session whose `last_active` is ≥ 30 minutes in the past.
    - _Requirements: 1.7_

- [ ] 8. File upload validation and HTTP REST views (`views.py`, `urls.py`)
  - [ ] 8.1 Implement the `POST /api/upload/` view
    - Enforce file upload validation in order: extension check (`.sqlite`, `.db`, `.log`), size check (≤ 100 MB), file count check (≤ 5 per type), SQLite magic-byte check.
    - Write the file to `{session.tmp_dir}/{secrets.token_hex(16)}_{original_filename}`.
    - Call `attach_sqlite` or `parse_file` + `register_log_view` as appropriate.
    - Return a `schema_update` payload or an `error` payload identifying the filename and reason.
    - _Requirements: 1.2, 1.3, 1.4, 1.8, 2.1, 2.3, 2.4, 3.1, 3.3, 5.4_

  - [ ] 8.2 Implement `GET /api/sessions/<id>/schema/` view
    - Return the full `SchemaInfo` list for the session.
    - _Requirements: 2.1, 2.2_

  - [ ] 8.3 Wire `stitch_engine/urls.py` and include it in `necroquery/urls.py`.
    - _Requirements: 13.2_

- [ ] 9. Django Channels WebSocket consumer (`consumers.py`)
  - [ ] 9.1 Implement `SessionConsumer.connect()`
    - Accept the WebSocket; call `SessionRegistry.create()` to allocate the session.
    - _Requirements: 1.1, 1.5_

  - [ ] 9.2 Implement `SessionConsumer.disconnect()`
    - Call `SessionRegistry.terminate()` within 5 seconds; delete session tmp files.
    - _Requirements: 1.6_

  - [ ] 9.3 Implement `SessionConsumer.receive()` dispatcher
    - Route incoming message types: `query`, `nl_query`, `confirm_nl`, `save_snapshot`, `diff_snapshots`, `demo_mode`, `upload_complete`.
    - Call `SessionRegistry.touch()` on every received message.
    - _Requirements: 1.7, 4.1, 6.1, 8.1_

  - [ ] 9.4 Implement the `query` handler
    - Pass SQL through `Query_Sanitizer.sanitize()`; on rejection send `{"type": "error"}`.
    - On pass, call `DuckDB_Connector.execute()`; on success send `{"type": "result", ...}`.
    - Record metrics in the `HeartbeatMonitor` state and send a `{"type": "heartbeat", ...}` message after each query.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.9, 4.11, 9.1, 9.2, 9.4_

  - [ ] 9.5 Implement the `nl_query` handler and `confirm_nl` handler
    - `nl_query`: call `NL_Translator.translate()`; on success send `{"type": "nl_preview", "sql": ...}`; on failure send `{"type": "error"}`.
    - `confirm_nl`: re-sanitize the (possibly edited) SQL from the preview field, then execute as a normal query.
    - _Requirements: 6.2, 6.3, 6.4, 6.5_

  - [ ] 9.6 Implement the `save_snapshot` and `diff_snapshots` handlers
    - `save_snapshot`: call `Autopsy_Tool.save_snapshot()`; send `{"type": "snapshot_saved", "name": ...}`.
    - `diff_snapshots`: call `Autopsy_Tool.diff()`; send `{"type": "diff_result", "diff": ...}` or `{"type": "error"}` if either snapshot is missing.
    - _Requirements: 8.1, 8.2, 8.4, 8.5_

  - [ ] 9.7 Implement the Heartbeat Monitor state tracker inside the consumer
    - Maintain a circular buffer of the last 60 query execution times.
    - Maintain a cumulative `rows_stitched` counter and an `error_count` counter.
    - Compute `parser_health` (GREEN / AMBER / RED) from UNPARSED fraction across all uploaded log files.
    - Push a `heartbeat` message after every query execution or error event.
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5_

- [ ] 10. Checkpoint — backend complete
  - Ensure all backend unit tests pass and the WebSocket consumer routes all message types correctly, ask the user if questions arise.

- [ ] 11. MCP Bridge endpoints (`views.py`)
  - [ ] 11.1 Implement `GET /api/mcp/tool-schema`
    - Return the static MCP tool definition JSON object from the design (name, description, inputSchema, outputSchema).
    - _Requirements: 7.1_

  - [ ] 11.2 Implement `POST /api/mcp/query`
    - Validate `prompt` (non-blank) → HTTP 400 on failure.
    - Look up `session_id` if provided → HTTP 404 if not found.
    - Call `NL_Translator.translate()` → HTTP 422 on failure.
    - Apply `Query_Sanitizer` → HTTP 422 on rejection.
    - Execute via `DuckDB_Connector.execute()` when `session_id` is present.
    - Return HTTP 200 with `{"sql": ...}` or `{"sql": ..., "result": {...}}`.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7_

  - [ ]* 11.3 Write unit and integration tests for MCP endpoints (`tests/test_mcp.py`)
    - `GET /api/mcp/tool-schema` returns valid JSON with all required fields.
    - Blank `prompt` → HTTP 400.
    - Valid `prompt`, no `session_id` → HTTP 200 with `sql` field.
    - Unknown `session_id` → HTTP 404.
    - NL_Translator failure → HTTP 422.
    - Query_Sanitizer applied before execution (Requirement 7.7).
    - Two integration tests with real DuckDB + demo fixture: full chain `NL_Translator → Query_Sanitizer → DuckDB_Connector → HTTP 200` with both `sql` and `result` populated.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7_

- [ ] 12. Demo mode fixtures and load logic
  - [ ] 12.1 Create a Python script (`demo_assets/generate_fixtures.py`) that produces `store.sqlite` and `payment_gateway.log`
    - `store.sqlite` with tables `users` (id, email, created_at; 100 rows) and `orders` (id, user_id, status, amount, created_at; 300 rows, ~30 `failed` for user_ids 11–20).
    - `payment_gateway.log` with ≥ 50 LogRecords: INFO (lines 1–20), WARN (21–35), ERROR (36–55, user_ids 11–20), FATAL (56–60).
    - _Requirements: 11.5, 11.6_

  - [ ] 12.2 Implement the `demo_mode` WebSocket handler in `consumers.py`
    - Copy `demo_assets/store.sqlite` and `demo_assets/payment_gateway.log` to the session `tmp_dir`.
    - Attach SQLite and register log view using the existing `DuckDB_Connector` methods.
    - Send `schema_update` and `{"type": "demo_query", "sql": "<pre-populated SELECT ...>"}`.
    - If either asset fails to copy or parse, send an error and do not create a session.
    - _Requirements: 11.1, 11.2, 11.3, 11.4_

- [ ] 13. Frontend core: Win95 windowing system
  - [ ] 13.1 Create `frontend/index.html`
    - Minimal HTML5 shell: `<div id="desktop">`, `<div id="taskbar">`, `<script>` tags for all JS modules in dependency order.
    - Inline no logic; all behaviour lives in JS modules.
    - _Requirements: 10.5, 16.1, 16.4_

  - [ ] 13.2 Create `frontend/css/win95.css`
    - Win95 grey background (`#c0c0c0`), bevelled borders using the four-corner `border-color` + `box-shadow inset` technique from the design.
    - Title bar gradient (`#000080` → `#1084d0`), white text, Courier New font.
    - Close and minimize control buttons in the title bar.
    - `.win95-error-banner` styles for inline error display.
    - _Requirements: 10.1, 10.6_

  - [ ] 13.3 Create `frontend/css/crt.css`
    - `body::after` fixed pseudo-element with `pointer-events: none`, `z-index: 9999`, and the `repeating-linear-gradient` scanline pattern from the design.
    - _Requirements: 10.4_

  - [ ] 13.4 Create `frontend/js/window_manager.js`
    - `WindowState` objects keyed by window ID.
    - Drag implementation: `mousedown` on title bar, `mousemove` on `document`, `mouseup` to end; viewport clamping as specified.
    - Z-index management: monotonically incrementing `topZ` counter; click on any window area raises it.
    - `minimise()` / `restore()` methods.
    - _Requirements: 10.1, 10.3, 10.7, 10.8_

  - [ ] 13.5 Create `frontend/js/taskbar.js`
    - Fixed `<div id="taskbar">` at `bottom: 0`.
    - One button per window; clicking a minimised window's button restores it; clicking a visible window's button minimises it.
    - _Requirements: 10.2, 10.3_

- [ ] 14. Frontend: WebSocket client and `Stitch_Upload_Window`
  - [ ] 14.1 Create `frontend/js/ws_client.js`
    - Connect to `ws://<host>/ws/session/` on page load.
    - Dispatch incoming messages to registered handler callbacks by `type`.
    - Expose `send(message)` and `on(type, handler)` APIs.
    - Use only the browser `WebSocket` API; no third-party library.
    - _Requirements: 15.4, 16.3, 16.4_

  - [ ] 14.2 Create `frontend/js/upload_window.js` and `Stitch_Upload_Window` HTML panel
    - File input accepting `.sqlite`, `.db`, `.log` files; `POST /api/upload/` via `fetch`.
    - On `schema_update` message: render collapsible tree of namespaces → tables → columns with types.
    - Display "no tables" notice when a SQLite file has zero tables (Requirement 2.3).
    - Display inline error without removing previously loaded schemas (Requirement 2.4).
    - _Requirements: 1.2, 1.3, 1.4, 2.2, 2.3, 2.4, 10.1_

- [ ] 15. Frontend: `Query_Terminal`
  - [ ] 15.1 Create `frontend/js/query_terminal.js` and Query_Terminal HTML panel
    - Split-pane layout: top `<textarea>` for SQL / NL input, bottom results grid area.
    - Mode toggle between SQL mode and NL mode.
    - SQL mode: `send({type: "query", sql: ...})` on submit.
    - NL mode: `send({type: "nl_query", prompt: ...})` on submit; on `nl_preview` show editable `<div contenteditable>` with Confirm button that sends `{type: "confirm_nl", sql: ...}`.
    - On `result` message: render Win95-styled `<table>` in the results area; prepend yellow truncation banner when `truncated` is true (Requirement 4.5).
    - On `error` message: render `.win95-error-banner` below input, above results.
    - _Requirements: 4.4, 4.5, 4.6, 4.11, 6.2, 6.3, 10.1, 10.6_

  - [ ] 15.2 Create `frontend/js/export.js` and wire export buttons in Query_Terminal
    - "Export CSV" button: build RFC 4180 CSV Blob from current result rows + column headers; trigger download via `<a download>`.
    - "Export Rollback SQL" button: generate one `INSERT INTO <table> (...) VALUES (...)` per row with correct string escaping (single-quote doubling, NULL unquoted, numbers unquoted); trigger download.
    - Disable both buttons and show "No data to export" tooltip when no results are loaded (Requirement 4.10, 12.3).
    - _Requirements: 4.8, 4.10, 12.1, 12.2, 12.3, 12.4, 12.5_

  - [ ]* 15.3 Write property test for rollback SQL string escaping (Property 6)
    - **Property 6: Rollback SQL string values are correctly escaped**
    - For any string value, the `escape_sql_string()` export helper returns `"'" + value.replace("'", "''") + "'"`.
    - **Validates: Requirements 12.2**

- [ ] 16. Frontend: `Autopsy_Window`
  - Create `frontend/js/autopsy_window.js` and Autopsy_Window HTML panel.
  - Two snapshot-name input fields (Snapshot A, Snapshot B); "Save Snapshot" button sends `{type: "save_snapshot", name: ...}`; "Compare" button sends `{type: "diff_snapshots", a: ..., b: ...}`.
  - On `diff_result`: render added items with green background, removed items with red background, type-changed columns with amber background.
  - Render "Error Spikes" section above all other diff output when `error_spikes` is non-empty.
  - On `error` for a missing snapshot: display error message, show no partial diff.
  - _Requirements: 8.2, 8.3, 8.4, 8.5, 10.1_

- [ ] 17. Frontend: `Heartbeat_Monitor` widget
  - Create `frontend/js/heartbeat_monitor.js` and Heartbeat_Monitor HTML panel.
  - `<canvas>` element for the oscilloscope line graph: circular buffer of 60 `last_query_ms` values; x-axis = query sequence, y-axis = milliseconds from 0.
  - On `heartbeat` message: append `last_query_ms` to buffer, redraw canvas; normal data points in `#00ff00`, errored query points in `#ff4444`.
  - `<span>` elements for "rows stitched" counter and error counter; display "999+" for counts > 999.
  - Parser health badge: `#00aa00` (GREEN), `#ff9900` (AMBER), `#cc0000` (RED).
  - Flat line at 0 when no queries have run (Requirement 9.5).
  - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 10.1_

- [ ] 18. Checkpoint — frontend complete
  - Ensure all frontend JS files load without errors, the WebSocket client connects, and manual smoke tests of upload → query → export work end-to-end, ask the user if questions arise.

- [ ] 19. Security hardening review pass
  - [ ] 19.1 Audit `DuckDB_Connector.create_session` to confirm `duckdb.connect(database=':memory:')` is used exclusively, `read_only`-equivalent settings are enforced, and no extension outside `DUCKDB_ALLOWED_EXTENSIONS` is loaded.
    - Add a runtime guard: intercept any `LOAD <ext>` SQL that reaches the connector and return an error if `<ext>` is not on the allowlist.
    - _Requirements: 5.1, 5.5_

  - [ ] 19.2 Audit `Query_Sanitizer` path traversal patterns against all six token patterns in the design; add regression test for each pattern.
    - Patterns: `[A-Za-z]:\\`, `/etc/`, `../`, `..\`, `%2e%2e`, `~/`.
    - Each rejection must log a WARNING with session ID and query truncated to 500 characters with matched tokens replaced by `[REDACTED]`.
    - _Requirements: 5.2, 5.3_

  - [ ] 19.3 Confirm that `POST /api/upload/` never includes the absolute `tmp_dir` path in any HTTP response or WebSocket message sent to the browser.
    - _Requirements: 5.4_

  - [ ]* 19.4 Write targeted security unit tests for the six path traversal patterns and the extension allowlist guard
    - One test per pattern asserting `REJECTED`.
    - One test asserting `create_session` does not load a non-allowlisted extension.
    - _Requirements: 5.1, 5.2, 5.5_

- [ ] 20. Demo mode integration and final wiring
  - [ ] 20.1 Run `demo_assets/generate_fixtures.py` to produce committed `store.sqlite` and `payment_gateway.log` fixture files in `demo_assets/`.
    - Verify the SQLite contains `users` and `orders` tables with the correct schema and row counts.
    - Verify the log file contains ≥ 50 records including ≥ 10 ERROR entries with user_ids matching `users.id`.
    - _Requirements: 11.1, 11.5, 11.6_

  - [ ] 20.2 Wire the "Demo Mode" button in `index.html` to send `{type: "demo_mode"}` over the WebSocket.
    - On `demo_query` message: pre-populate the Query_Terminal input field with the cross-source SQL from the design.
    - On `schema_update` following Demo Mode: Stitch_Upload_Window displays `store.sqlite` schema and `payment_gateway.log` patterns as if manually uploaded.
    - Verify the full sequence completes within 3 seconds (Requirement 11.1, 11.3).
    - _Requirements: 11.1, 11.3, 11.4_

  - [ ] 20.3 Verify that all `stitch_engine` modules use relative imports exclusively (`from .parsers import LogRecord`, etc.) and that each module can be imported independently without `ImportError`.
    - _Requirements: 13.3, 13.4_

  - [ ] 20.4 Verify that `frontend/index.html` and all JS/CSS files contain no references to external CDN URLs, no `<script src="...">` pointing to remote hosts, and no entries for React, Vue, Angular, Bootstrap, or Tailwind in `requirements.txt`.
    - _Requirements: 16.2, 16.4_

- [ ] 21. Final checkpoint — full suite
  - Ensure all property-based tests, unit tests, and integration tests pass (`pytest --tb=short`), ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP iteration.
- Each task references specific requirement numbers for traceability.
- The design document's Python interface signatures in `parsers.py`, `connector.py`, `nl_translator.py`, and `autopsy.py` are authoritative — implement them exactly as specified.
- Property tests (tasks 2.5, 2.6, 3.8, 3.9, 3.10, 15.3) each correspond to a named property in the design's "Correctness Properties" section and are tagged `# Feature: necroquery, Property <N>: <property_text>`.
- `NL_TRANSLATOR_BACKEND` in `settings.py` must be configured with a real LLM API key before tasks 5.2 and 11.2 can be fully exercised; mock the LLM in all automated tests.
- All frontend assets are served by Django's `STATICFILES_DIRS`; no build step is required (Requirement 16.1).

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["2.2", "2.3", "2.4"] },
    { "id": 3, "tasks": ["2.5", "2.6", "2.7", "3.1"] },
    { "id": 4, "tasks": ["3.2", "3.3"] },
    { "id": 5, "tasks": ["3.4", "3.5", "3.6"] },
    { "id": 6, "tasks": ["3.7"] },
    { "id": 7, "tasks": ["3.8", "3.9", "3.10", "3.11", "5.1", "6.1", "7.1"] },
    { "id": 8, "tasks": ["4"] },
    { "id": 9, "tasks": ["5.2", "6.2", "7.2"] },
    { "id": 10, "tasks": ["5.3", "6.3", "7.3"] },
    { "id": 11, "tasks": ["6.4", "7.4"] },
    { "id": 12, "tasks": ["6.5", "8.1"] },
    { "id": 13, "tasks": ["8.2", "8.3"] },
    { "id": 14, "tasks": ["9.1"] },
    { "id": 15, "tasks": ["9.2", "9.3"] },
    { "id": 16, "tasks": ["9.4", "9.5", "9.6"] },
    { "id": 17, "tasks": ["9.7", "11.1"] },
    { "id": 18, "tasks": ["10"] },
    { "id": 19, "tasks": ["11.2", "12.1"] },
    { "id": 20, "tasks": ["11.3", "12.2"] },
    { "id": 21, "tasks": ["13.1"] },
    { "id": 22, "tasks": ["13.2", "13.3"] },
    { "id": 23, "tasks": ["13.4", "13.5", "14.1"] },
    { "id": 24, "tasks": ["14.2"] },
    { "id": 25, "tasks": ["15.1"] },
    { "id": 26, "tasks": ["15.2", "16"] },
    { "id": 27, "tasks": ["15.3", "17"] },
    { "id": 28, "tasks": ["18"] },
    { "id": 29, "tasks": ["19.1", "19.2", "19.3"] },
    { "id": 30, "tasks": ["19.4"] },
    { "id": 31, "tasks": ["20.1"] },
    { "id": 32, "tasks": ["20.2", "20.3", "20.4"] },
    { "id": 33, "tasks": ["21"] }
  ]
}
```
