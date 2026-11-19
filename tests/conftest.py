"""
Shared pytest fixtures and Hypothesis profiles for the NecroQuery test suite.
"""
import pytest
from hypothesis import HealthCheck, settings

# Register Hypothesis profiles
settings.register_profile(
    'ci',
    max_examples=100,
    suppress_health_check=[HealthCheck.too_slow],
)
settings.register_profile(
    'dev',
    max_examples=20,
    suppress_health_check=[HealthCheck.too_slow],
)
settings.load_profile('ci')


@pytest.fixture(scope='session')
def django_db_setup():
    """NecroQuery uses DuckDB, not Django ORM — no DB migrations needed."""
    pass
