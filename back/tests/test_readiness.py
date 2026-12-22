import pytest
from sqlalchemy import text


def set_revision(factory, revision):
    with factory.begin() as session:
        session.execute(text('CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY)'))
        session.execute(text('INSERT INTO alembic_version VALUES (:revision)'), {'revision': revision})


def test_readiness_missing_migration_is_503_health_remains_compatible(client):
    assert client.get('/health').status_code == 200
    response = client.get('/ready')
    assert response.status_code == 503
    assert response.json()['schema_status'] == 'outdated'
    assert response.json()['ready'] is False
    assert response.headers['cache-control'] == 'no-store'


@pytest.mark.parametrize('revision,expected', [('0002_chain_submission', 503), ('0003_settlement_workflow', 200)])
def test_readiness_revision_and_columns(client, db_factory, revision, expected):
    set_revision(db_factory, revision)
    response = client.get('/ready')
    assert response.status_code == expected
    assert response.json()['ready'] == (expected == 200)


def test_readiness_column_drift_and_chain_unavailable(client, db_factory, app):
    set_revision(db_factory, '0003_settlement_workflow')
    app.state.ledger_reader.status = 'unavailable'
    result = client.get('/ready')
    assert result.status_code == 503 and result.json()['schema_status'] == 'ok'
    app.state.ledger_reader.status = 'ok'
    with db_factory.begin() as session:
        # Avoid dropping an indexed column; a missing required column is enough.
        session.execute(text('ALTER TABLE settlements RENAME COLUMN gross_amount TO drifted_amount'))
    response = client.get('/ready')
    assert response.status_code == 503 and response.json()['schema_status'] == 'outdated'


def test_cors_allows_explicit_origins_and_denies_unknown(client):
    for origin in ['http://localhost:3000', 'http://localhost:3001', 'https://unapproved.invalid']:
        response = client.options('/v1/actions', headers={'Origin': origin,
            'Access-Control-Request-Method': 'POST',
            'Access-Control-Request-Headers': 'Authorization,Content-Type,Idempotency-Key'})
        if 'unapproved' in origin:
            assert response.status_code == 400
            assert 'access-control-allow-origin' not in response.headers
        else:
            assert response.status_code == 200
            assert response.headers['access-control-allow-origin'] == origin
    assert client.get('/v1/actions').status_code == 401
