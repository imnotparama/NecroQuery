"""stitch_engine/views.py"""
from __future__ import annotations

import json as _json
import logging
import secrets
import threading as _threading
from collections import defaultdict as _defaultdict
from pathlib import Path

from django.conf import settings
from django.http import JsonResponse
from django.utils.decorators import method_decorator
from django.views import View
from django.views.decorators.csrf import csrf_exempt

from .connector import Query_Sanitizer
from .parsers import Log_Parser
from .session_registry import registry

logger = logging.getLogger(__name__)

ALLOWED_EXTENSIONS = {'.sqlite', '.db', '.log'}


def _max_upload_bytes() -> int:
    return getattr(settings, 'MAX_UPLOAD_SIZE_BYTES', 100 * 1024 * 1024)

DEMO_SAMPLE_SQL = (
    'SELECT c.id, c.name, c.email, o.status, o.total_price, l.severity, l.message '
    'FROM store.customers c '
    'JOIN store.orders o ON c.id = o.customer_id '
    "JOIN payment_gateway.log_entries l ON l.user_id = ('u00' || CAST(c.id AS VARCHAR)) "
    "WHERE l.severity IN ('ERROR', 'FATAL') "
    'LIMIT 25'
)


def _serialize_schemas(schemas) -> list[dict]:
    return [
        {
            'namespace': s.namespace,
            'tables': [
                {
                    'name': t.name,
                    'columns': [{'name': c.name, 'type': c.type} for c in t.columns],
                }
                for t in s.tables
            ],
        }
        for s in schemas
    ]


def _heartbeat_payload(rec, session_id: str, duration_ms: float = 0.0, had_error: bool = False) -> dict:
    try:
        parser_health = rec.connector.get_parser_health(session_id)
    except Exception:
        parser_health = 'GREEN'
    return {
        'type': 'heartbeat',
        'metrics': {
            'last_query_ms': round(duration_ms, 2),
            'rows_stitched': rec.rows_stitched,
            'error_count': rec.error_count,
            'parser_health': parser_health,
            'had_error': had_error,
            'history': list(rec.query_history[-60:]),
        },
    }


@method_decorator(csrf_exempt, name='dispatch')
class UploadView(View):
    def post(self, request):
        session_id = request.POST.get('session_id', '').strip()
        if not session_id:
            return JsonResponse({'error': 'session_id required'}, status=400)
        rec = registry.get(session_id)
        if rec is None:
            return JsonResponse({'error': 'session not found'}, status=404)
        registry.touch(session_id)
        if 'file' not in request.FILES:
            return JsonResponse({'error': 'no file provided'}, status=400)

        uploaded = request.FILES['file']
        original_name = Path(uploaded.name or 'upload').name
        suffix = Path(original_name).suffix.lower()
        if suffix not in ALLOWED_EXTENSIONS:
            return JsonResponse(
                {'error': f'{original_name}: unsupported file extension "{suffix}"'},
                status=400,
            )
        max_size = _max_upload_bytes()
        if uploaded.size > max_size:
            size_mb = uploaded.size / (1024 * 1024)
            return JsonResponse(
                {'error': f'{original_name}: file is {size_mb:.1f} MB (max 100 MB)'},
                status=400,
            )

        max_sqlite = getattr(settings, 'MAX_SQLITE_FILES_PER_SESSION', 5)
        max_log = getattr(settings, 'MAX_LOG_FILES_PER_SESSION', 5)
        if suffix in ('.sqlite', '.db') and rec.sqlite_count >= max_sqlite:
            return JsonResponse(
                {'error': f'{original_name}: SQLite file limit ({max_sqlite}) reached'},
                status=400,
            )
        if suffix == '.log' and rec.log_count >= max_log:
            return JsonResponse(
                {'error': f'{original_name}: log file limit ({max_log}) reached'},
                status=400,
            )

        random_prefix = secrets.token_hex(16)
        dest_path = rec.tmp_dir / f'{random_prefix}_{original_name}'
        with open(dest_path, 'wb') as f:
            for chunk in uploaded.chunks():
                f.write(chunk)

        namespace = Path(original_name).stem.replace(' ', '_').replace('-', '_')
        if suffix in ('.sqlite', '.db'):
            with open(dest_path, 'rb') as f:
                magic = f.read(16)
            if not magic.startswith(b'SQLite format 3'):
                dest_path.unlink(missing_ok=True)
                return JsonResponse(
                    {'error': f'{original_name}: not a valid SQLite database'},
                    status=400,
                )
            try:
                rec.connector.attach_sqlite(session_id, str(dest_path), namespace)
                rec.sqlite_count += 1
                rec.attached_sqlites = [
                    x for x in rec.attached_sqlites if x.get('namespace') != namespace
                ]
                rec.attached_sqlites.append({'namespace': namespace, 'path': str(dest_path)})
                registry.save_state(session_id)
            except Exception as e:
                dest_path.unlink(missing_ok=True)
                return JsonResponse(
                    {'error': f'{original_name}: failed to attach database ({e})'},
                    status=400,
                )
            schemas = rec.connector.get_schema(session_id)
            log_views = rec.connector.get_log_views(session_id)
            payload_schemas = _serialize_schemas(schemas)
            push_message(session_id, {
                'type': 'schema_update',
                'schema': payload_schemas,
                'log_views': log_views,
            })
            return JsonResponse({
                'status': 'ok',
                'namespace': namespace,
                'schema': payload_schemas,
                'log_views': log_views,
            })

        parser = Log_Parser()
        records, warning = parser.parse_file(dest_path)
        try:
            rec.connector.register_log_view(session_id, records, namespace)
            rec.log_count += 1
            rec.registered_logs = [
                x for x in rec.registered_logs if x.get('view_name') != namespace
            ]
            rec.registered_logs.append({'view_name': namespace, 'path': str(dest_path)})
            registry.save_state(session_id)
        except Exception as e:
            return JsonResponse(
                {'error': f'{original_name}: failed to register log view ({e})'},
                status=400,
            )

        schemas = rec.connector.get_schema(session_id)
        log_views = rec.connector.get_log_views(session_id)
        payload_schemas = _serialize_schemas(schemas)
        push_message(session_id, {
            'type': 'schema_update',
            'schema': payload_schemas,
            'log_views': log_views,
        })
        push_message(session_id, _heartbeat_payload(rec, session_id))
        return JsonResponse({
            'status': 'ok',
            'view': f'{namespace}.log_entries',
            'records_parsed': len(records),
            'warning': warning,
            'schema': payload_schemas,
            'log_views': log_views,
        })


