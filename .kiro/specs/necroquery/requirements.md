# Requirements Document

## Introduction

NecroQuery is a browser-based "data time-machine" that stitches together incompatible data formats—a relational SQLite database and unstructured Unix server log files (.log)—so developers can query and join both sources simultaneously using SQL or plain English. It is built for the Kiroween 2026 Hackathon (Frankenstein category) and targets developers debugging production incidents by correlating structured database state with raw log evidence.

The application consists of a Django backend hosting a DuckDB in-memory engine, a Vanilla JavaScript / HTML5 frontend styled as a nostalgic Win95 / CRT hacker terminal, a natural-language-to-SQL translator, and a schema-diff autopsy tool.

---

## Glossary

- **NecroQuery**: The full-stack web application described in this document.
- **Stitch_Engine**: The Django application module (`stitch_engine/`) containing all backend business logic: parsers, connectors, the NL translator, and the autopsy tool.
- **DuckDB_Connector**: The component in `stitch_engine/connector.py` responsible for creating and managing read-only in-memory DuckDB sessions.
- **Log_Parser**: The component in `stitch_engine/parsers.py` that converts raw `.log` file text into tabular row structures queryable by DuckDB.
- **NL_Translator**: The component in `stitch_engine/nl_translator.py` that converts plain-English prompts into DuckDB-compatible SQL queries.
- **Autopsy_Tool**: The component in `stitch_engine/autopsy.py` that compares two uploaded session snapshots and reports differences.
- **Query_Sanitizer**: The component (part of `stitch_engine/connector.py`) that inspects and blocks disallowed SQL operations before execution.
- **Session**: A server-side context holding one set of uploaded files (SQLite and/or log) bound to a single DuckDB in-memory connection.
- **Snapshot**: A named, immutable capture of a Session's uploaded files and schema metadata taken at a point in time.
- **Stitch_Upload_Window**: The browser UI window for uploading SQLite and log files and viewing auto-detected schema and log patterns.
- **Query_Terminal**: The browser UI split-pane window for entering SQL or plain-English queries and viewing tabular results.
- **Autopsy_Window**: The browser UI window for side-by-side comparison of two Snapshots.
- **Heartbeat_Monitor**: The browser UI oscilloscope widget displaying live execution metrics.
- **Demo_Mode**: A built-in scenario that loads pre-bundled sample files simulating an e-commerce checkout crash.
- **LogRecord**: A single parsed line from a `.log` file represented as a row with fields: `timestamp`, `severity`, `user_id`, and `message`.
- **Pretty_Printer**: The sub-component of Log_Parser that formats a list of LogRecords back into canonical log-file text.
- **MCP_Bridge**: The HTTP endpoint exposing NecroQuery's NL_Translator as an MCP-compatible tool schema for external agent consumption.

---

## Requirements

---

### Requirement 1: Session and File Upload Management

**User Story:** As a developer, I want to upload SQLite and log files into an isolated session, so that I can query them together without affecting other users or sessions.

#### Acceptance Criteria

1. WHEN a user submits one or more files via the Stitch_Upload_Window, THE Stitch_Engine SHALL create a new Session scoped exclusively to that user's WebSocket connection, such that no two concurrent WebSocket connections share a Session.
2. THE Stitch_Engine SHALL accept files with the `.sqlite` or `.db` extension as SQLite sources and files with the `.log` extension as log sources within a single Session.
3. IF a submitted file exceeds 100 MB in size, THEN THE Stitch_Engine SHALL reject that file and return an error message identifying the filename and its actual size in MB.
4. IF a submitted file has an extension other than `.sqlite`, `.db`, or `.log`, THEN THE Stitch_Engine SHALL reject the file and return an error message stating the unsupported extension.
5. WHEN a Session is created, THE DuckDB_Connector SHALL open a read-only DuckDB connection bound exclusively to that Session.
6. WHEN a user closes the browser tab, THE Stitch_Engine SHALL terminate the Session immediately, such that the Session no longer accepts queries and all temporarily stored files for that Session are deleted within 5 seconds of termination.
7. WHEN a Session has had no user activity for 30 consecutive minutes, THE Stitch_Engine SHALL terminate the Session, such that the Session no longer accepts queries and all temporarily stored files for that Session are deleted within 5 seconds of termination.
8. IF a user attempts to upload a file to a Session that already holds 5 SQLite files or 5 log files of the matching type, THEN THE Stitch_Engine SHALL reject the file and return an error message indicating which file type limit has been reached.

