# NecroQuery

NecroQuery is a browser-based "data time-machine" for debugging production incidents. It stitches a relational SQLite database and unstructured Unix `.log` files into one in-memory DuckDB session, so you can query both with SQL or plain English.

Built for the Kiroween 2026 Hackathon (Frankenstein category).

## Features

- Upload SQLite databases and `.log` files into an isolated session
- Query both sources at once with SQL or plain English
- Compare two session snapshots with the schema-diff autopsy tool
- Demo mode with sample files (simulated e-commerce checkout crash)
- Win95 / CRT hacker-terminal UI

## Stack

- Python / Django 4.2 / Django Channels
- DuckDB in-memory engine
- Vanilla JavaScript + HTML5 frontend
- Optional OpenAI backend for the natural-language-to-SQL translator (falls back to a mock backend when `OPENAI_API_KEY` is not set)

## Project structure

- `necroquery/` - Django project settings, URLs, and ASGI routing
- `stitch_engine/` - core logic: parsers, DuckDB connector, NL translator, autopsy, WebSocket consumers
- `frontend/` - static UI (HTML, CSS, JS)
- `tests/` - pytest suite
- `.kiro/` - specs and steering docs

## Getting started

```bash
python -m venv .venv
. .venv/bin/activate        # Windows: .venv/Scripts/activate
pip install -r requirements.txt
python manage.py migrate
python manage.py runserver
```

Environment variables (all optional for local development):

- `DJANGO_SECRET_KEY` - Django secret key
- `DEBUG` - `True` by default
- `OPENAI_API_KEY` - enables the OpenAI NL-to-SQL backend
- `NL_TRANSLATOR_MODEL` - defaults to `gpt-4o-mini`

## Tests

```bash
pytest
```

## License

See `LICENSE`.