@method_decorator(csrf_exempt, name='dispatch')
class SchemaView(View):
    def get(self, request, session_id):
        rec = registry.get(session_id)
        if rec is None:
            return JsonResponse({'error': 'session not found'}, status=404)
        schemas = rec.connector.get_schema(session_id)
        log_views = rec.connector.get_log_views(session_id)
        return JsonResponse({
            'schema': _serialize_schemas(schemas),
            'log_views': log_views,
        })


@method_decorator(csrf_exempt, name='dispatch')
class MCPToolSchemaView(View):
    def get(self, request):
        return JsonResponse({
            'name': 'necroquery_nl_to_sql',
            'description': (
                'Translate a plain-English question into a DuckDB SQL SELECT query and '
                'optionally execute it against an active NecroQuery session.'
            ),
            'inputSchema': {
                'type': 'object',
                'properties': {
                    'prompt': {
                        'type': 'string',
                        'description': 'Plain-English question about the mounted data',
                    },
                    'session_id': {
                        'type': 'string',
                        'description': 'Active NecroQuery session identifier (optional)',
                    },
                },
                'required': ['prompt'],
            },
            'outputSchema': {
                'type': 'object',
                'properties': {
                    'sql': {
                        'type': 'string',
                        'description': 'Generated DuckDB-compatible SQL SELECT query',
                    },
                    'result': {
                        'type': 'object',
                        'description': 'Query execution result when session_id was provided',
                        'properties': {
                            'columns': {'type': 'array', 'items': {'type': 'string'}},
                            'rows': {'type': 'array', 'items': {'type': 'array'}},
                        },
                    },
                },
                'required': ['sql'],
            },
        })


@method_decorator(csrf_exempt, name='dispatch')
class MCPQueryView(View):
    def post(self, request):
        try:
            body = _json.loads(request.body)
        except Exception:
            return JsonResponse({'error': 'invalid JSON body'}, status=400)
        prompt = str(body.get('prompt', '')).strip()
        if not prompt:
            return JsonResponse({'error': 'prompt is required'}, status=400)
        session_id = str(body.get('session_id', '')).strip() or None
        rec = None
        if session_id:
            rec = registry.get(session_id)
            if rec is None:
                return JsonResponse({'error': 'session not found'}, status=404)
        schemas = rec.connector.get_schema(session_id) if rec else []
        log_views = rec.connector.get_log_views(session_id) if rec else []
        from .nl_translator import NL_Translator
        result = NL_Translator().translate(prompt, schemas, log_views)
        if result.error or not result.sql:
            return JsonResponse({'error': result.error or 'Translation failed'}, status=422)
        san = Query_Sanitizer().sanitize(result.sql, session_id or '')
        if san.is_rejected:
            return JsonResponse({'error': san.reason}, status=422)
        response: dict = {'sql': result.sql}
        if rec:
            qr = rec.connector.execute(session_id, result.sql)
            if qr.error:
                return JsonResponse({'error': qr.error}, status=422)
            response['result'] = {'columns': qr.columns, 'rows': qr.rows}
        return JsonResponse(response)