---

### Requirement 2: SQLite Schema Inspection

**User Story:** As a developer, I want the application to automatically inspect uploaded SQLite files and display their table schemas, so that I can understand what data is available before writing queries.

#### Acceptance Criteria

1. WHEN a SQLite file is successfully uploaded to a Session, THE DuckDB_Connector SHALL mount the file into the in-memory DuckDB connection and extract all table names, column names, and column types.
2. WHEN schema extraction completes and the file contains at least one table, THE Stitch_Upload_Window SHALL display each table as a collapsible tree showing column names with their types.
3. WHEN schema extraction completes and the file contains zero tables, THE Stitch_Upload_Window SHALL display a notice indicating that the file was loaded but contains no tables.
4. IF a SQLite file is corrupt or unreadable, THEN THE DuckDB_Connector SHALL return an error response identifying the filename and the reason the file could not be read, and THE Stitch_Upload_Window SHALL display that error inline without removing previously loaded schemas from other files.
5. THE DuckDB_Connector SHALL mount SQLite tables under a namespace matching the uploaded filename (excluding extension) so that two SQLite files named `store.sqlite` and `audit.sqlite` expose tables as `store.<table_name>` and `audit.<table_name>` respectively.
6. IF a SQLite file is uploaded whose filename stem (excluding extension) matches a namespace already registered in the current Session, THEN THE DuckDB_Connector SHALL replace the existing namespace with the newly uploaded file's tables and update the Stitch_Upload_Window display accordingly.

---

### Requirement 3: Log File Parsing

**User Story:** As a developer, I want uploaded log files to be automatically parsed into a queryable tabular format, so that I can join log data with database rows using SQL.

#### Acceptance Criteria

1. WHEN a `.log` file is uploaded, THE Log_Parser SHALL attempt to extract a LogRecord for each non-empty line using the pattern: ISO 8601 timestamp, severity level (DEBUG / INFO / WARN / ERROR / FATAL), optional `user_id` field, and a free-text message field.
2. WHEN a log line does not match the expected pattern, THE Log_Parser SHALL record that line as a LogRecord with `severity` set to `UNPARSED` and `message` set to the raw line text, preserving all lines without discarding any.
3. WHEN log parsing completes, THE DuckDB_Connector SHALL register the resulting LogRecord rows as a DuckDB view named after the uploaded filename (excluding extension), queryable as `<filename>.log_entries`.
4. WHEN a LogRecord list is passed to Pretty_Printer for formatting, THE Pretty_Printer SHALL produce one output line per record in the format `<timestamp> [<severity>] user_id=<user_id> <message>` for records where `user_id` is present, and in the format `<timestamp> [<severity>] <message>` for records where `user_id` is absent.
5. THE Log_Parser SHALL produce LogRecord rows where the `user_id` column is NULL for any parsed line that does not include a `user_id` field, so that the registered DuckDB view supports `WHERE user_id IS NULL` and `WHERE user_id = '<value>'` queries without error.
6. WHEN log parsing completes for a filename whose DuckDB view already exists, THE DuckDB_Connector SHALL replace the existing view with the newly parsed LogRecord rows.
7. WHEN a LogRecord list is parsed from a file and then formatted by Pretty_Printer and then parsed again, THE Log_Parser SHALL produce a second LogRecord list where each record's `timestamp`, `severity`, `user_id`, and `message` fields are identical in value to the corresponding fields of the first LogRecord list.
8. WHEN a `.log` file contains zero non-empty, non-whitespace lines, THE Log_Parser SHALL produce an empty LogRecord list and return a warning message indicating that no parseable lines were found, not an error.

---

### Requirement 4: Cross-Source SQL Query Execution

