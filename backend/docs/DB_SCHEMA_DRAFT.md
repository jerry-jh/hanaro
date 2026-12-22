# PostgreSQL 데이터 모델 초안

> 상태: 확장 스키마는 제안. 현재 FastAPI에는 `chain_jobs`, `audit_records`,
> `settlements`, `signer_nonce_states`와 Alembic `0001`/`0002` migration이 있다.
> 아래의 users/buildings/wallets/role_bindings/event index 등은 아직 제안이며,
> 아래 개념 DDL은 전체 구현 스키마와 동일하지 않다.

## 구현된 transaction-persistence subset

Phase 4-3 추가: settlements.convert_job_id는 nullable UUID FK(chain_jobs.id), unique이며 정산당 하나의 전환 Job을 연결한다. Alembic 0003_settlement_workflow로 추가하며 기존 행은 null로 유지한다. 원천 근거는 제출 Job payload의 evidence_reference, 시연용 입금 확인은 기존 AuditRecord.details JSON에 저장한다. 운영 public에는 이번 작업에서 적용하지 않았다. 배포 전에 migration이 필요하다.

Phase 4-1은 스키마·migration 변경 없이 온체인 조회를 추가했다. 기존 confirmed 요청 Job의 receipt는 지급 이벤트를 찾기 위한 참조일 뿐이며, RPC로 receipt/status/block/log를 재검증한 뒤 사용한다. 정책·지원 상태를 DB 정본으로 저장하지 않고 신규 GET은 DB를 쓰지 않는다.

- `chain_jobs`에는 nullable signer/address/nonce, ABI contract address, Fernet
  ciphertext, tx hash, precheck/error selectors, receipt status/block metadata,
  confirmations, receipt summary, decoded receipt events와 lifecycle timestamps가
  저장된다. 허용 상태는 `CREATED`, `SIGNED`, `SUBMITTED`, `CONFIRMED`, `REVERTED`,
  `PRECHECK_FAILED`, `SUBMISSION_UNKNOWN`이다.
- `UNIQUE(chain_id, signer_address, nonce)`와
  `UNIQUE(chain_id, tx_hash)`는 중복 nonce/hash를 차단한다. `NULL` nonce/hash는
  미서명 job에서 허용된다.
- `signer_nonce_states`는 `(chain_id, signer_address)`별 next nonce와 receipt 종결
  전의 active job을 보관한다. Dispatch는 PostgreSQL `SELECT FOR UPDATE`와
  unique constraints를 사용하며 SQLite에서는 거부한다.
- `audit_records`는 TX hash가 있을 수 있도록 migration에서 첫 단계 제한을
  제거했다. 사전 거절은 hash 없이 남고, signed/submitted/receipt 결과는 hash와
  함께 남는다.
- `settlements.state`는 off-chain `DRAFT`에서 확인된 on-chain 제출/전환 결과를
  반영할 수 있다. 상태는 `DRAFT`, `SUBMITTED`, `CONVERTED`, `REVERTED`다.
- Private key는 저장하지 않는다. Signed raw transaction만 `TRANSACTION_ENCRYPTION_KEY`
  기반 Fernet ciphertext로 저장하며, key 관리/교체 정책은 운영 결정 사항이다.

## 1. 데이터 소유권 원칙

| 데이터 | 정본 | PostgreSQL 용도 |
|---|---|---|
| 토큰 잔액, 정책/투표, 요청 상태, 청구·voucher 잔액/만료, bank settlement 결과 | GIWA contracts | 이벤트 projection·조회 캐시. 모든 응답에 source/block 표기 |
| 로그인 계정·권한·building mapping·로그인 wallet 연결 | PostgreSQL | 애플리케이션 인증 및 권한 증거. chain address role과 매 요청 비교 |
| 월말 수납/PG 산식·settlement id·대사 | 오프체인 | 계산 원문·상세 line·대사 증거. finalized building share는 chain receipt로 보완 |
| chain tx 작업·nonce/hash·precheck/revert 거부·audit | PostgreSQL + 체인 receipt | 체인 제출 lifecycle, chain evidence 참조, 체인에 없는 거부 기록 |
| event/receipt/log | 체인 | PostgreSQL은 조회용 event index, `(chain_id,tx_hash,log_index)` 유일성 |

