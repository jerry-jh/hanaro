import json
from pathlib import Path
from unittest.mock import Mock

import pytest
from requests import Response
from requests.exceptions import ConnectionError, HTTPError, Timeout
from web3 import HTTPProvider
from web3._utils.http_session_manager import HTTPSessionManager

from app.chain import ChainUnavailable, Web3ChainGateway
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
@pytest.mark.parametrize('method,params', [
    ('eth_call', [{'to': '0x' + '1'*40, 'data': '0xab'}, '0x1234']),
    ('eth_getTransactionReceipt', ['0x' + '01'*32]),
    ('eth_getTransactionByHash', ['0x' + '01'*32]),
])
def test_bounded_read_retries_preserve_method_and_params(monkeypatch, failure, reason, method, params):
    transport = Mock(side_effect=[failure, failure, failure])
    monkeypatch.setattr(HTTPProvider, 'make_request', transport)
    sleep = Mock()
    monkeypatch.setattr('app.rpc.time.sleep', sleep)
    provider = ReadRetryHTTPProvider('http://unused', min_interval=0)
    assert provider.exception_retry_configuration is None
    with pytest.raises(RpcReadError) as caught:
        provider.make_request(method, params)
    assert caught.value.reason == reason and 'sensitive' not in str(caught.value)
    assert transport.call_count == 3
    assert all(call.args == (method, params) for call in transport.call_args_list)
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


@pytest.fixture
def gateway():
    return Web3ChainGateway(Settings(
        chain_rpc_url='http://unused',
        chain_deployment_file=Path(__file__).with_name('fixtures') / 'grant-two-bank.json',
        chain_rpc_min_interval=0,
    ))


def test_receipt_recovers_after_giwa_rate_limit(monkeypatch, gateway):
    tx_hash = '0x' + '01'*32
    block_hash = '0x' + '02'*32
    requests = []
    sleep = Mock()
    monkeypatch.setattr('app.rpc.time.sleep', sleep)

    def post(self, endpoint, data, **kwargs):
        call = json.loads(data)
        method, params = call['method'], call['params']
        requests.append((method, params))
        reply = dict(jsonrpc='2.0', id=call['id'])
        if len(requests) == 1:
            reply['error'] = {'code': -32016, 'message': 'rate limit exceeded'}
        elif method == 'eth_getTransactionReceipt':
            reply['result'] = dict(transactionHash=tx_hash, transactionIndex='0x0', blockHash=block_hash,
                                   blockNumber='0x42', status='0x1', gasUsed='0x5208',
                                   cumulativeGasUsed='0x5208', logs=[])
        elif method == 'eth_getBlockByNumber':
            reply['result'] = dict(hash=block_hash, number='0x42', timestamp='0x100')
        elif method == 'eth_blockNumber':
            reply['result'] = '0x43'
        else:
            pytest.fail(f'unexpected RPC method {method}')
        return json.dumps(reply).encode()

    monkeypatch.setattr(HTTPSessionManager, 'make_post_request', post)
    receipt = gateway.get_receipt(bytes.fromhex(tx_hash[2:]))
    assert receipt is not None
    assert (receipt.status, receipt.block_number, receipt.confirmations) == (1, 0x42, 2)
    assert requests == [('eth_getTransactionReceipt', [tx_hash])] * 2 + [
        ('eth_getBlockByNumber', ['0x42', False]), ('eth_blockNumber', []),
    ]
    assert [call.args[0] for call in sleep.call_args_list if call.args[0] > 0] == [5]


@pytest.mark.parametrize('lookup', ['get_receipt', 'get_transaction'])
@pytest.mark.parametrize('reply', [{'result': None}, {'error': {'code': -32000, 'message': 'transaction not found'}},
                                   {'error': {'code': -32016, 'message': 'transaction not found'}}])
def test_missing_transaction_returns_none_on_first_lookup(monkeypatch, gateway, lookup, reply):
    transport = Mock(return_value={'jsonrpc': '2.0', 'id': 1, **reply})
    monkeypatch.setattr(HTTPProvider, 'make_request', transport)
    assert getattr(gateway, lookup)(b'\x01' * 32) is None
    assert transport.call_count == 1


def test_raw_transaction_rate_limit_is_not_retried(monkeypatch, gateway):
    transport = Mock(return_value={'jsonrpc': '2.0', 'id': 1,
                                   'error': {'code': -32016, 'message': 'rate limit exceeded'}})
    monkeypatch.setattr(HTTPProvider, 'make_request', transport)
    with pytest.raises(ChainUnavailable):
        gateway.send_raw_transaction(b'\x01', b'\x02' * 32)
    transport.assert_called_once_with('eth_sendRawTransaction', ['0x01'])


