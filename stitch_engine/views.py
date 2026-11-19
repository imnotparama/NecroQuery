"""
stitch_engine/views.py
Owns: HTTP REST views and MCP bridge endpoints.

Responsibilities:
- POST /api/upload/           — validate and store uploaded files, trigger parsing.
- GET  /api/sessions/<id>/schema/ — return schema info for a session.
- GET  /api/mcp/tool-schema   — return the MCP tool definition JSON.
- POST /api/mcp/query         — NL-to-SQL translation + optional execution.

Views are thin coordinators: validate HTTP input, call one stitch_engine module, return response.
"""
from __future__ import annotations

from django.http import JsonResponse
from django.views import View

# TODO: implement upload, schema, MCP views