**User Story:** As a developer, I want to run SQL queries that join SQLite tables and log entries in a single statement, so that I can correlate database records with log events without switching tools.

#### Acceptance Criteria

1. WHEN a user submits a SQL query in the Query_Terminal, THE Query_Sanitizer SHALL inspect the query before execution.
2. WHEN the Query_Sanitizer detects any of the disallowed keywords `DROP`, `DELETE`, `ATTACH`, `COPY`, `INSERT`, `UPDATE`, `CREATE`, or `ALTER` as top-level SQL statement types, THE Query_Sanitizer SHALL reject the query and return an error message naming the disallowed operation, without executing any part of the query.
3. WHEN a query passes sanitization, THE DuckDB_Connector SHALL execute it against the in-memory DuckDB connection for the current Session and return the result rows and column metadata.
4. WHEN query execution succeeds, THE Query_Terminal SHALL render the results in a retro Win95-styled spreadsheet grid showing all returned columns and rows.
5. WHEN query execution produces more than 10,000 rows, THE Query_Terminal SHALL display the first 10,000 rows and show a visible notice stating the total row count and that the display is truncated.
6. IF a SQL query references a table or view that does not exist in the Session, THEN THE DuckDB_Connector SHALL return a descriptive error message naming the missing table, and THE Query_Terminal SHALL display that error without crashing the Session.
7. WHEN a query executes successfully, THE Heartbeat_Monitor SHALL record the query execution time in milliseconds and the total rows returned.
8. THE Query_Terminal SHALL allow the user to export query results as a downloadable CSV file.
9. IF query execution does not complete within 30 seconds, THEN THE DuckDB_Connector SHALL cancel the query, and THE Query_Terminal SHALL display an error indicating the query timed out, without crashing the Session.
10. IF the Query_Terminal contains no results from a prior successful query, THEN THE Query_Terminal SHALL disable the export action.
11. WHEN a SQL query contains a syntactically invalid statement, THE Query_Sanitizer SHALL reject the query before execution and THE Query_Terminal SHALL display an error indicating the location of the syntax error.

---

### Requirement 5: SQL Injection and File-System Traversal Prevention

**User Story:** As a developer, I want all queries to run in a strict sandbox, so that NecroQuery cannot be exploited to read arbitrary files or corrupt data.

#### Acceptance Criteria

1. THE DuckDB_Connector SHALL configure every DuckDB connection with the `read_only=True` flag and SHALL NOT enable any DuckDB extension that provides file-system write, network access, or external process execution capabilities (specifically: `httpfs`, `fts`, `excel`, or any extension not present on the approved extension allowlist defined in the application configuration).
2. IF a SQL query's normalized text contains any file-system path token — defined as any substring matching `[A-Za-z]:\\`, `/etc/`, `../`, `..\`, `%2e%2e`, or a leading `~/` — THEN THE Query_Sanitizer SHALL reject the query without forwarding it to the DuckDB_Connector, and SHALL return an error response identifying the category of the offending token (path traversal or absolute path) and its position (character offset) within the query.
3. WHEN the Query_Sanitizer rejects a query, THE DuckDB_Connector SHALL record a WARNING-level rejection event in the application log, including the Session identifier and the query text truncated to 500 characters with all matched path tokens replaced by the literal string `[REDACTED]`.
4. THE Stitch_Engine SHALL store all uploaded files in a temporary directory isolated per Session, using subdirectory names of at least 128 bits of cryptographic randomness, and SHALL NOT expose the absolute filesystem path of uploaded files to the browser client.
5. IF a request is made at runtime to load a DuckDB extension not present on the approved extension allowlist, THEN THE DuckDB_Connector SHALL reject the load request and SHALL return an error indicating that the extension is not permitted.

---

### Requirement 6: Natural-Language-to-SQL Translation

**User Story:** As a developer, I want to type a plain-English question about my data and receive a runnable SQL query, so that I can debug without memorizing DuckDB syntax.

#### Acceptance Criteria

