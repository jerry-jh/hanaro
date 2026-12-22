from unittest.mock import Mock

import pytest
from requests import Response
from requests.exceptions import ConnectionError, HTTPError, Timeout
from web3 import HTTPProvider

from app.config import Settings
from app.database import normalize_database_url, make_engine
from app.rpc import ReadRetryHTTPProvider, RpcReadError


def http_failure(status, retry_after=None):
    response = Response()
    response.status_code = status
    if retry_after is not None:
        response.headers['Retry-After'] = str(retry_after)
    return HTTPError('sensitive URL must not be exposed', response=response)


@pytest.mark.parametrize('failure,reason', [
    (http_failure(429), 'rate_limited'), (Timeout('private endpoint'), 'timeout'),
    (ConnectionError('private endpoint'), 'network'), (http_failure(503), 'http_unavailable'),
])
def test_bounded_read_retries_preserve_method_and_block(monkeypatch, failure, reason):
    transport = Mock(side_effect=[failure, failure, failure])
    monkeypatch.setattr(HTTPProvider, 'make_request', transport)
    sleep = Mock()
    monkeypatch.setattr('app.rpc.time.sleep', sleep)
    provider = ReadRetryHTTPProvider('http://unused', min_interval=0)
    assert provider.exception_retry_configuration is None
    params = [{'to': '0x' + '1'*40, 'data': '0xab'}, '0x1234']
    with pytest.raises(RpcReadError) as caught:
        provider.make_request('eth_call', params)
    assert caught.value.reason == reason and 'sensitive' not in str(caught.value)
    assert transport.call_count == 3
    assert all(call.args == ('eth_call', params) for call in transport.call_args_list)
    assert [c.args[0] for c in sleep.call_args_list if c.args[0] > 0] == [0.5, 1.0]


def test_json_rate_limit_recovers_without_caching(monkeypatch):
    transport = Mock(side_effect=[{'error': {'code': -32005, 'message': 'rate limit'}},
                                  {'result': '0x1'}, {'result': '0x2'}])
    monkeypatch.setattr(HTTPProvider, 'make_request', transport)
    monkeypatch.setattr('app.rpc.time.sleep', lambda _: None)
    p = ReadRetryHTTPProvider('http://unused', min_interval=0)
    assert p.make_request('eth_blockNumber', []) == {'result': '0x1'}
    assert p.make_request('eth_blockNumber', []) == {'result': '0x2'}
    assert transport.call_count == 3


@pytest.mark.parametrize('method', ['eth_getTransactionCount', 'eth_getTransactionReceipt',
    'eth_getTransactionByHash', 'eth_sendRawTransaction', 'eth_sendTransaction', 'eth_estimateGas'])
def test_transaction_lifecycle_never_retried(monkeypatch, method):
    transport = Mock(side_effect=Timeout('transport outcome unknown'))
    monkeypatch.setattr(HTTPProvider, 'make_request', transport)
    p = ReadRetryHTTPProvider('http://unused')
    with pytest.raises(Timeout):
        p.make_request(method, ['opaque unchanged argument'])
    assert transport.call_count == 1


def test_contract_revert_and_http_auth_failure_are_not_retried(monkeypatch):
    revert = {'error': {'code': 3, 'message': 'execution reverted', 'data': '0xdeadbeef'}}
    transport = Mock(side_effect=[revert, http_failure(401)])
    monkeypatch.setattr(HTTPProvider, 'make_request', transport)
    p = ReadRetryHTTPProvider('http://unused', min_interval=0)
    assert p.make_request('eth_call', []) == revert
    with pytest.raises(RpcReadError, match='http_rejected'):
        p.make_request('eth_call', [])
    assert transport.call_count == 2


def test_retry_after_larger_than_budget_stops(monkeypatch):
    transport = Mock(side_effect=http_failure(429, 60))
    monkeypatch.setattr(HTTPProvider, 'make_request', transport)
    p = ReadRetryHTTPProvider('http://unused')
    with pytest.raises(RpcReadError, match='rate_limited'):
        p.make_request('eth_getLogs', [])
    assert transport.call_count == 1


def test_consecutive_reads_respect_process_interval(monkeypatch):
    clock = [0.0]
    times = []
    monkeypatch.setattr('app.rpc.time.monotonic', lambda: clock[0])
    monkeypatch.setattr('app.rpc.time.sleep', lambda seconds: clock.__setitem__(0, clock[0] + seconds))
    def request(*args):
        times.append(clock[0])
        return {'result': '0x0'}
    monkeypatch.setattr(HTTPProvider, 'make_request', request)
    p = ReadRetryHTTPProvider('http://unused', min_interval=0.2)
    for _ in range(5):
        p.make_request('eth_getBalance', ['unchanged', '0x1'])
    assert times == pytest.approx([0, 0.2, 0.4, 0.6, 0.8])


@pytest.mark.parametrize('field,value', [('chain_rpc_read_retries', 4), ('chain_rpc_timeout', 0),
    ('chain_rpc_backoff', float('nan')), ('chain_rpc_min_interval', -1)])
def test_rpc_settings_bounds(field, value):
    with pytest.raises(ValueError):
        Settings(**{field: value})


@pytest.mark.parametrize('scheme', ['postgres', 'postgresql', 'postgresql+psycopg'])
def test_railway_url_normalization_without_connecting(scheme):
    from sqlalchemy.engine import make_url
    raw = f'{scheme}://test:p%40ss%2Fword@db.railway.internal:5432/test?sslmode=require'
    url = make_url(normalize_database_url(raw))
    assert url.drivername == 'postgresql+psycopg'
    assert url.password == 'p@ss/word' and url.query['sslmode'] == 'require'
    engine = make_engine(raw)
    assert engine.dialect.driver == 'psycopg'
    engine.dispose()
