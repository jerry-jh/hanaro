"""Canonical event lists and pinned getter values for the institutional console."""
from requests.exceptions import RequestException
from web3 import Web3
from web3.exceptions import Web3Exception

from app.chain import ChainUnavailable
from app.ledger_chain import PublicLedgerRead, deployment_start, read_deployment_events

CLOCK_STREAM = {"DemoClock": ("ClockConfigured", "ClockAdvanced")}


def event_key(event):
    return event["block_number"], event["log_index"]


def read_snapshot(gateway, building_id, streams, calls=(), *, include_block_timestamps=False):
    """Use the deployment boundary when known. Older manifests use a bounded window."""
    batched = PublicLedgerRead.create(gateway)
    if batched:
        point, events, window = batched.start(building_id, None, None, streams, calls)
        values = [batched._read_call(point, *call) for call in calls]
        result = batched.result
    else:
        point = gateway._read_point(building_id)
        start = deployment_start(gateway, point, None)
        if start is None:
            pairs = [gateway._read_events(point, contract, names, None, point.block_number)
                     for contract, names in streams.items()]
            events, windows = zip(*pairs, strict=True)
            window = windows[0]
        else:
            try:
                events = read_deployment_events(gateway, point, streams, start,
                    lambda queries: [gateway.web3.eth.get_logs(query) for query in queries],
                    lambda numbers: {number: bytes(gateway.web3.eth.get_block(number)["hash"])
                                     for number in numbers}.__getitem__)
            except (OSError, RequestException, Web3Exception, ValueError) as exc:
                raise ChainUnavailable("deployment event index is unavailable") from exc
            window = dict(from_block=start, to_block=point.block_number)
        values = gateway._read_many(point, calls)
        result = gateway._read_result
    ordered = sorted((event for stream in events for event in stream), key=event_key)
    if include_block_timestamps:
        blocks = {event["block_number"] for event in ordered if event["contract"] != "DemoClock"}
        if batched:
            batched._load_blocks(blocks)
            headers = {number: (batched.block_hashes[number], batched.block_timestamps[number]) for number in blocks}
        else:
            headers = {}
            try:
                for number in blocks:
                    header = gateway.web3.eth.get_block(number)
                    headers[number] = bytes(header["hash"]), header.get("timestamp")
            except (OSError, RequestException, Web3Exception, ValueError) as exc:
                raise ChainUnavailable("event block lookup failed") from exc
        for event in ordered:
            if event["contract"] == "DemoClock":
                continue
            block_hash, timestamp = headers[event["block_number"]]
            if Web3.to_hex(block_hash) != event["block_hash"]:
                raise ChainUnavailable("event is not in the canonical chain")
            event["block_timestamp"] = timestamp
    return point, ordered, window["from_block"], values, result


def business_events(events):
    """Associate events with the clock state at their position in the chain."""
    timestamp = None
    for event in events:
        if event["contract"] == "DemoClock":
            timestamp = event["args"]["timestamp"]
        else:
            yield event, timestamp


def proof(event, source="chain", *, block=None):
    return dict(source=source, tx_hash=event["tx_hash"] if event else None,
                block=event["block_number"] if event else block,
                block_timestamp=event.get("block_timestamp") if event else None)


def bank_names(gateway):
    return {gateway.registry.roles[role].lower(): role for role in gateway.registry.banks}


def interbank_rows(gateway, events):
    names = bank_names(gateway)
    for event, timestamp in business_events(events):
        args = event["args"]
        same_bank = event["event"] == "SameBankSettled"
        payer_bank = args["bank"] if same_bank else args["payerBank"]
        payee_bank = args["bank"] if same_bank else args["payeeBank"]
        yield dict(**proof(event), log_index=event["log_index"], timestamp=timestamp, same_bank=same_bank,
                   from_bank=names.get(payer_bank.lower()), to_bank=names.get(payee_bank.lower()),
                   from_bank_address=payer_bank, to_bank_address=payee_bank, payer=args["payer"],
                   payee=args["payee"], amount=args["amount"])