1. WHEN a user submits a plain-English prompt in the Query_Terminal, THE NL_Translator SHALL produce a DuckDB-compatible SQL SELECT query that references only tables, views, and columns present in the current Session schema.
2. WHEN the NL_Translator generates a SQL query, THE Query_Terminal SHALL display the generated SQL in an editable preview field before execution, allowing the user to inspect and modify it prior to confirmation.
3. WHEN the user confirms execution of a query in the preview field, THE Query_Sanitizer SHALL apply the same sanitization rules as for manually entered queries to the query text as it exists at the moment of confirmation, before THE DuckDB_Connector executes it.
4. IF the NL_Translator cannot determine a valid SQL interpretation of the prompt, THEN THE NL_Translator SHALL return an error message indicating which part of the prompt could not be resolved (such as an unrecognized table, view, or column reference, or an ambiguous intent) and SHALL NOT produce a partial or syntactically invalid SQL string.
5. WHEN a user submits a plain-English prompt, THE NL_Translator SHALL include the names of all tables and views and their corresponding column names currently mounted in the Session at the time of submission as context when generating the SQL query.

---

### Requirement 7: MCP-Compatible Tool Schema Endpoint

**User Story:** As an AI agent developer, I want NecroQuery's NL-to-SQL capability exposed as an MCP-compatible tool, so that I can call it from automated agent pipelines.

#### Acceptance Criteria

1. THE MCP_Bridge SHALL expose a JSON endpoint at `/api/mcp/tool-schema` that returns an MCP tool definition object containing at minimum: a `name` string, a `description` string, an `inputSchema` object defining the `prompt` and `session_id` parameters with their types and which are required, and an `outputSchema` object defining the `sql` field and the optional `result` field.
2. WHEN an HTTP POST request is made to `/api/mcp/query` with a JSON body containing a `prompt` string of at least 1 non-whitespace character and no `session_id`, THE MCP_Bridge SHALL invoke the NL_Translator and return an HTTP 200 JSON response containing a `sql` field with the generated SQL string.
3. WHEN an HTTP POST request is made to `/api/mcp/query` with a JSON body containing a `prompt` string of at least 1 non-whitespace character and a valid `session_id` string, THE MCP_Bridge SHALL invoke the NL_Translator, execute the generated SQL against the session's target database, and return an HTTP 200 JSON response containing a `sql` field with the generated SQL string and a `result` field with the query execution result.
4. IF the `prompt` field is absent or contains only whitespace characters in a POST request to `/api/mcp/query`, THEN THE MCP_Bridge SHALL return an HTTP 400 JSON response containing an `error` field with a message indicating the missing or empty `prompt` field, without executing any SQL.
5. IF the `session_id` provided in a POST request to `/api/mcp/query` does not correspond to an active session, THEN THE MCP_Bridge SHALL return an HTTP 404 JSON response containing an `error` field indicating the session was not found, without executing any SQL.
6. IF the NL_Translator fails to produce a SQL statement from the given `prompt`, THEN THE MCP_Bridge SHALL return an HTTP 422 JSON response containing an `error` field indicating translation failure, without executing any SQL.
7. THE MCP_Bridge SHALL enforce the same Query_Sanitizer rules on any SQL executed via the MCP endpoint as on SQL submitted through the Query_Terminal.

---

### Requirement 8: Schema and Log Autopsy Diff Tool

**User Story:** As a developer, I want to compare two uploaded session snapshots to identify schema mutations, missing rows, and new error spikes, so that I can pinpoint what changed between a healthy state and a crash.

#### Acceptance Criteria

