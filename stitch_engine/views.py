"""stitch_engine/views.py"""
from __future__ import annotations

import json as _json
import logging
import secrets
from pathlib import Path

from django.conf import settings
from django.http import JsonResponse
from django.views import View
from django.views.decorators.csrf import csrf_exempt
from django.utils.decorators import method_decorator

from .session_registry import registry
from .connector import Query_Sanitizer
from .parsers import Log_Parser

logger = logging.getLogger(__name__)

ALLOWED_EXTENSIONS = {'.sqlite', '.db', '.log'}
MAX_SIZE = getattr(settings, 'MAX_UPLOAD_SIZE_BYTES', 100 * 1024 * 1024)


@method_decorator(csrf_exempt, name='dispatch')
class UploadView(View):
    def post(self, request):
        session_id = request.POST.get('session_id', '').strip()
        if not session_id:
            return JsonResponse({'error': 'session_id required'}, status=400)
        rec = registry.get(session_id)
        if rec is None:
            return JsonResponse({'error': 'session not found'}, status=404)
        if 'file' not in request.FILES:
            return JsonResponse({'error': 'no file provided'}, status=400)
        uploaded = request.FILES['file']
        original_name = uploaded.name or 'upload'
        suffix = Path(original_name).suffix.lower()
        if suffix not in ALLOWED_EXTENSIONS:
            return JsonResponse({'error': f'Unsupported file type: {suffix}'}, status=400)
        if uploaded.size > MAX_SIZE:
            return JsonResponse({'error': f'File too large ({uploaded.size} bytes)'}, status=400)
        max_sqlite = getattr(settings, 'MAX_SQLITE_FILES_PER_SESSION', 5)
        max_log = getattr(settings, 'MAX_LOG_FILES_PER_SESSION', 5)
        if suffix in ('.sqlite', '.db') and rec.sqlite_count >= max_sqlite:
            return JsonResponse({'error': f'SQLite file limit ({max_sqlite}) reached'}, status=400)
        if suffix == '.log' and rec.log_count >= max_log:
            return JsonResponse({'error': f'Log file limit ({max_log}) reached'}, status=400)
        random_prefix = secrets.token_hex(8)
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
                return JsonResponse({'error': 'Not a valid SQLite database'}, status=400)
            try:
                rec.connector.attach_sqlite(session_id, str(dest_path), namespace)
                rec.sqlite_count += 1
            except Exception as e:
                dest_path.unlink(missing_ok=True)
                return JsonResponse({'error': f'Failed to attach database: {e}'}, status=400)
            schemas = rec.connector.get_schema(session_id)
            return JsonResponse({'status': 'ok', 'namespace': namespace, 'schema': [
                {'namespace': s.namespace, 'tables': [
                    {'name': t.name, 'columns': [{'name': c.name, 'type': c.type} for c in t.columns]}
                    for t in s.tables]}
                for s in schemas]})
        else:
            parser = Log_Parser()
            records, warning = parser.parse_file(dest_path)
            try:
                rec.connector.register_log_view(session_id, records, namespace)
                rec.log_count += 1
            except Exception as e:
                return JsonResponse({'error': f'Failed to register log view: {e}'}, status=400)
            return JsonResponse({'status': 'ok', 'view': f'{namespace}.log_entries',
                                 'records_parsed': len(records), 'warning': warning})


@method_decorator(csrf_exempt, name='dispatch')
class SchemaView(View):
    def get(self, request, session_id):
        rec = registry.get(session_id)
        if rec is None:
            return JsonResponse({'error': 'session not found'}, status=404)
        schemas = rec.connector.get_schema(session_id)
        return JsonResponse({'schema': [
            {'namespace': s.namespace, 'tables': [
                {'name': t.name, 'columns': [{'name': c.name, 'type': c.type} for c in t.columns]}
                for t in s.tables]}
            for s in schemas]})


@method_decorator(csrf_exempt, name='dispatch')
class MCPToolSchemaView(View):
    def get(self, request):
        return JsonResponse({
            'name': 'necroquery_nl_to_sql',
            'description': 'Translate plain English to DuckDB SQL and optionally execute it.',
            'inputSchema': {'type': 'object', 'properties': {
                'prompt': {'type': 'string'},
                'session_id': {'type': 'string'}
            }, 'required': ['prompt']}
        })


@method_decorator(csrf_exempt, name='dispatch')
class MCPQueryView(View):
    def post(self, request):
        try:
            body = _json.loads(request.body)
        except Exception:
            return JsonResponse({'error': 'invalid JSON body'}, status=400)
        prompt = body.get('prompt', '').strip()
        if not prompt:
            return JsonResponse({'error': 'prompt is required'}, status=400)
        session_id = body.get('session_id', '').strip() or None
        rec = None
        if session_id:
            rec = registry.get(session_id)
            if rec is None:
                return JsonResponse({'error': 'session not found'}, status=404)
        schemas = rec.connector.get_schema(session_id) if rec else []
        from .nl_translator import NL_Translator
        result = NL_Translator().translate(prompt, schemas, [])
        if result.error or not result.sql:
            return JsonResponse({'error': result.error or 'Translation failed'}, status=422)
        san = Query_Sanitizer().sanitize(result.sql, session_id or '')
        if san.is_rejected:
            return JsonResponse({'error': san.reason}, status=422)
        response = {'sql': result.sql}
        if rec:
            qr = rec.connector.execute(session_id, result.sql)
            if qr.error:
                return JsonResponse({'error': qr.error}, status=422)
            response['result'] = {'columns': qr.columns, 'rows': qr.rows}
        return JsonResponse(response)