# ─── HTTP Polling transport (Vercel-compatible alternative to WebSockets) ─────

_message_queues: dict = _defaultdict(list)
_queue_lock = _threading.Lock()


def push_message(session_id: str, msg: dict) -> None:
    with _queue_lock:
        q = _message_queues[session_id]
        q.append(msg)
        if len(q) > 100:
            _message_queues[session_id] = q[-100:]


def pop_messages(session_id: str) -> list:
    with _queue_lock:
        msgs = list(_message_queues.get(session_id, []))
        _message_queues[session_id] = []
        return msgs


@method_decorator(csrf_exempt, name='dispatch')
class SessionCreateView(View):
    """POST /api/sessions/create/ — create session, return session_id"""
    def post(self, request):
        rec = registry.create('http-poll')
        push_message(rec.session_id, {'type': 'connected', 'session_id': rec.session_id})
        return JsonResponse({'session_id': rec.session_id})


@method_decorator(csrf_exempt, name='dispatch')
class PollView(View):
    """GET /api/sessions/<session_id>/poll/ — drain pending messages"""
    def get(self, request, session_id):
        rec = registry.get(session_id)
        if rec is None:
            return JsonResponse({'error': 'session not found'}, status=404)
        registry.touch(session_id)
        return JsonResponse({'messages': pop_messages(session_id)})