1. WHEN a user saves a Session's current state, THE Stitch_Engine SHALL create a named Snapshot recording: all SQLite table names, column names, and declared column types currently mounted in the Session; and the count of LogRecords per severity level (DEBUG, INFO, WARN, ERROR, FATAL, UNPARSED) for each uploaded log file. Snapshot names SHALL be between 1 and 64 characters long and SHALL contain only alphanumeric characters, hyphens, and underscores.
2. WHEN a user selects two Snapshots (designated Snapshot A and Snapshot B) in the Autopsy_Window, THE Autopsy_Tool SHALL compute and display: tables present in B but not in A (added), tables present in A but not in B (removed), columns present in B's table but not in A's same-named table (added columns), columns present in A's table but not in B's same-named table (removed columns), columns present in both A and B whose declared type differs (type-changed columns), and the per-severity LogRecord count delta defined as (count in B) − (count in A) for each severity level across each log file.
3. WHEN THE Autopsy_Tool computes a diff between Snapshot A and Snapshot B, THE Autopsy_Window SHALL apply a green background to added items, a red background to removed items, and an amber background to type-changed columns.
4. WHEN a user initiates an autopsy diff and either referenced Snapshot no longer exists, THE Autopsy_Tool SHALL display an error message in the Autopsy_Window naming the missing Snapshot and SHALL NOT produce or display any partial diff output.
5. WHEN THE Autopsy_Tool computes a diff between Snapshot A and Snapshot B, it SHALL identify an "error spike" as any severity level in any log file whose (count in B) − (count in A) delta exceeds +10, and SHALL list all such spikes in an "Error Spikes" section displayed above all other diff output in the Autopsy_Window.

---

### Requirement 9: Live Heartbeat Monitor

**User Story:** As a developer, I want a live metrics widget showing query execution time, rows stitched, and parser health, so that I can monitor the system's performance in real time.

#### Acceptance Criteria

1. WHEN a query execution completes, THE Heartbeat_Monitor SHALL append the execution time of that query to a scrolling line graph displaying the 60 most recent measurements, with the x-axis representing the sequence of the last 60 queries and the y-axis representing execution time in milliseconds starting from 0, without requiring a page reload.
2. WHEN a query execution completes, THE Heartbeat_Monitor SHALL increment the "rows stitched" counter by the number of rows returned by that query, accumulating across all queries executed since the Session was initiated or the page was last loaded.
3. THE Heartbeat_Monitor SHALL display a "parser health" indicator that is GREEN when all log files uploaded in the current Session parsed with zero UNPARSED LogRecords, AMBER when any uploaded file contains between 1% and 10% UNPARSED LogRecords inclusive, and RED when any uploaded file exceeds 10% UNPARSED LogRecords; if no log files have been uploaded in the current Session, the indicator SHALL display GREEN.
4. WHEN the DuckDB_Connector experiences a query execution error, THE Heartbeat_Monitor SHALL increment a visible error counter by 1 and render the graph data point for that query in red; the error counter SHALL reset to 0 when the Session is initiated or the page is last loaded, and SHALL display values between 0 and 999 inclusive, showing "999+" for any count exceeding 999.
5. WHILE no query has been executed in the current Session, THE Heartbeat_Monitor SHALL display the scrolling line graph as a flat line at 0 milliseconds, the "rows stitched" counter at 0, and the error counter at 0.

---

### Requirement 10: Win95 / CRT Terminal UI

**User Story:** As a hackathon judge, I want the application to look and feel like a 1990s Windows 95 CRT hacker terminal, so that the nostalgic aesthetic matches the Frankenstein hackathon theme.

#### Acceptance Criteria

1. THE NecroQuery UI SHALL render all windows as draggable, minimizable browser panels with beveled borders, a title bar with close/minimize controls, and a classic Win95 grey color scheme.
2. THE NecroQuery UI SHALL render a persistent retro taskbar at the bottom of the viewport listing all open windows with their titles.
3. WHEN a user clicks a minimized window's entry in the taskbar, THE NecroQuery UI SHALL restore that window to its previous position and size.
4. THE NecroQuery UI SHALL apply a CRT scanline overlay effect using CSS — implemented as a repeating horizontal line pattern rendered above all other content — to the full viewport.
5. THE NecroQuery UI SHALL implement all layout and styling using plain HTML5, Vanilla JavaScript, and custom CSS, without importing any external CSS framework or JavaScript UI library.
6. THE NecroQuery UI SHALL use the font family "Courier New", with the browser's default monospace font as fallback, for all query input fields and result grid cells.
7. WHEN a draggable window is dragged beyond the viewport boundary, THE NecroQuery UI SHALL constrain the window position so that the full height of the title bar remains within the viewport bounds on all four edges.
8. WHEN a user clicks on a window, THE NecroQuery UI SHALL bring that window to the front by assigning it the highest z-index among all open windows.

