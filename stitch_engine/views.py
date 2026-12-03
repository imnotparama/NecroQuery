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
