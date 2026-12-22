"""Request-scoped RPC reads for the public ledger."""
from dataclasses import replace
from functools import partial

from eth_abi.exceptions import DecodingError
from requests.exceptions import RequestException
from sqlalchemy.exc import SQLAlchemyError
from web3 import Web3
from web3.eth import Eth
from web3.exceptions import Web3Exception, Web3RPCError
from web3.method import Method

from app.chain import BuildingNotConfigured, ChainLogCacheUnavailable, ChainUnavailable, ReadPoint, ReadUnsupported, ReadWindowError
from app.chain_log_cache import DEPLOYMENT_LOG_BLOCKS
from app.rpc import ReadRetryHTTPProvider, batch_reads

def deployment_start(gateway, point, from_block):
    start = gateway.registry.deployment_block
    return start if from_block is None and start is not None and start <= point.block_number else None


def read_deployment_events(gateway, point, streams, start, fetch, load_blocks, *, end=None, cache=None):
    end = point.block_number if end is None else end
    channels = {}
    for contract, names in streams.items():
        filter_, _ = gateway._event_filter(point, contract, names, None, end)
        channels[filter_["address"].lower()] = (filter_ | {"fromBlock": start}, names, [])
    if cache is None:
        cache = getattr(gateway, "deployment_log_cache", None)

    def fetch_checked(queries):
        responses = fetch(queries)
        numbers = set()
        for query, logs in zip(queries, responses, strict=True):
            numbers.update(gateway._event_block_numbers(logs, query, bounded=False))
            addresses = {address.lower() for address in query["address"]}
            topics = set(query["topics"][0])
            if any(log["address"].lower() not in addresses or not log["topics"]
                   or Web3.to_hex(log["topics"][0]) not in topics for log in logs):
                raise ChainUnavailable("RPC returned a log outside the deployment filter")
        block_hash = load_blocks(numbers)
        if any(bytes(log["blockHash"]) != block_hash(log["blockNumber"])
               for logs in responses for log in logs):
            raise ChainUnavailable("event is not in the canonical chain")
        return responses

    try:
        if cache is not None:
            head = point.block_number + point.confirmations - 1
            chunks = cache.load(start, end, head, fetch_checked)
        else:
            addresses = [filter_["address"] for filter_, _, _ in channels.values()]
            topics = list(dict.fromkeys(topic for filter_, _, _ in channels.values() for topic in filter_["topics"][0]))
            queries = [dict(address=addresses, topics=[topics], fromBlock=first,
                            toBlock=min(first + DEPLOYMENT_LOG_BLOCKS - 1, end))
                       for first in range(start, end + 1, DEPLOYMENT_LOG_BLOCKS)]
            chunks = fetch_checked(queries)
    except SQLAlchemyError as exc:
        raise ChainLogCacheUnavailable("deployment event cache is unavailable") from exc
    except (OSError, RequestException, Web3Exception, ValueError) as exc:
        raise ChainUnavailable("deployment event read failed") from exc

    hashes = {}
    for logs in chunks:
        for log in logs:
            channel = channels.get(log["address"].lower())
            # The deployment filter is shared by every route. Project the logs
            # onto the requested address/topic pairs. Hashes were checked when
            # the logs were fetched. Unfinalized chunks are checked on every read.
            if channel is not None and Web3.to_hex(log["topics"][0]) in channel[0]["topics"][0]:
                channel[2].append(log)
                hashes[log["blockNumber"]] = bytes(log["blockHash"])
    return [gateway._decode_event_stream(logs, filter_, names, hashes.__getitem__, bounded=False)
            for filter_, names, logs in channels.values()]


class LedgerEth(Eth):
    # A missing receipt is an expected value within the page's batch.
    receipt_or_none = Method("eth_getTransactionReceipt", null_result_formatters=lambda _: None)
    transaction_or_none = Method("eth_getTransactionByHash", null_result_formatters=lambda _: None)