---

### Requirement 11: Demo Mode (1-Click Crash Scenario)

**User Story:** As a hackathon judge, I want to launch a one-click demo that loads a pre-built e-commerce crash scenario, so that I can evaluate the full NecroQuery workflow without supplying my own files.

#### Acceptance Criteria

1. WHEN a user clicks the "Demo Mode" button, THE Stitch_Engine SHALL load pre-bundled sample files `store.sqlite` and `payment_gateway.log` into a new Session within 3 seconds, without requiring any file upload.
2. IF the pre-bundled files fail to load during Demo Mode activation, THEN THE Stitch_Engine SHALL display an error message indicating the demo assets are unavailable and SHALL NOT create a new Session.
3. WHEN Demo Mode activates, THE Stitch_Upload_Window SHALL display the schema of `store.sqlite` and the detected log patterns of `payment_gateway.log` as if the user had uploaded them manually, within 3 seconds of the Session being created.
4. WHEN Demo Mode activates, THE Query_Terminal SHALL pre-populate the query input field with a sample cross-source SQL query joining `store.users` with `payment_gateway.log_entries` on `user_id`.
5. THE pre-bundled `store.sqlite` SHALL contain at least the tables `users` (columns: `id`, `email`, `created_at`) and `orders` (columns: `id`, `user_id`, `status`, `amount`, `created_at`).
6. THE pre-bundled `payment_gateway.log` SHALL contain at least 50 LogRecords including at least 10 with severity `ERROR` referencing `user_id` values that each match an `id` present in the `store.sqlite` `users` table.

---

### Requirement 12: Query Result Export

**User Story:** As a developer, I want to export query results to CSV or as a SQL rollback script, so that I can share findings or restore data outside the application.

#### Acceptance Criteria

1. WHEN a user clicks the "Export CSV" button after a query that returned one or more rows, THE Query_Terminal SHALL generate and trigger a browser download of a `.csv` file containing the complete result set with column headers on the first row, including all rows without truncation.
2. WHEN a user clicks the "Export Rollback SQL" button after a query that returned one or more rows, THE Query_Terminal SHALL generate a downloadable `.sql` file containing one `INSERT INTO <table> (<columns>) VALUES (<values>)` statement per result row, where: string values are enclosed in single quotes with any internal single-quote character escaped as two consecutive single quotes, `NULL` database values are rendered as the unquoted keyword `NULL`, and numeric values are rendered unquoted; if the query spans multiple tables, the INSERT statements SHALL use the primary table named in the `FROM` clause.
3. IF the query result set is empty, THEN THE Query_Terminal SHALL disable both export buttons and display a tooltip stating "No data to export".
4. THE CSV export file SHALL use UTF-8 encoding and SHALL quote any field value containing a comma, double-quote, or newline character using standard RFC 4180 CSV escaping.
5. THE SQL rollback export file SHALL use UTF-8 encoding.

---

### Requirement 13: Code Architecture and Module Separation

**User Story:** As a developer, I want all business logic cleanly separated inside the `stitch_engine/` Django app, so that the codebase is maintainable and testable in isolation.

#### Acceptance Criteria

1. THE Stitch_Engine SHALL be implemented as a Django application named `stitch_engine` with the following module files defining the named classes: `parsers.py` (defining Log_Parser and Pretty_Printer), `connector.py` (defining DuckDB_Connector and Query_Sanitizer), `nl_translator.py` (defining NL_Translator), and `autopsy.py` (defining Autopsy_Tool).
2. THE Stitch_Engine SHALL expose all browser-facing functionality exclusively through Django view endpoints; no conditional logic, data transformation, or query construction SHALL reside in template files or static JavaScript files.
3. THE Stitch_Engine modules SHALL have no circular imports between `parsers.py`, `connector.py`, `nl_translator.py`, and `autopsy.py`, verifiable by importing each module independently in a Python interpreter without raising `ImportError` or `CircularImportError`.
4. All imports between `parsers.py`, `connector.py`, `nl_translator.py`, and `autopsy.py` SHALL use relative import syntax (e.g., `from .parsers import LogRecord`) rather than absolute package paths.