# ─── HTTP Polling transport (Vercel-compatible alternative to WebSockets) ─────

import threading as _threading
from collections import defaultdict as _defaultdict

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
        return JsonResponse({'ok': True})

    def _push(self, sid, msg):
        push_message(sid, msg)

    def _query(self, sid, rec, msg):
        sql = msg.get('sql', '').strip()
        if not sql:
            self._push(sid, {'type': 'error', 'message': 'Empty query'}); return
        san = Query_Sanitizer().sanitize(sql, sid)
        if san.is_rejected:
            self._push(sid, {'type': 'error', 'message': san.reason}); return
        result = rec.connector.execute(sid, sql)
        if result.error:
            self._push(sid, {'type': 'error', 'message': result.error})
        else:
            self._push(sid, {'type': 'result', 'columns': result.columns, 'rows': result.rows,
                'truncated': result.truncated, 'total_rows': result.total_rows, 'duration_ms': result.duration_ms})
        self._push(sid, {'type': 'heartbeat', 'metrics': {
            'last_query_ms': getattr(result, 'duration_ms', 0),
            'rows_stitched': getattr(result, 'total_rows', 0),
            'error_count': 1 if result.error else 0,
            'parser_health': 'RED' if result.error else 'GREEN',
        }})

    def _nl_query(self, sid, rec, msg):
        prompt = msg.get('prompt', '').strip()
        if not prompt:
            self._push(sid, {'type': 'error', 'message': 'Empty prompt'}); return
        from .nl_translator import NL_Translator
        result = NL_Translator().translate(prompt, rec.connector.get_schema(sid), [])
        if result.error or not result.sql:
            self._push(sid, {'type': 'error', 'message': result.error or 'No SQL generated'}); return
        self._push(sid, {'type': 'nl_preview', 'sql': result.sql})

    def _save_snapshot(self, sid, rec, msg):
        from .autopsy import autopsy_tool
        name = msg.get('name', '').strip()
        if not name:
            self._push(sid, {'type': 'error', 'message': 'Name required'}); return
        try:
            snap = autopsy_tool.save_snapshot(sid, name, rec.connector)
            rec.snapshots[name] = snap
            self._push(sid, {'type': 'snapshot_saved', 'name': snap.name})
        except ValueError as e:
            self._push(sid, {'type': 'error', 'message': str(e)})

    def _diff_snapshots(self, sid, rec, msg):
        from .autopsy import autopsy_tool
        a, b = rec.snapshots.get(msg.get('a','')), rec.snapshots.get(msg.get('b',''))
        if not a: self._push(sid, {'type': 'error', 'message': f"Snapshot not found: {msg.get('a')}"}); return
        if not b: self._push(sid, {'type': 'error', 'message': f"Snapshot not found: {msg.get('b')}"}); return
        diff = autopsy_tool.diff(a, b)
        def e(d): return {'kind':d.kind,'label':d.label,'detail':d.detail,'is_spike':d.is_spike}
        self._push(sid, {'type': 'diff_result', 'diff': {
            'error_spikes':[e(d) for d in diff.error_spikes],
            'added_tables':[e(d) for d in diff.added_tables],
            'removed_tables':[e(d) for d in diff.removed_tables],
            'column_changes':[e(d) for d in diff.column_changes],
            'log_deltas':[e(d) for d in diff.log_deltas],
        }})

    def _demo_mode(self, sid, rec):
        from pathlib import Path
        from django.conf import settings
        from .parsers import Log_Parser
        base = Path(settings.BASE_DIR) / 'demo_assets'
        errors = []
        sp = base / 'store.sqlite'
        if sp.exists():
            try:
                rec.connector.attach_sqlite(sid, str(sp), 'store'); rec.sqlite_count += 1
            except Exception as ex: errors.append(f'SQLite: {ex}')
        else:
            errors.append('Demo SQLite not found')
        lp = base / 'payment_gateway.log'
        if lp.exists():
            try:
                recs, _ = Log_Parser().parse_file(lp)
                rec.connector.register_log_view(sid, recs, 'payment_gateway'); rec.log_count += 1
            except Exception as ex: errors.append(f'Log: {ex}')
        else:
            errors.append('Demo log not found')
        schemas = rec.connector.get_schema(sid)
        self._push(sid, {'type': 'schema_update', 'schema': [
            {'namespace': s.namespace, 'tables': [{'name': t.name, 'columns': [
                {'name': c.name, 'type': c.type} for c in t.columns]} for t in s.tables]}
            for s in schemas], 'log_views': ['payment_gateway']})
        if errors:
            self._push(sid, {'type': 'error', 'message': ' | '.join(errors)})
        else:
            self._push(sid, {'type': 'result', 'columns': ['message'],
                'rows': [['✅ Demo loaded! Try: SELECT * FROM store.orders LIMIT 20']],
                'truncated': False, 'total_rows': 1, 'duration_ms': 0})