class PublicLedgerRead:
    @classmethod
    def create(cls, gateway):
        if isinstance(gateway.web3.provider, ReadRetryHTTPProvider):
            return cls(gateway)
        return None

    def __init__(self, gateway):
        self.gateway = gateway
        self.registry = gateway.registry
        # Requests use only manifest addresses. Check the RPC chain ID explicitly,
        # without Web3's per-call chain validation or connectivity probe.
        self.web3 = Web3(gateway.web3.provider, middleware=[], modules={"eth": LedgerEth})
        self.contracts = {name: self.web3.eth.contract(address=contract.address, abi=contract.abi)
                          for name, contract in gateway.contracts.items()}
        self.block_hashes = {}
        self.block_timestamps = {}
        self.getter_values = {}

    def _batch(self, calls):
        return batch_reads(self.web3, calls)

    def _run(self, calls):
        try:
            return self._batch(calls)
        except (OSError, RequestException, Web3Exception, ValueError) as exc:
            raise ChainUnavailable("ledger RPC batch failed") from exc

    def start(self, building_id, from_block, to_block, streams, balance_calls, *, deployment_history=True):
        settings = self.gateway.settings
        if not self.gateway.supports_building(building_id):
            raise BuildingNotConfigured("building is not configured for this deployment")
        self.building_id = building_id
        self.gateway.assert_read_ready()
        if to_block is None and settings.chain_confirmations == 1:
            # The latest header supplies both the head height and snapshot hash.
            header, = self._run([partial(self.web3.eth.get_block, "latest")])
            self.head = end = int(header["number"])
            self.block_hashes[end] = bytes(header["hash"])
            self.block_timestamps[end] = header.get("timestamp")
        else:
            self.head, = self._run([lambda: self.web3.eth.block_number])
            confirmed = self.head - settings.chain_confirmations + 1
            if confirmed < 0:
                raise ChainUnavailable("not enough blocks for configured confirmations")
            end = confirmed if to_block is None else to_block
            if not 0 <= end <= confirmed:
                raise ReadWindowError("to_block must be confirmed")
            self._load_blocks([end])
        point = ReadPoint(building_id, end, self.block_hashes[end], self.head - end + 1, 0, 0)
        getter_keys = [(end, "DemoClock", "timestamp"), *((end, *call) for call in balance_calls)]
        start = deployment_start(self.gateway, point, from_block) if deployment_history else None
        if start is not None:
            def fetch(queries):
                return self._run([partial(self.web3.eth.get_logs, query) for query in queries])

            events = read_deployment_events(self.gateway, point, streams, start, fetch, self._load_blocks)
            results = self._run([self._getter(key) for key in getter_keys])
            self.getter_values.update(zip(getter_keys, results, strict=True))
            window = dict(from_block=start, to_block=end, full_history=False)
            return replace(point, timestamp=int(results[0])), events, window
        filters = [self.gateway._event_filter(point, contract, names, from_block, end)
                   for contract, names in streams.items()]
        requests = [partial(self.web3.eth.get_logs, filter_) for filter_, _ in filters]
        requests += [self._getter(key) for key in getter_keys]
        results = self._run(requests)
        logs, values = results[:len(filters)], results[len(filters):]
        self.getter_values.update(zip(getter_keys, values, strict=True))
        point = replace(point, timestamp=int(values[0]))
        numbers = set()
        for stream_logs, (filter_, _) in zip(logs, filters, strict=True):
            numbers.update(self.gateway._event_block_numbers(stream_logs, filter_))
        self._load_blocks(numbers)
        events = [self.gateway._decode_event_stream(stream_logs, filter_, names, self.block_hashes.__getitem__)
                  for stream_logs, (filter_, _), names in zip(logs, filters, streams.values(), strict=True)]
        return point, events, filters[0][1]

    def _load_blocks(self, numbers):
        missing = sorted(set(numbers).difference(self.block_hashes))
        blocks = self._run([partial(self.web3.eth.get_block, number) for number in missing])
        for number, block in zip(missing, blocks, strict=True):
            self.block_hashes[number] = bytes(block["hash"])
            self.block_timestamps[number] = block.get("timestamp")
        return self.block_hashes.__getitem__

    def _getter(self, key):
        block, contract, function, *args = key
        contract = self.registry.building_contract(self.building_id, contract)
        getter = self.gateway._view_function(self.contracts, contract, function, args)
        return partial(getter.call, block_identifier=block, ccip_read_enabled=False)

    def load_getters(self, keys, *, allow_unsupported=False):
        missing = list(dict.fromkeys(key for key in keys if key not in self.getter_values))
        getters = {}
        unsupported = set()
        for key in missing:
            try:
                getters[key] = self._getter(key)
            except ReadUnsupported:
                if not allow_unsupported:
                    raise
                unsupported.add(key)
        self.getter_values.update(zip(getters, self._run(list(getters.values())), strict=True))
        return unsupported

    def _read_call(self, point, contract, function, *args):
        key = (point.block_number, contract, function, *args)
        self.load_getters([key])
        return self.getter_values[key]

    def payment_proof(self, point, request_id, events):
        return self.gateway.payment_proof(point, request_id, events, read_call=self._read_call)

    def _call(self, transaction, *, block_identifier):
        value, = self._batch([partial(self.web3.eth.call, transaction,
                                     block_identifier=block_identifier, ccip_read_enabled=False)])
        return value

    def receipts(self, point, tx_hashes):
        hashes = list(dict.fromkeys(tx_hashes))
        receipts = self._run([lambda tx_hash=tx_hash: self.web3.eth.receipt_or_none(tx_hash) for tx_hash in hashes])
        self._load_blocks(int(receipt["blockNumber"]) for receipt in receipts if receipt is not None)
        reverted = [tx_hash for tx_hash, receipt in zip(hashes, receipts, strict=True)
                    if receipt is not None and receipt["status"] == 0 and receipt["blockNumber"] > 0
                    and bytes(receipt["transactionHash"]) == tx_hash
                    and self.block_hashes[receipt["blockNumber"]] == bytes(receipt["blockHash"])]
        transactions = self._run([lambda tx_hash=tx_hash: self.web3.eth.transaction_or_none(tx_hash)
                                  for tx_hash in reverted])
        revert_lookup = dict(zip(reverted, transactions, strict=True))
        read_revert = partial(self.gateway._decode_receipt_revert,
                              get_transaction=revert_lookup.get, eth_call=self._call)
        snapshots = {
            tx_hash: self.gateway._receipt_snapshot(tx_hash, receipt,
                block_hash=self.block_hashes[int(receipt["blockNumber"])],
                block_timestamp=self.block_timestamps[int(receipt["blockNumber"])], head=self.head, read_revert=read_revert)
                if receipt is not None else None
            for tx_hash, receipt in zip(hashes, receipts, strict=True)
        }
        self.load_getters((snapshot.block_number, "DemoClock", "timestamp") for snapshot in snapshots.values()
                          if snapshot and snapshot.block_number <= point.block_number)
        return snapshots

    def result(self, point, **data):
        # Recheck the anchor against the canonical chain without fetching its block
        # a second time. The EIP-1898 call also reads the period for the response.
        clock = self.contracts["DemoClock"]
        period = self.gateway._view_function(self.contracts, "DemoClock", "period", ())
        block = {"blockHash": Web3.to_hex(point.block_hash), "requireCanonical": True}
        try:
            value = self._call({"to": clock.address, "data": clock.encode_abi("period")}, block_identifier=block)
            demo_period, = self.web3.codec.decode([period.abi["outputs"][0]["type"]], value)
        except Web3RPCError as exc:
            if (exc.rpc_response or {}).get("error", {}).get("code") not in {-32601, -32602}:
                raise ChainUnavailable("ledger snapshot is no longer canonical") from exc
            # Older RPCs can read by height alone. Keep the canonical hash check.
            return self.gateway._read_result(replace(point, period=int(self._read_call(point, "DemoClock", "period"))),
                                             **data)
        except (OSError, RequestException, Web3Exception, ValueError, DecodingError) as exc:
            raise ChainUnavailable("ledger snapshot validation failed") from exc
        return self.gateway._format_read_result(replace(point, period=demo_period), **data)