## 2. 핵심 테이블 초안

아래는 PostgreSQL에 맞춘 개념 DDL이다. 실제 migration 작성은 후속 구현 범위다. 민감한 key material은 DB 컬럼에 저장하지 않는다.

```sql
CREATE TABLE buildings (
    id              UUID PRIMARY KEY,
    slug            TEXT NOT NULL UNIQUE,
    display_name    TEXT NOT NULL,
    chain_id        BIGINT NOT NULL CHECK (chain_id = 91342),
    vault_address   BYTEA NOT NULL CHECK (octet_length(vault_address) = 20),
    governance_address BYTEA NOT NULL CHECK (octet_length(governance_address) = 20),
    issuer_address  BYTEA NOT NULL CHECK (octet_length(issuer_address) = 20),
    deployment_key  TEXT NOT NULL,
    active           BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (chain_id, vault_address)
);

CREATE TABLE users (
    id              UUID PRIMARY KEY,
    external_subject TEXT NOT NULL UNIQUE,
    status          TEXT NOT NULL CHECK (status IN ('ACTIVE','DISABLED')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE wallets (
    id              UUID PRIMARY KEY,
    user_id         UUID NOT NULL REFERENCES users(id),
    address         BYTEA NOT NULL CHECK (octet_length(address) = 20),
    label           TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, address)
);

CREATE TABLE role_bindings (
    id              UUID PRIMARY KEY,
    user_id         UUID NOT NULL REFERENCES users(id),
    building_id     UUID REFERENCES buildings(id),
    role            TEXT NOT NULL,
    wallet_id       UUID REFERENCES wallets(id),
    valid_from      TIMESTAMPTZ NOT NULL DEFAULT now(),
    valid_until     TIMESTAMPTZ,
    granted_by      UUID REFERENCES users(id),
    CHECK (valid_until IS NULL OR valid_until > valid_from)
);

CREATE TABLE chain_jobs (
    id                  UUID PRIMARY KEY,
    building_id         UUID REFERENCES buildings(id),
    user_id             UUID REFERENCES users(id),
    actor_role          TEXT NOT NULL,
    action              TEXT NOT NULL,
    idempotency_key     TEXT NOT NULL,
    request_digest      BYTEA NOT NULL CHECK (octet_length(request_digest) = 32),
    request_payload     JSONB NOT NULL,
    chain_id            BIGINT NOT NULL CHECK (chain_id = 91342),
    contract_address    BYTEA NOT NULL CHECK (octet_length(contract_address) = 20),
    function_name       TEXT NOT NULL,
    signer_address      BYTEA NOT NULL CHECK (octet_length(signer_address) = 20),
    nonce               NUMERIC(78,0),
    signed_tx_ciphertext BYTEA,
    tx_hash             BYTEA CHECK (tx_hash IS NULL OR octet_length(tx_hash) = 32),
    status              TEXT NOT NULL CHECK (status IN
                            ('CREATED','PRECHECK_FAILED','SIGNED','SUBMITTED',
                             'SUBMISSION_UNKNOWN','CONFIRMED','REVERTED')),
    request_id          NUMERIC(78,0),
    receipt_status      SMALLINT CHECK (receipt_status IS NULL OR receipt_status IN (0,1)),
    block_number        NUMERIC(78,0),
    block_hash          BYTEA CHECK (block_hash IS NULL OR octet_length(block_hash) = 32),
    error_selector      BYTEA CHECK (error_selector IS NULL OR octet_length(error_selector) = 4),
    error_name          TEXT,
    error_code          TEXT,
    demo_timestamp      NUMERIC(78,0),
    demo_period         INTEGER,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    signed_at           TIMESTAMPTZ,
    submitted_at        TIMESTAMPTZ,
    confirmed_at        TIMESTAMPTZ,
    CHECK (idempotency_key <> '')
);

CREATE UNIQUE INDEX uq_chain_jobs_idempotency
    ON chain_jobs (
        COALESCE(user_id, '00000000-0000-0000-0000-000000000000'::uuid),
        COALESCE(building_id, '00000000-0000-0000-0000-000000000000'::uuid),
        idempotency_key
    );
CREATE UNIQUE INDEX uq_chain_job_nonce
    ON chain_jobs(chain_id, signer_address, nonce) WHERE nonce IS NOT NULL;
CREATE UNIQUE INDEX uq_chain_job_tx_hash
    ON chain_jobs(chain_id, tx_hash) WHERE tx_hash IS NOT NULL;
CREATE INDEX ix_chain_jobs_status_created ON chain_jobs(status, created_at);
CREATE INDEX ix_chain_jobs_building_created ON chain_jobs(building_id, created_at DESC);
CREATE INDEX ix_chain_jobs_request_id ON chain_jobs(building_id, request_id)
    WHERE request_id IS NOT NULL;

CREATE TABLE settlements (
    id                  UUID PRIMARY KEY,
    building_id         UUID NOT NULL REFERENCES buildings(id),
    period              INTEGER NOT NULL,
    settlement_id_text  TEXT NOT NULL,
    settlement_id_bytes32 BYTEA NOT NULL CHECK (octet_length(settlement_id_bytes32) = 32),
    gross_amount        NUMERIC(78,0),
    refund_amount       NUMERIC(78,0),
    pg_fee_amount       NUMERIC(78,0),
    net_amount          NUMERIC(78,0),
    building_share      NUMERIC(78,0) NOT NULL CHECK (building_share > 0),
    operator_share      NUMERIC(78,0),
    calculation_version TEXT,
    state               TEXT NOT NULL CHECK (state IN
                            ('DRAFT','CONFIRMED','SUBMITTED','TOKENIZED','RECONCILIATION_FAILED')),
    submit_job_id       UUID REFERENCES chain_jobs(id),
    convert_job_id      UUID REFERENCES chain_jobs(id),
    created_by          UUID REFERENCES users(id),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (building_id, settlement_id_bytes32),
    UNIQUE (building_id, period)
);

CREATE TABLE settlement_lines (
    id              UUID PRIMARY KEY,
    settlement_id   UUID NOT NULL REFERENCES settlements(id),
    line_type       TEXT NOT NULL,
    source_reference TEXT,
    amount          NUMERIC(78,0) NOT NULL,
    metadata        JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE precheck_results (
    id                  UUID PRIMARY KEY,
    job_id              UUID REFERENCES chain_jobs(id),
    building_id         UUID REFERENCES buildings(id),
    action              TEXT NOT NULL,
    caller_address      BYTEA CHECK (caller_address IS NULL OR octet_length(caller_address) = 20),
    selector            BYTEA CHECK (selector IS NULL OR octet_length(selector) = 4),
    contract_error      TEXT,
    reason_code         TEXT,
    chain_block         NUMERIC(78,0),
    demo_timestamp      NUMERIC(78,0),
    demo_period         INTEGER,
    balance_snapshot    JSONB,
    outcome             TEXT NOT NULL CHECK (outcome IN ('PASS','REJECTED','RPC_ERROR','SIMULATION_REVERT')),
    tx_hash             BYTEA CHECK (tx_hash IS NULL OR octet_length(tx_hash) = 32),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_precheck_building_created ON precheck_results(building_id, created_at DESC);

CREATE TABLE audit_records (
    id              UUID PRIMARY KEY,
    user_id         UUID REFERENCES users(id),
    building_id     UUID REFERENCES buildings(id),
    job_id          UUID REFERENCES chain_jobs(id),
    actor_role      TEXT,
    action          TEXT NOT NULL,
    outcome         TEXT NOT NULL CHECK (outcome IN ('ALLOWED','DENIED','PRECHECK_FAILED',
                                                     'SIGNED','SUBMITTED','CONFIRMED','REVERTED',
                                                     'UNKNOWN')),
    reason_code     TEXT,
    reason_detail   JSONB NOT NULL DEFAULT '{}'::jsonb,
    tx_hash         BYTEA CHECK (tx_hash IS NULL OR octet_length(tx_hash) = 32),
    demo_timestamp  NUMERIC(78,0),
    demo_period     INTEGER,
    request_id      NUMERIC(78,0),
    recorded_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_audit_building_recorded ON audit_records(building_id, recorded_at DESC);

CREATE TABLE chain_events (
    chain_id        BIGINT NOT NULL,
    contract_address BYTEA NOT NULL CHECK (octet_length(contract_address) = 20),
    block_number    NUMERIC(78,0) NOT NULL,
    block_hash      BYTEA NOT NULL CHECK (octet_length(block_hash) = 32),
    transaction_hash BYTEA NOT NULL CHECK (octet_length(transaction_hash) = 32),
    transaction_index INTEGER NOT NULL,
    log_index       INTEGER NOT NULL,
    event_name      TEXT NOT NULL,
    decoded_args    JSONB NOT NULL,
    request_id      NUMERIC(78,0),
    settlement_id   BYTEA CHECK (settlement_id IS NULL OR octet_length(settlement_id) = 32),
    indexed_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (chain_id, transaction_hash, log_index)
);
CREATE INDEX ix_chain_events_contract_block ON chain_events(chain_id, contract_address, block_number);

CREATE TABLE event_cursors (
    chain_id        BIGINT NOT NULL,
    contract_address BYTEA NOT NULL CHECK (octet_length(contract_address) = 20),
    last_block      NUMERIC(78,0) NOT NULL,
    last_log_index  INTEGER NOT NULL,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (chain_id, contract_address)
);
```

