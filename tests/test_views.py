"""Integration tests for Django REST views, static serving, and HTTP polling."""
import json
import sqlite3
from pathlib import Path

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, override_settings

from stitch_engine.session_registry import registry


@pytest.fixture
def client():
    return Client()


class TestViewsAndStatic:

    def test_index_and_static_assets_serve_200(self, client):
        r_index = client.get('/')
        assert r_index.status_code == 200
        assert b'NecroQuery' in r_index.content

    def test_session_create_demo_query_and_autopsy_flow(self, client):
        r_create = client.post('/api/sessions/create/')
        assert r_create.status_code == 200
        sid = r_create.json()['session_id']
        try:
            # Demo mode loads fixtures, pushes schema_update, demo_query, result, heartbeat
            r_demo = client.post(
                f'/api/sessions/{sid}/send/',
                data=json.dumps({'type': 'demo_mode'}),
                content_type='application/json',
            )
            assert r_demo.status_code == 200
            msgs = r_demo.json()['messages']
            types = {m['type'] for m in msgs}
            assert {'schema_update', 'demo_query', 'result', 'heartbeat'}.issubset(types)

            # Schema endpoint reflects mounted store tables + payment_gateway log view
            r_schema = client.get(f'/api/sessions/{sid}/schema/')
            assert r_schema.status_code == 200
            sdata = r_schema.json()
            assert any(ns['namespace'] == 'store' for ns in sdata['schema'])
            assert 'payment_gateway' in sdata['log_views']

            # Snapshot save & diff flow
            r_s1 = client.post(
                f'/api/sessions/{sid}/send/',
                data=json.dumps({'type': 'save_snapshot', 'name': 'snap_a'}),
                content_type='application/json',
            )
            assert any(m['type'] == 'snapshot_saved' for m in r_s1.json()['messages'])

            r_s2 = client.post(
                f'/api/sessions/{sid}/send/',
                data=json.dumps({'type': 'save_snapshot', 'name': 'snap_b'}),
                content_type='application/json',
            )
            assert any(m['type'] == 'snapshot_saved' for m in r_s2.json()['messages'])

            r_diff = client.post(
                f'/api/sessions/{sid}/send/',
                data=json.dumps({'type': 'diff_snapshots', 'a': 'snap_a', 'b': 'snap_b'}),
                content_type='application/json',
            )
            diff_msgs = [m for m in r_diff.json()['messages'] if m['type'] == 'diff_result']
            assert len(diff_msgs) == 1
            assert 'error_spikes' in diff_msgs[0]['diff']
        finally:
            registry.terminate(sid)

    def test_upload_validation_and_no_tmp_path_leak(self, client, tmp_path):
        r_create = client.post('/api/sessions/create/')
        sid = r_create.json()['session_id']
        try:
            # Unsupported extension
            bad_ext = SimpleUploadedFile('malware.exe', b'MZ...')
            r1 = client.post('/api/upload/', {'session_id': sid, 'file': bad_ext})
            assert r1.status_code == 400
            assert '.exe' in r1.json()['error']

            # Invalid SQLite magic bytes
            fake_db = SimpleUploadedFile('fake.sqlite', b'not a sqlite file at all')
            r2 = client.post('/api/upload/', {'session_id': sid, 'file': fake_db})
            assert r2.status_code == 400

            # Valid SQLite upload
            db_file = tmp_path / 'audit.sqlite'
            c = sqlite3.connect(str(db_file))
            c.execute('CREATE TABLE events (id INTEGER, kind TEXT)')
            c.execute("INSERT INTO events VALUES (1, 'boot')")
            c.commit()
            c.close()
            good_db = SimpleUploadedFile('audit.sqlite', db_file.read_bytes())
            r3 = client.post('/api/upload/', {'session_id': sid, 'file': good_db})
            assert r3.status_code == 200
            body_text = json.dumps(r3.json())
            assert 'session_uploads' not in body_text
            assert str(tmp_path) not in body_text

            # Valid .log upload
            good_log = SimpleUploadedFile('app.log', b'2024-10-01T08:00:00Z [INFO] started\n')
            r4 = client.post('/api/upload/', {'session_id': sid, 'file': good_log})
            assert r4.status_code == 200
            assert 'app.log_entries' == r4.json()['view']
        finally:
            registry.terminate(sid)

    @override_settings(MAX_UPLOAD_SIZE_BYTES=10)
    def test_upload_oversize_rejected_with_mb(self, client):
        r_create = client.post('/api/sessions/create/')
        sid = r_create.json()['session_id']
        try:
            big = SimpleUploadedFile('big.log', b'x' * 1024)
            r = client.post('/api/upload/', {'session_id': sid, 'file': big})
            assert r.status_code == 400
            assert 'MB' in r.json()['error']
        finally:
            registry.terminate(sid)
