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
    """Translates plain-English prompts into DuckDB-compatible SELECT queries."""

    def translate(self, prompt: str, schema: list[SchemaInfo], log_views: list[str]) -> TranslationResult:
        if not prompt or not prompt.strip():
            return TranslationResult(error='Prompt cannot be empty')

        backend = getattr(settings, 'NL_TRANSLATOR_BACKEND', 'mock')
        if backend == 'openai':
            return self._translate_openai(prompt, schema, log_views)
        return self._translate_mock(prompt, schema, log_views)

    def _build_schema_text(self, schema: list[SchemaInfo], log_views: list[str]) -> str:
        lines = ['Available tables and views:']
        for si in schema:
            for t in si.tables:
                cols = ', '.join(f'{c.name} ({c.type})' for c in t.columns)
                lines.append(f'  {si.namespace}.{t.name}({cols})')
        for lv in log_views:
            lines.append(f'  {lv}.log_entries(timestamp VARCHAR, severity VARCHAR, user_id VARCHAR, message VARCHAR)')
        return '\n'.join(lines)

    def _extract_sql(self, text: str) -> Optional[str]:
        m = re.search(r'```sql\s*(.*?)```', text, re.DOTALL | re.IGNORECASE)
        if m:
            return m.group(1).strip()
        m = re.search(r'(SELECT\s.+)', text, re.DOTALL | re.IGNORECASE)
        if m:
            return m.group(1).strip()
        return None

    def _translate_mock(self, prompt: str, schema: list[SchemaInfo], log_views: list[str]) -> TranslationResult:
        low = prompt.lower().strip()
        if len(low) < 3 or not re.search(r'[a-z]{2,}', low):
            return TranslationResult(error='Could not determine intent from ambiguous prompt')

        table_map: dict[str, tuple[str, list[str]]] = {}
        for si in schema:
            for t in si.tables:
                table_map[t.name.lower()] = (f'{si.namespace}.{t.name}', [c.name.lower() for c in t.columns])

        if not table_map and not log_views:
            return TranslationResult(error='No tables or log views loaded in the current session')

        first_log = f'{log_views[0]}.log_entries' if log_views else None

        # Cross-source join when both store tables and log views exist
        if ('fail' in low or 'error' in low or 'crash' in low or 'timeout' in low or 'join' in low) and first_log:
            if 'customers' in table_map and 'orders' in table_map:
                return TranslationResult(
                    sql=(
                        'SELECT c.id, c.name, c.email, o.status, o.total_price, l.severity, l.message '
                        'FROM store.customers c '
                        'JOIN store.orders o ON c.id = o.customer_id '
                        f"JOIN {first_log} l ON l.user_id = ('u00' || CAST(c.id AS VARCHAR)) "
                        "WHERE l.severity IN ('ERROR', 'FATAL') "
                        'LIMIT 25'
                    )
                )
            if 'users' in table_map and 'orders' in table_map:
                return TranslationResult(
                    sql=(
                        'SELECT u.id, u.email, o.status, o.amount, l.severity, l.message '
                        'FROM store.users u '
                        'JOIN store.orders o ON u.id = o.user_id '
                        f'JOIN {first_log} l ON CAST(u.id AS VARCHAR) = l.user_id '
                        "WHERE l.severity IN ('ERROR', 'FATAL') "
                        'LIMIT 25'
                    )
                )

        if ('count' in low or 'severity' in low or 'group' in low) and first_log:
            return TranslationResult(
                sql=f'SELECT severity, COUNT(*) AS entry_count FROM {first_log} GROUP BY severity ORDER BY entry_count DESC'
            )

        if ('log' in low or 'warn' in low or 'error' in low or 'fatal' in low) and first_log:
            if 'error' in low or 'fail' in low:
                return TranslationResult(
                    sql=f"SELECT timestamp, severity, user_id, message FROM {first_log} WHERE severity IN ('ERROR', 'FATAL') LIMIT 50"
                )
            return TranslationResult(sql=f'SELECT * FROM {first_log} LIMIT 50')

        # Match explicit table name mentioned in prompt
        for tname, (fqn, _) in table_map.items():
            if tname in low or tname.rstrip('s') in low:
                if 'fail' in low and 'orders' == tname:
                    return TranslationResult(sql=f"SELECT * FROM {fqn} WHERE status = 'failed' LIMIT 50")
                return TranslationResult(sql=f'SELECT * FROM {fqn} LIMIT 25')

        for si in schema:
            if si.tables:
                return TranslationResult(sql=f'SELECT * FROM {si.namespace}.{si.tables[0].name} LIMIT 20')

        if first_log:
            return TranslationResult(sql=f'SELECT * FROM {first_log} LIMIT 20')

        return TranslationResult(error='Could not resolve prompt to any mounted table or log view')

    def _translate_openai(self, prompt: str, schema: list[SchemaInfo], log_views: list[str]) -> TranslationResult:
        api_key = getattr(settings, 'NL_TRANSLATOR_API_KEY', '') or getattr(settings, 'OPENAI_API_KEY', '')
        model = getattr(settings, 'NL_TRANSLATOR_MODEL', 'gpt-4o-mini')
        if not api_key:
            return self._translate_mock(prompt, schema, log_views)
        system_prompt = (
            'You are a SQL expert. Write a single DuckDB-compatible SELECT query referencing ONLY '
            'the tables, views, and columns listed below. Return ONLY SQL.\n\n'
            + self._build_schema_text(schema, log_views)
        )
        payload = json.dumps({
            'model': model,
            'messages': [
                {'role': 'system', 'content': system_prompt},
                {'role': 'user', 'content': prompt},
            ],
            'max_tokens': 500,
            'temperature': 0,
        }).encode('utf-8')
        req = urllib.request.Request(
            'https://api.openai.com/v1/chat/completions',
            data=payload,
            headers={'Content-Type': 'application/json', 'Authorization': f'Bearer {api_key}'},
            method='POST',
        )
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                data = json.loads(resp.read().decode('utf-8'))
            text = data['choices'][0]['message']['content']
            sql = self._extract_sql(text)
            if not sql or not re.match(r'^\s*SELECT\b', sql, re.IGNORECASE):
                return TranslationResult(error='LLM did not return a SELECT statement')
            return TranslationResult(sql=sql)
        except Exception as e:
            logger.warning('OpenAI NL translation failed (%s), falling back to rule-based translator', e)
            return self._translate_mock(prompt, schema, log_views)