@pytest.mark.parametrize('method', ['eth_getTransactionCount', 'eth_sendRawTransaction',
    'eth_sendTransaction', 'eth_estimateGas'])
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


def test_read_batch_retries_403_and_429_and_preserves_order(monkeypatch):
    clock = [0.0]
    posts = []
    batch = [('eth_getBlockByNumber', ['0x42', False]), ('eth_getTransactionReceipt', ['0x' + '01'*32])]
    monkeypatch.setattr('app.rpc.time.monotonic', lambda: clock[0])
    monkeypatch.setattr('app.rpc.time.sleep', lambda seconds: clock.__setitem__(0, clock[0] + seconds))

    def post(self, endpoint, data, **kwargs):
        assert kwargs['headers']['User-Agent']
        payload = json.loads(data)
        posts.append((clock[0], payload))
        if len(posts) == 1:
            raise http_failure(403)
        if len(posts) == 2:
            raise http_failure(429, 0.75)
        return json.dumps([dict(jsonrpc='2.0', id=call['id'], result=call['method'])
                           for call in reversed(payload)]).encode()

    monkeypatch.setattr(HTTPSessionManager, 'make_post_request', post)
    provider = ReadRetryHTTPProvider('http://unused', min_interval=0.2, backoff=0.3)
    for _ in range(2):
        responses = provider.make_batch_request(batch)
        assert [r['result'] for r in responses] == [method for method, _ in batch]
    assert [timestamp for timestamp, _ in posts] == pytest.approx([0, 0.3, 1.05, 1.25])
    for _, payload in posts:
        assert [(call['method'], call['params']) for call in payload] == batch


def test_batch_item_error_is_returned_without_transport_retry(monkeypatch):
    revert = {'code': 3, 'message': 'execution reverted', 'data': '0xdeadbeef'}

    def post(endpoint, data, **kwargs):
        first, second = json.loads(data)
        return json.dumps([
            dict(jsonrpc='2.0', id=second['id'], result='0x1'),
            dict(jsonrpc='2.0', id=first['id'], error=revert),
        ]).encode()

    transport = Mock(side_effect=post)
    monkeypatch.setattr(HTTPSessionManager, 'make_post_request', transport)
    provider = ReadRetryHTTPProvider('http://unused', min_interval=0)
    responses = provider.make_batch_request([('eth_call', [{}, '0x42']), ('eth_blockNumber', [])])
    assert responses[0]['error'] == revert and responses[1]['result'] == '0x1'
    assert transport.call_count == 1


def test_giwa_batch_retries_only_rate_limited_items(monkeypatch):
    requests = []
    sleep = Mock()
    monkeypatch.setattr('app.rpc.time.sleep', sleep)

    def post(self, endpoint, data, **kwargs):
        batch = json.loads(data)
        requests.append(batch)
        limited = len(requests) == 1
        payload = []
        for call in reversed(batch):
            reply = dict(jsonrpc='2.0', id=call['id'])
            if limited and call['method'] == 'eth_blockNumber':
                reply['error'] = {'code': -32016, 'message': 'rate limit exceeded'}
            else:
                reply['result'] = '0x42' if call['method'] == 'eth_blockNumber' else '0x164ce'
            payload.append(reply)
        return json.dumps(payload).encode()

    monkeypatch.setattr(HTTPSessionManager, 'make_post_request', post)
    provider = ReadRetryHTTPProvider('http://unused', min_interval=0)
    responses = provider.make_batch_request([('eth_blockNumber', []), ('eth_chainId', [])])
    assert [r['result'] for r in responses] == ['0x42', '0x164ce']
    first, retry = requests
    assert retry == [first[0]]
    assert [call.args[0] for call in sleep.call_args_list if call.args[0] > 0] == [5]


def test_giwa_batch_checks_late_quota_refill_before_another_full_cooldown(monkeypatch):
    sleep = Mock()
    monkeypatch.setattr('app.rpc.time.sleep', sleep)
    attempts = []

    def post(self, endpoint, data, **kwargs):
        batch = json.loads(data)
        attempts.append(batch)
        result = ({"error": {"code": -32016, "message": "rate limit exceeded"}}
                  if len(attempts) < 3 else {"result": "0x42"})
        return json.dumps([{"jsonrpc": "2.0", "id": batch[0]["id"], **result}]).encode()

    monkeypatch.setattr(HTTPSessionManager, 'make_post_request', post)
    provider = ReadRetryHTTPProvider('http://unused', min_interval=0)
    assert provider.make_batch_request([('eth_blockNumber', [])])[0]['result'] == '0x42'
    assert [call.args[0] for call in sleep.call_args_list if call.args[0] > 0] == [5, 2.5]


