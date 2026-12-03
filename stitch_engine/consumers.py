"""stitch_engine/consumers.py"""
from __future__ import annotations

import asyncio
import json
import logging

from channels.generic.websocket import AsyncWebsocketConsumer

from .session_registry import registry
from .autopsy import autopsy_tool

logger = logging.getLogger(__name__)


def _schema_payload(schemas):
    return [
        {
            'namespace': s.namespace,
            'tables': [
                {'name': t.name, 'columns': [{'name': c.name, 'type': c.type} for c in t.columns]}
                for t in s.tables
            ]
        }
        for s in schemas
    ]


class SessionConsumer(AsyncWebsocketConsumer):
    session_id = None
    _query_count = 0
    _error_count = 0
    _total_rows = 0
    _last_ms = 0.0
    _sweep_task = None

    async def connect(self):
        await self.accept()
        record = await asyncio.to_thread(registry.create, self.channel_name)
        self.session_id = record.session_id
        await self.send_json({'type': 'connected', 'session_id': self.session_id})
        self._sweep_task = asyncio.create_task(self._sweep_loop())
        logger.info('WS connected: session=%s', self.session_id)

    async def disconnect(self, code):
        if self._sweep_task:
            self._sweep_task.cancel()
        if self.session_id:
            await asyncio.to_thread(registry.terminate, self.session_id)
        logger.info('WS disconnected: session=%s code=%s', self.session_id, code)

    async def receive(self, text_data=None, bytes_data=None):
        if not text_data:
            return
        try:
            msg = json.loads(text_data)
        except json.JSONDecodeError:
            await self.send_error('Invalid JSON')
            return

        msg_type = msg.get('type', '')
        registry.touch(self.session_id)

        handlers = {
            'query': self.handle_query,
            'nl_query': self.handle_nl_query,
            'confirm_nl': self.handle_confirm_nl,
            'save_snapshot': self.handle_save_snapshot,
            'diff_snapshots': self.handle_diff_snapshots,
            'demo_mode': self.handle_demo_mode,
        }
        handler = handlers.get(msg_type)
        if handler:
            await handler(msg)
        else:
            logger.warning('Unknown message type: %s', msg_type)

    async def handle_query(self, msg):
        sql = msg.get('sql', '').strip()
        if not sql:
            await self.send_error('Empty query')
            return
        rec = registry.get(self.session_id)
        if not rec:
            await self.send_error('Session not found')
            return
        from .connector import Query_Sanitizer
        san = Query_Sanitizer().sanitize(sql, self.session_id)
        if san.is_rejected:
            self._error_count += 1
            await self.send_error(san.reason or 'Query rejected by security filter')
            await self.send_heartbeat()
            return
        result = await asyncio.to_thread(rec.connector.execute, self.session_id, sql)
        if result.error:
            self._error_count += 1
            await self.send_error(result.error)
        else:
            self._query_count += 1
            self._total_rows += result.total_rows
            self._last_ms = result.duration_ms
            await self.send_json({
                'type': 'result',
                'columns': result.columns,
                'rows': result.rows,
                'truncated': result.truncated,
                'total_rows': result.total_rows,
                'duration_ms': result.duration_ms,
            })
        await self.send_heartbeat()

    async def handle_nl_query(self, msg):
        prompt = msg.get('prompt', '').strip()
        if not prompt:
            await self.send_error('Empty prompt')
            return
        rec = registry.get(self.session_id)
        if not rec:
            await self.send_error('Session not found')
            return
        schemas = await asyncio.to_thread(rec.connector.get_schema, self.session_id)
        from .nl_translator import NL_Translator
        log_views = await asyncio.to_thread(rec.connector.get_log_views, self.session_id)
        result = await asyncio.to_thread(NL_Translator().translate, prompt, schemas, log_views)
        if result.error or not result.sql:
            await self.send_error(result.error or 'Could not generate SQL')
            return
        await self.send_json({'type': 'nl_preview', 'sql': result.sql})

    async def handle_confirm_nl(self, msg):
        await self.handle_query({'sql': msg.get('sql', '')})

    async def handle_save_snapshot(self, msg):
        name = msg.get('name', '').strip()
        if not name:
            await self.send_error('Snapshot name required')
            return
        rec = registry.get(self.session_id)
        if not rec:
            await self.send_error('Session not found')
            return
        try:
            snap = await asyncio.to_thread(autopsy_tool.save_snapshot, self.session_id, name, rec.connector)
            rec.snapshots[name] = snap
            await self.send_json({'type': 'snapshot_saved', 'name': snap.name})
        except ValueError as e:
            await self.send_error(str(e))

    async def handle_diff_snapshots(self, msg):
        name_a = msg.get('a', '')
        name_b = msg.get('b', '')
        rec = registry.get(self.session_id)
        if not rec:
            await self.send_error('Session not found')
            return
        snap_a = rec.snapshots.get(name_a)
        snap_b = rec.snapshots.get(name_b)
        if not snap_a:
            await self.send_error(f'Snapshot not found: {name_a}')
            return
        if not snap_b:
            await self.send_error(f'Snapshot not found: {name_b}')
            return
        diff = await asyncio.to_thread(autopsy_tool.diff, snap_a, snap_b)
        def e(d):
            return {'kind': d.kind, 'label': d.label, 'detail': d.detail, 'is_spike': d.is_spike}
        await self.send_json({
            'type': 'diff_result',
            'diff': {
                'error_spikes': [e(d) for d in diff.error_spikes],
                'added_tables': [e(d) for d in diff.added_tables],
                'removed_tables': [e(d) for d in diff.removed_tables],
                'column_changes': [e(d) for d in diff.column_changes],
                'log_deltas': [e(d) for d in diff.log_deltas],
            }
        })

    async def handle_demo_mode(self, msg):
        from pathlib import Path
        from django.conf import settings
        from .parsers import Log_Parser
        base = Path(settings.BASE_DIR) / 'demo_assets'
        sqlite_path = base / 'store.sqlite'
        log_path = base / 'payment_gateway.log'
        rec = registry.get(self.session_id)
        if not rec:
            await self.send_error('Session not found')
            return
        errors = []
        if sqlite_path.exists():
            try:
                await asyncio.to_thread(rec.connector.attach_sqlite, self.session_id, str(sqlite_path), 'store')
                rec.sqlite_count += 1
            except Exception as e:
                errors.append(f'SQLite: {e}')
        else:
            errors.append('Demo SQLite not found — run: python demo_assets/generate_fixtures.py')
        if log_path.exists():
            try:
                records, _ = await asyncio.to_thread(Log_Parser().parse_file, log_path)
                await asyncio.to_thread(rec.connector.register_log_view, self.session_id, records, 'payment_gateway')
                rec.log_count += 1
            except Exception as e:
                errors.append(f'Log: {e}')
        else:
            errors.append('Demo log not found — run: python demo_assets/generate_fixtures.py')
        schemas = await asyncio.to_thread(rec.connector.get_schema, self.session_id)
        await self.send_json({
            'type': 'schema_update',
            'schema': _schema_payload(schemas),
            'log_views': ['payment_gateway'],
        })
        if errors:
            await self.send_error(' | '.join(errors))
        else:
            demo_sql = (
                'SELECT c.id, c.name, c.email, o.status, o.total_price, l.severity, l.message '
                'FROM store.customers c '
                'JOIN store.orders o ON c.id = o.customer_id '
                "JOIN payment_gateway.log_entries l ON l.user_id = ('u00' || CAST(c.id AS VARCHAR)) "
                "WHERE l.severity IN ('ERROR', 'FATAL') LIMIT 25"
            )
            await self.send_json({'type': 'demo_query', 'sql': demo_sql})
            await self.handle_query({'sql': demo_sql})

    async def send_json(self, data):
        await self.send(text_data=json.dumps(data))

    async def send_error(self, message):
        await self.send_json({'type': 'error', 'message': message})

    async def send_heartbeat(self):
        rec = registry.get(self.session_id)
        try:
            health = rec.connector.get_parser_health(self.session_id) if rec else 'GREEN'
        except Exception:
            health = 'GREEN'
        await self.send_json({
            'type': 'heartbeat',
            'metrics': {
                'last_query_ms': self._last_ms,
                'rows_stitched': self._total_rows,
                'error_count': self._error_count,
                'parser_health': health,
            }
        })

    async def _sweep_loop(self):
        while True:
            await asyncio.sleep(60)
            await asyncio.to_thread(registry.sweep)
