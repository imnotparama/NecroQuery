"""stitch_engine/nl_translator.py"""
from __future__ import annotations

import json
import logging
import re
import urllib.request
from dataclasses import dataclass
from typing import Optional

from django.conf import settings
from .connector import SchemaInfo

logger = logging.getLogger(__name__)


@dataclass
class TranslationResult:
    sql: Optional[str] = None
    error: Optional[str] = None

    @property
    def success(self) -> bool:
        return self.sql is not None


class NL_Translator:
    def translate(self, prompt: str, schema: list, log_views: list) -> TranslationResult:
        backend = getattr(settings, 'NL_TRANSLATOR_BACKEND', 'mock')
        if backend == 'openai':
            return self._translate_openai(prompt, schema, log_views)
        return self._translate_mock(prompt, schema, log_views)

    def _build_schema_text(self, schema, log_views):
        lines = ['Available tables and views:']
        for si in schema:
            for t in si.tables:
                cols = ', '.join(f'{c.name} ({c.type})' for c in t.columns)
                lines.append(f'  {si.namespace}.{t.name}({cols})')
        for lv in log_views:
            lines.append(f'  {lv}.log_entries(timestamp VARCHAR, severity VARCHAR, user_id VARCHAR, message VARCHAR)')
        return '\n'.join(lines)

    def _extract_sql(self, text):
        m = re.search(r'```sql\s*(.*?)```', text, re.DOTALL | re.IGNORECASE)
        if m:
            return m.group(1).strip()
        m = re.search(r'(SELECT\s.+)', text, re.DOTALL | re.IGNORECASE)
        if m:
            return m.group(1).strip()
        return None

    def _translate_mock(self, prompt, schema, log_views):
        for si in schema:
            if si.tables:
                return TranslationResult(sql=f'SELECT * FROM {si.namespace}.{si.tables[0].name} LIMIT 10')
        for lv in log_views:
            return TranslationResult(sql=f'SELECT * FROM {lv}.log_entries LIMIT 10')
        return TranslationResult(sql="SELECT 'No tables loaded yet \u2014 upload a file first' AS message")

    def _translate_openai(self, prompt, schema, log_views):
        api_key = getattr(settings, 'NL_TRANSLATOR_API_KEY', '') or getattr(settings, 'OPENAI_API_KEY', '')
        model = getattr(settings, 'NL_TRANSLATOR_MODEL', 'gpt-4o-mini')
        if not api_key:
            return self._translate_mock(prompt, schema, log_views)
        system_prompt = (
            'You are a SQL expert. Write a DuckDB-compatible SELECT query. Return ONLY SQL.\n\n'
            + self._build_schema_text(schema, log_views)
        )
        payload = json.dumps({
            'model': model,
            'messages': [
                {'role': 'system', 'content': system_prompt},
                {'role': 'user', 'content': prompt}
            ],
            'max_tokens': 500, 'temperature': 0,
        }).encode('utf-8')
        req = urllib.request.Request(
            'https://api.openai.com/v1/chat/completions', data=payload,
            headers={'Content-Type': 'application/json', 'Authorization': f'Bearer {api_key}'},
            method='POST',
        )
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                data = json.loads(resp.read().decode('utf-8'))
            text = data['choices'][0]['message']['content']
            sql = self._extract_sql(text)
            if not sql or not re.match(r'^\s*SELECT', sql, re.IGNORECASE):
                return TranslationResult(error='LLM did not return a SELECT statement')
            return TranslationResult(sql=sql)
        except Exception as e:
            return TranslationResult(error=str(e))
