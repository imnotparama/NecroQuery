"""Unit tests for stitch_engine/nl_translator.py (Task 5.3)."""
import io
import json
from unittest.mock import patch

from django.test import override_settings

from stitch_engine.connector import ColumnInfo, SchemaInfo, TableInfo
from stitch_engine.nl_translator import NL_Translator


def _sample_schema():
    return [
        SchemaInfo(
            namespace='store',
            tables=[
                TableInfo(
                    name='customers',
                    columns=[ColumnInfo('id', 'INTEGER'), ColumnInfo('email', 'VARCHAR')],
                ),
                TableInfo(
                    name='orders',
                    columns=[ColumnInfo('id', 'INTEGER'), ColumnInfo('customer_id', 'INTEGER'), ColumnInfo('status', 'VARCHAR')],
                ),
            ],
        )
    ]


class _FakeResponse:
    def __init__(self, content: str):
        self._body = json.dumps({'choices': [{'message': {'content': content}}]}).encode('utf-8')

    def read(self):
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class TestNLTranslator:

    @override_settings(NL_TRANSLATOR_BACKEND='openai', NL_TRANSLATOR_API_KEY='sk-test-key')
    def test_schema_context_included_in_openai_prompt(self):
        captured = {}

        def fake_urlopen(req, timeout=20):
            captured['payload'] = json.loads(req.data.decode('utf-8'))
            return _FakeResponse('SELECT * FROM store.orders LIMIT 10')

        with patch('urllib.request.urlopen', side_effect=fake_urlopen):
            res = NL_Translator().translate('Show all orders', _sample_schema(), ['payment_gateway'])

        assert res.success
        assert res.sql == 'SELECT * FROM store.orders LIMIT 10'
        sys_msg = captured['payload']['messages'][0]['content']
        assert 'store.customers' in sys_msg
        assert 'store.orders' in sys_msg
        assert 'payment_gateway.log_entries' in sys_msg

    @override_settings(NL_TRANSLATOR_BACKEND='openai', NL_TRANSLATOR_API_KEY='sk-test-key')
    def test_non_select_llm_response_rejected(self):
        with patch('urllib.request.urlopen', return_value=_FakeResponse('DROP TABLE store.orders;')):
            res = NL_Translator().translate('Drop orders', _sample_schema(), [])
        assert not res.success
        assert res.sql is None
        assert res.error is not None

    @override_settings(NL_TRANSLATOR_BACKEND='mock')
    def test_ambiguous_or_blank_prompt_returns_error(self):
        res_blank = NL_Translator().translate('   ', _sample_schema(), [])
        assert not res_blank.success
        assert res_blank.error

        res_amb = NL_Translator().translate('???', _sample_schema(), [])
        assert not res_amb.success
        assert res_amb.error

    @override_settings(NL_TRANSLATOR_BACKEND='mock')
    def test_mock_translator_generates_cross_source_join(self):
        res = NL_Translator().translate(
            'Show failed orders with gateway errors',
            _sample_schema(),
            ['payment_gateway'],
        )
        assert res.success
        assert 'JOIN payment_gateway.log_entries' in res.sql