---

### Requirement 14: Testing — Log Parser Property-Based Tests

**User Story:** As a developer, I want property-based tests covering the Log_Parser and Query_Sanitizer, so that edge cases and adversarial inputs are caught automatically.

#### Acceptance Criteria

1. THE test suite SHALL use `pytest`, `pytest-django`, and `hypothesis` as the testing framework.
2. THE test suite SHALL, for each Hypothesis-generated non-empty string of at most 10,000 characters used as a synthetic log line, assert that the Log_Parser returns exactly one LogRecord per input line (invariant: input line count equals output LogRecord count).
3. THE test suite SHALL, for each Hypothesis-generated list of up to 1,000 valid LogRecords, assert that parsing the Pretty_Printer output of that list produces a LogRecord list whose entries are identical to the originals in all named LogRecord fields (`timestamp`, `severity`, `user_id`, and `message`).
4. THE Query_Sanitizer SHALL return a sanitization result value of either `allowed` or `rejected`, with no other result states.
5. THE test suite SHALL, for each Hypothesis-generated SQL query string of at most 10,000 characters that contains at least one keyword from the Query_Sanitizer's configured disallowed-keyword list, assert that the Query_Sanitizer returns `rejected`.
6. THE test suite SHALL, for each Hypothesis-generated SQL query string of at most 10,000 characters that contains no keyword from the disallowed-keyword list and no file-system path token (a substring matching the pattern of a Unix path separator `/`, a Windows path separator `\`, or a relative path prefix `./` or `../`), assert that the Query_Sanitizer returns `allowed`.

---

### Requirement 15: Backend Technology Constraints

**User Story:** As the development team, I want the backend to use a specific, approved technology stack, so that the submission complies with hackathon rules and the architecture is well-defined.

#### Acceptance Criteria

1. THE Stitch_Engine SHALL be implemented using Python 3.11 or later within the Python 3.x release line.
2. THE Stitch_Engine SHALL use Django 4.2 or later as the web framework, covering HTTP routing, view handling, and project configuration; no alternative Python web framework SHALL be introduced.
3. THE DuckDB_Connector SHALL use the `duckdb` Python package (version 0.10 or later within the 0.x/1.x release line) as the sole SQL execution engine for all cross-source queries, meaning no other database driver, ORM query executor, or in-process SQL engine SHALL be used to execute queries against user data sources.
4. WHEN the Heartbeat_Monitor delivers metric updates to connected clients, THE Stitch_Engine SHALL implement that delivery using Django Channels WebSocket consumers or long-poll async Django views.
5. THE Stitch_Engine SHALL NOT introduce any third-party real-time messaging or push library other than Django Channels for client metric delivery.

---

### Requirement 16: Frontend Technology Constraints

**User Story:** As the development team, I want the frontend to use only plain web technologies, so that the submission has no framework dependencies and the Win95 aesthetic is fully hand-crafted.

#### Acceptance Criteria

1. THE NecroQuery UI SHALL be implemented using HTML5, Vanilla JavaScript (ES2020 or later), and custom CSS only, with no build-time transpilation or bundling tool required to serve the frontend assets.
2. THE NecroQuery UI SHALL NOT import or bundle React, Vue, Angular, Svelte, Tailwind CSS, Bootstrap, or any other UI component library or CSS utility framework, verifiable by their absence from all dependency manifest files (e.g., `package.json`, `requirements.txt`).
3. THE NecroQuery UI SHALL use the browser Fetch API or WebSocket API (built-in) for all backend communication; no third-party HTTP client library SHALL be included in dependency manifest files or loaded via `<script>` tags.
4. THE NecroQuery UI SHALL NOT load any JavaScript or CSS resource from an external CDN or remote URL at runtime; all assets SHALL be served from the application's own static file server.
