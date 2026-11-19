---
inclusion: always
---

# NecroQuery Technical Standards

These rules apply to every file in this workspace. Kiro must enforce them on every edit, review, and generation.

## 1. Backend Module Separation (`stitch_engine/`)

All business logic lives exclusively inside the `stitch_engine/` Django app. The four modules and their sole responsibilities are:

| Module | Owns |
|---|---|
| `parsers.py` | `Log_Parser` class, `Pretty_Printer` class, `LogRecord` dataclass |
| `connector.py` | `DuckDB_Connector` class, `Query_Sanitizer` class, `QueryResult` dataclass |
| `nl_translator.py` | `NL_Translator` class, `TranslationResult` dataclass |
| `autopsy.py` | `Autopsy_Tool` class, `Snapshot` dataclass, `AutopsyDiff` dataclass |

**Enforcement rules:**
- All cross-module imports within `stitch_engine/` MUST use relative syntax: `from .parsers import LogRecord`, never `from stitch_engine.parsers import LogRecord`.
- Zero circular imports are permitted. Any edit that would create a circular dependency MUST be restructured before merging.
- No business logic (conditional logic, data transformation, query construction) may appear in Django template files or static JavaScript files. Templates render; JS calls endpoints.
- Django views in `views.py` are thin coordinators only — they validate HTTP input, call one `stitch_engine/` module method, and return a response.

## 2. Frontend Technology Constraints

The frontend is hand-crafted HTML5 / ES2020+ Vanilla JavaScript / custom CSS. No exceptions.

**Strictly forbidden — never introduce:**
- React, Vue, Angular, Svelte, or any component framework
- Tailwind CSS, Bootstrap, Bulma, or any CSS utility/component library
- Webpack, Vite, Babel, or any build/transpile toolchain
- jQuery, Axios, Lodash, or any third-party JS utility library
- Any `<script src="https://...">` or `<link href="https://...">` pointing to an external CDN

**Required:**
- All JS uses ES2020+ features (optional chaining, nullish coalescing, `async/await`) natively in the browser — no transpilation.
- All backend communication uses the browser's built-in `fetch()` or `WebSocket` API.
- All assets (JS, CSS, fonts, images) are served from Django's `staticfiles` — never from an external CDN at runtime.
- The Win95/CRT aesthetic (beveled panel borders, grey `#c0c0c0` chrome, scanline overlay, `Courier New` monospace, draggable windows, retro taskbar) is implemented in `static/css/win95.css` and `static/js/windowing.js`.

## 3. DuckDB Security Sandboxing

Every DuckDB connection must be hardened. Kiro must refuse to generate code that weakens the sandbox.

**Required on every connection:**
```python
conn = duckdb.connect(database=":memory:", read_only=True)
```

**Extension allowlist** (defined in `necroquery/settings.py` as `DUCKDB_ALLOWED_EXTENSIONS`):
- Default allowlist: `[]` (no extensions). Extensions must be explicitly approved and added to the list before use.
- Any call to `conn.load_extension(name)` MUST first check that `name` is in `settings.DUCKDB_ALLOWED_EXTENSIONS`; if not, raise `PermissionError`.

**Query_Sanitizer pipeline** — must run before EVERY execution:
1. Normalize the query (strip comments, collapse whitespace, uppercase).
2. Reject if any top-level statement type is in `{DROP, DELETE, ATTACH, COPY, INSERT, UPDATE, CREATE, ALTER}`.
3. Reject if the normalized text matches any path token: `[A-Za-z]:\\`, `/etc/`, `../`, `..\`, `%2e%2e`, or leading `~/`.
4. Return `SanitizationResult(status="allowed", ...)` or `SanitizationResult(status="rejected", reason=..., offset=...)`.
5. Log all rejections at `WARNING` level with session ID and redacted query (path tokens replaced with `[REDACTED]`, truncated to 500 chars).

**File isolation:**
- Each Session's uploaded files land in `tempfile.mkdtemp(dir=settings.SESSION_UPLOAD_ROOT)` — never in a fixed or predictable path.
- The subdirectory name must contain at least 128 bits of randomness (Python's `tempfile.mkdtemp` provides this by default via `secrets`-quality entropy on modern OSes).
- The absolute path of the temp directory is NEVER sent to the browser client.

## 4. Testing Requirements

Every parser, sanitizer, and diff module requires both unit tests and property-based tests.

**Framework:** `pytest` + `pytest-django` + `hypothesis`

**Mandatory property-based tests (Hypothesis):**

| Property | Module | Invariant |
|---|---|---|
| P1: One-record-per-line | `Log_Parser` | `len(parse(lines)) == len(lines)` for all non-empty string inputs |
| P2: Round-trip fidelity | `Log_Parser` + `Pretty_Printer` | `parse(pretty_print(records)) == records` field-for-field |
| P3: Sanitizer return contract | `Query_Sanitizer` | Result is always `"allowed"` or `"rejected"`, never any other value |
| P4: 100% rejection of disallowed keywords | `Query_Sanitizer` | All queries containing a disallowed keyword return `"rejected"` |
| P5: No false positives on clean queries | `Query_Sanitizer` | Queries with no disallowed keywords and no path tokens return `"allowed"` |
| P6: CSV export round-trip | Export logic | Parsing the exported CSV reproduces the original result-set rows |

**Test file locations:**
- `tests/test_parsers.py` — Log_Parser unit + P1 + P2
- `tests/test_connector.py` — Query_Sanitizer unit + P3 + P4 + P5, DuckDB_Connector integration
- `tests/test_autopsy.py` — Autopsy_Tool unit tests
- `tests/test_nl_translator.py` — NL_Translator unit tests (mock LLM)
- `tests/test_export.py` — Export unit + P6
- `tests/test_views.py` — Django view integration tests (pytest-django)

**CI requirement:** `pytest --tb=short -q` must exit 0 before any task is marked complete.
