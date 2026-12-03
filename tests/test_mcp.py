"""Unit & integration tests for MCP Bridge endpoints (Task 11.3)."""
import json
from pathlib import Path
from unittest.mock import patch

import pytest
from django.conf import settings
from django.test import Client, override_settings

from stitch_engine.nl_translator import TranslationResult
from stitch_engine.parsers import Log_Parser
from stitch_engine.session_registry import registry


@pytest.fixture
def client():
    return Client()


@pytest.fixture
def demo_session():
    rec = registry.create('mcp-test')
    base = Path(settings.BASE_DIR) / 'demo_assets'
    rec.connector.attach_sqlite(rec.session_id, str(base / 'store.sqlite'), 'store')
    recs, _ = Log_Parser().parse_file(base / 'payment_gateway.log')
    rec.connector.register_log_view(rec.session_id, recs, 'payment_gateway')
    yield rec
    registry.terminate(rec.session_id)


class TestMCPEndpoints:

    def test_tool_schema_returns_required_fields(self, client):
        resp = client.get('/api/mcp/tool-schema')
        assert resp.status_code == 200
        data = resp.json()
        assert data['name'] == 'necroquery_nl_to_sql'
        assert 'description' in data
        assert 'prompt' in data['inputSchema']['properties']
        assert 'session_id' in data['inputSchema']['properties']
        assert 'sql' in data['outputSchema']['properties']
        assert 'result' in data['outputSchema']['properties']

    def test_blank_prompt_returns_400(self, client):
        resp = client.post(
            '/api/mcp/query',
            data=json.dumps({'prompt': '   '}),
            content_type='application/json',
        )
        assert resp.status_code == 400
        assert 'error' in resp.json()

    def test_unknown_session_id_returns_404(self, client):
        resp = client.post(
            '/api/mcp/query',
            data=json.dumps({'prompt': 'Show orders', 'session_id': 'no-such-session'}),
            content_type='application/json',
        )
        assert resp.status_code == 404
        assert 'error' in resp.json()

    def test_translator_failure_returns_422(self, client):
        with patch('stitch_engine.nl_translator.NL_Translator.translate',
                   return_value=TranslationResult(sql=None, error='Ambiguous prompt')):
            resp = client.post(
                '/api/mcp/query',
                data=json.dumps({'prompt': 'something unparseable'}),
                content_type='application/json',
            )
        assert resp.status_code == 422
        assert 'error' in resp.json()

    def test_sanitizer_blocks_unsafe_translated_sql(self, client, demo_session):
        with patch('stitch_engine.nl_translator.NL_Translator.translate',
                   return_value=TranslationResult(sql='DROP TABLE store.orders')):
            resp = client.post(
                '/api/mcp/query',
                data=json.dumps({'prompt': 'wipe orders', 'session_id': demo_session.session_id}),
                content_type='application/json',
            )
        assert resp.status_code == 422
        assert 'Disallowed' in resp.json()['error']

    @override_settings(NL_TRANSLATOR_BACKEND='mock')
    def test_valid_prompt_without_session_returns_sql_only(self, client):
        with patch('stitch_engine.nl_translator.NL_Translator.translate',
                   return_value=TranslationResult(sql='SELECT 1 AS ok')):
            resp = client.post(
                '/api/mcp/query',
                data=json.dumps({'prompt': 'ping'}),
                content_type='application/json',
            )
        assert resp.status_code == 200
        data = resp.json()
        assert data['sql'] == 'SELECT 1 AS ok'
        assert 'result' not in data

    @override_settings(NL_TRANSLATOR_BACKEND='mock')
    def test_integration_full_chain_demo_orders(self, client, demo_session):
        resp = client.post(
            '/api/mcp/query',
            data=json.dumps({
                'prompt': 'Show failed orders with gateway errors',
                'session_id': demo_session.session_id,
            }),
            content_type='application/json',
        )
        assert resp.status_code == 200
        data = resp.json()
        assert 'sql' in data
        assert 'result' in data
        assert len(data['result']['columns']) > 0
        assert len(data['result']['rows']) > 0

    @override_settings(NL_TRANSLATOR_BACKEND='mock')
    def test_integration_full_chain_log_severity_counts(self, client, demo_session):
        resp = client.post(
            '/api/mcp/query',
            data=json.dumps({
                'prompt': 'Count log entries by severity',
                'session_id': demo_session.session_id,
            }),
            content_type='application/json',
        )
        assert resp.status_code == 200
        data = resp.json()
        assert 'COUNT(*)' in data['sql'].upper()
        assert len(data['result']['rows']) >= 2
