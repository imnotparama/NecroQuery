"""
stitch_engine/nl_translator.py
Owns: NL_Translator class, TranslationResult dataclass.

Responsibilities:
- Convert plain-English prompts into DuckDB-compatible SQL SELECT queries.
- Include all mounted table/view/column names as context in the LLM prompt.
- Return a structured TranslationResult — never a bare string or exception.
- Never produce a partial or syntactically invalid SQL string.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

from .connector import SchemaInfo

# TODO: implement NL_Translator, TranslationResult