`UNIQUE(building_id,period)`는 기간당 settlement 한 건이라는 계약이 팀에서 정해진 경우에만 적용한다. 현재 계약은 arbitrary `bytes32` settlement ID를 중복 방지하지만 같은 period별 1건을 강제하지 않으므로 이 제약은 **[확인 필요]**이다. 정산 입력이 여러 월/건물 단위로 분할될 수 있으면 제약을 수정한다.

## 3. 값 저장·보호 주의

- Address 20 bytes, hash 32 bytes, bytes4 selector 4 bytes를 binary로 보관하고 JSON/OpenAPI에는 checksum hex 문자열로 serialize한다.
- `request_id`는 `uint256`이므로 PostgreSQL `BIGINT`가 아닌 `NUMERIC(78,0)`/정규화 decimal 문자열을 사용한다.
- signed raw transaction은 재전송 가능한 자산이다. 필요하면 암호화 저장·접근제어·보존기간을 확정하고, DB dump/log에 평문 노출하지 않는다. Private key는 DB에 기록하지 않는다.
- `request_payload` 및 event projection은 주민·차량 등 개인정보 원문을 최소화한다. 증빙파일을 P0에 저장할지/보관기간은 `[확인 필요]`.
- Onchain request/vote/claim 상태를 `chain_jobs.status`로 덮어쓰지 않는다. 각각 업무상태/전송상태와 chain state를 분리해 API에서 함께 표시한다.
- Reorg 정책/confirmations 뒤 event 재처리 및 cursor rollback은 `[확인 필요]`. 한 블록에 다수 로그를 재처리해도 PK로 중복 삽입되지 않도록 설계한다.

## 4. P1 테이블 경계 (선택)

`payment_simulations`/`refund_simulations`/`prepaid_ledger_entries`를 P1 별도 migration으로 추가한다. 예: payment, refund external ID unique; 차변/대변 정수 금액; 상태별 transition audit. P1 기록은 real PG refund가 아닌 모의 원장이고, P0 token/claim balances를 수정하지 않는다.