@method_decorator(csrf_exempt, name='dispatch')
class SendView(View):
    """POST /api/sessions/<session_id>/send/ — handle a client message"""

    def post(self, request, session_id):
        rec = registry.get(session_id)
        if rec is None:
            # On Vercel serverless, a cold worker may not have prior in-memory session state
            try:
                body_peek = _json.loads(request.body)
            except Exception:
                body_peek = {}
            if getattr(settings, 'IS_VERCEL', False) and body_peek.get('type') == 'demo_mode':
                rec = registry.create('http-poll', session_id=session_id)
            else:
                return JsonResponse({'error': 'session not found'}, status=404)

        registry.touch(session_id)
        try:
            msg = _json.loads(request.body)
        except Exception:
            return JsonResponse({'error': 'invalid JSON'}, status=400)

        t = msg.get('type', '')
        dispatch = {
            'query':          lambda: self._query(session_id, rec, msg),
            'nl_query':       lambda: self._nl_query(session_id, rec, msg),
            'confirm_nl':     lambda: self._query(session_id, rec, {'sql': msg.get('sql', '')}),
            'save_snapshot':  lambda: self._save_snapshot(session_id, rec, msg),
            'diff_snapshots': lambda: self._diff_snapshots(session_id, rec, msg),
            'demo_mode':      lambda: self._demo_mode(session_id, rec),
        }
        fn = dispatch.get(t)
        if fn:
            fn()
        else:
            return JsonResponse({'error': f'unknown type: {t}'}, status=400)
        return JsonResponse({'ok': True, 'messages': pop_messages(session_id)})

    def _push(self, sid: str, msg: dict) -> None:
        push_message(sid, msg)

    def _query(self, sid: str, rec, msg: dict) -> None:
        sql = msg.get('sql', '').strip()
        if not sql:
            self._push(sid, {'type': 'error', 'message': 'Empty query'})
            return
        san = Query_Sanitizer().sanitize(sql, sid)
        if san.is_rejected:
            rec.error_count += 1
            rec.query_history.append(0.0)
            rec.query_history = rec.query_history[-60:]
            registry.save_state(sid)
            self._push(sid, {'type': 'error', 'message': san.reason})
            self._push(sid, _heartbeat_payload(rec, sid, duration_ms=0.0, had_error=True))
            return

        result = rec.connector.execute(sid, sql)
        rec.query_history.append(round(result.duration_ms, 2))
        rec.query_history = rec.query_history[-60:]
        if result.error:
            rec.error_count += 1
            registry.save_state(sid)
            self._push(sid, {'type': 'error', 'message': result.error})
            self._push(sid, _heartbeat_payload(rec, sid, duration_ms=result.duration_ms, had_error=True))
        else:
            rec.rows_stitched += result.total_rows
            registry.save_state(sid)
            self._push(sid, {
                'type': 'result',
                'columns': result.columns,
                'rows': result.rows,
                'truncated': result.truncated,
                'total_rows': result.total_rows,
                'duration_ms': result.duration_ms,
            })
            self._push(sid, _heartbeat_payload(rec, sid, duration_ms=result.duration_ms, had_error=False))

    def _nl_query(self, sid: str, rec, msg: dict) -> None:
        prompt = msg.get('prompt', '').strip()
        if not prompt:
            self._push(sid, {'type': 'error', 'message': 'Empty prompt'})
            return
        from .nl_translator import NL_Translator
        schemas = rec.connector.get_schema(sid)
        log_views = rec.connector.get_log_views(sid)
        result = NL_Translator().translate(prompt, schemas, log_views)
        if result.error or not result.sql:
            self._push(sid, {'type': 'error', 'message': result.error or 'No SQL generated'})
            return
        self._push(sid, {'type': 'nl_preview', 'sql': result.sql})

    def _save_snapshot(self, sid: str, rec, msg: dict) -> None:
        from .autopsy import autopsy_tool
        name = msg.get('name', '').strip()
        if not name:
            self._push(sid, {'type': 'error', 'message': 'Snapshot name required'})
            return
        try:
            snap = autopsy_tool.save_snapshot(sid, name, rec.connector)
            rec.snapshots[name] = snap
            registry.save_state(sid)
            self._push(sid, {'type': 'snapshot_saved', 'name': snap.name})
        except ValueError as e:
            self._push(sid, {'type': 'error', 'message': str(e)})

    def _diff_snapshots(self, sid: str, rec, msg: dict) -> None:
        from .autopsy import autopsy_tool
        name_a, name_b = msg.get('a', ''), msg.get('b', '')
        a = rec.snapshots.get(name_a)
        b = rec.snapshots.get(name_b)
        if not a:
            self._push(sid, {'type': 'error', 'message': f'Snapshot not found: {name_a}'})
            return
        if not b:
            self._push(sid, {'type': 'error', 'message': f'Snapshot not found: {name_b}'})
            return
        diff = autopsy_tool.diff(a, b)

        def e(d):
            return {'kind': d.kind, 'label': d.label, 'detail': d.detail, 'is_spike': d.is_spike}

        self._push(sid, {
            'type': 'diff_result',
            'snapshot_a_name': name_a,
            'snapshot_b_name': name_b,
            'diff': {
                'error_spikes': [e(d) for d in diff.error_spikes],
                'added_tables': [e(d) for d in diff.added_tables],
                'removed_tables': [e(d) for d in diff.removed_tables],
                'column_changes': [e(d) for d in diff.column_changes],
                'log_deltas': [e(d) for d in diff.log_deltas],
            },
        })

    def _demo_mode(self, sid: str, rec) -> None:
        base = Path(settings.BASE_DIR) / 'demo_assets'
        errors = []
        sp = base / 'store.sqlite'
        if sp.exists():
            try:
                rec.connector.attach_sqlite(sid, str(sp), 'store')
                rec.sqlite_count = max(1, rec.sqlite_count)
                rec.attached_sqlites = [{'namespace': 'store', 'path': str(sp)}]
            except Exception as ex:
                errors.append(f'SQLite: {ex}')
        else:
            errors.append('Demo SQLite not found')

        lp = base / 'payment_gateway.log'
        if lp.exists():
            try:
                recs, _ = Log_Parser().parse_file(lp)
                rec.connector.register_log_view(sid, recs, 'payment_gateway')
                rec.log_count = max(1, rec.log_count)
                rec.registered_logs = [{'view_name': 'payment_gateway', 'path': str(lp)}]
            except Exception as ex:
                errors.append(f'Log: {ex}')
        else:
            errors.append('Demo log not found')

        rec.demo_loaded = len(errors) == 0
        registry.save_state(sid)

        schemas = rec.connector.get_schema(sid)
        log_views = rec.connector.get_log_views(sid)
        self._push(sid, {
            'type': 'schema_update',
            'schema': _serialize_schemas(schemas),
            'log_views': log_views,
        })
        if errors:
            self._push(sid, {'type': 'error', 'message': ' | '.join(errors)})
        else:
            self._push(sid, {'type': 'demo_query', 'sql': DEMO_SAMPLE_SQL})
            self._query(sid, rec, {'sql': DEMO_SAMPLE_SQL})