def test_batch_response_with_duplicate_id_fails_closed(monkeypatch):
    def post(self, endpoint, data, **kwargs):
        first, _ = json.loads(data)
        return json.dumps([
            dict(jsonrpc='2.0', id=first['id'], result='0x1'),
            dict(jsonrpc='2.0', id=first['id'], result='synthetic private body'),
        ]).encode()

    monkeypatch.setattr(HTTPSessionManager, 'make_post_request', post)
    provider = ReadRetryHTTPProvider('http://unused', min_interval=0)
    with pytest.raises(RpcReadError) as caught:
        provider.make_batch_request([('eth_blockNumber', []), ('eth_chainId', [])])
    assert 'private body' not in str(caught.value)


def test_rpc_rejecting_batch_array_can_serve_single_reads(monkeypatch):
    posts = []

    def post(self, endpoint, data, **kwargs):
        request = json.loads(data)
        posts.append(request)
        if isinstance(request, list):
            response = dict(jsonrpc='2.0', id=None, error={'code': -32600, 'message': 'invalid request'})
        else:
            response = dict(jsonrpc='2.0', id=request['id'], result=request['method'])
        return json.dumps(response).encode()

    monkeypatch.setattr(HTTPSessionManager, 'make_post_request', post)
    provider = ReadRetryHTTPProvider('http://unused', min_interval=0)
    batch = [('eth_blockNumber', []), ('eth_getTransactionReceipt', ['0x' + '01'*32])]
    responses = provider.make_batch_request(batch)
    assert [reply['result'] for reply in responses] == [method for method, _ in batch]
    first, *fallback = posts
    assert [(item['method'], item['params']) for item in first] == batch
    assert [(item['method'], item['params']) for item in fallback] == batch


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


def test_support_batches_getters_at_one_snapshot(monkeypatch, gateway):
    from app.chain import ReadPoint

    point = ReadPoint("building-1", 99, b"x" * 32, 2, 0, 202611)
    monkeypatch.setattr(gateway, "_read_point", lambda *args, **kwargs: point)
    monkeypatch.setattr(gateway, "_read_events", lambda *_: ([], {}))
    monkeypatch.setattr(gateway, "_read_result", lambda _, **data: data)
    monkeypatch.setattr(gateway, "_read_call", Mock(side_effect=AssertionError("support getters used individual RPC requests")))
    batch = Mock(return_value=[(1, 5, 0, 1, True), 1, 1, True, 13120,
                               (5, 20000, 0, 0, 10), 100000, 200000,
                               (0, 10000, 8000, 100000, 10), 0, 160000])
    monkeypatch.setattr(gateway, "_read_many", batch)
    support = gateway.read_support("building-1")
    assert batch.call_count == 1
    assert batch.call_args.args[0] == point
    assert [row["amount"] for row in support["balances"]] == [13120, 100000, 0]
    assert [row["unallocated_budget"] for row in support["programs"]] == [200000, 160000]


@pytest.mark.parametrize("batch", [False, True])
def test_pinned_read_retries_temporarily_missing_block(monkeypatch, batch):
    posts = []

    def post(self, endpoint, data, **kwargs):
        payload = json.loads(data)
        posts.append(payload)
        items = payload if isinstance(payload, list) else [payload]
        replies = []
        for item in items:
            reply = dict(jsonrpc="2.0", id=item["id"])
            if len(posts) == 1 and item["method"] == "eth_call":
                reply["error"] = {"code": -32001, "message": "block not found"}
            else:
                reply["result"] = "0x42"
            replies.append(reply)
        return json.dumps(replies if isinstance(payload, list) else replies[0]).encode()

    monkeypatch.setattr(HTTPSessionManager, "make_post_request", post)
    monkeypatch.setattr("app.rpc.time.sleep", lambda _: None)
    provider = ReadRetryHTTPProvider("http://unused", min_interval=0)
    call = ("eth_call", [{}, "0x42"])
    if batch:
        reply, block = provider.make_batch_request([call, ("eth_blockNumber", [])])
        assert block["result"] == "0x42"
        assert posts[1] == [posts[0][0]]
    else:
        reply = provider.make_request(*call)
        assert posts[1]["params"] == posts[0]["params"]
    assert reply["result"] == "0x42"
    assert len(posts) == 2
